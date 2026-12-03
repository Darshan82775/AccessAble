import { randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { Router } from 'express';
import {
  getFrontendAppUrl,
  getGitHubCallbackUrl,
  isGitHubConfigured,
  serverEnv,
} from '../config/env.ts';
import {
  exchangeGitHubOAuthCode,
  fetchInstallationMetadata,
  getGitHubWebBase,
  getInstallationAccessToken,
  listInstallationRepositories,
  listRepositoryBranches,
  markInstallationRevoked,
  verifyGitHubWebhookSignature,
  verifyUserAccessToInstallation,
} from '../lib/githubApp.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { HttpError } from '../middleware/errorHandler.ts';

export const githubRouter = Router();

async function getActiveConnectionForUser(userId: string) {
  const db = getSupabaseServiceClient()!;
  const { data } = await db
    .from('github_connections')
    .select('*')
    .eq('user_id', userId)
    .neq('status', 'disconnected')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return data;
}

githubRouter.get('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const configured = isGitHubConfigured();
    if (!configured) {
      res.json({
        configured: false,
        connected: false,
        status: 'not_configured',
        callbackUrl: getGitHubCallbackUrl(),
        repositories: [],
        totalCount: 0,
        page: 1,
        perPage: 20,
        hasMore: false,
      });
      return;
    }

    const db = getSupabaseServiceClient()!;
    const connection = await getActiveConnectionForUser(req.userId!);
    if (!connection) {
      res.json({
        configured: true,
        connected: false,
        status: 'disconnected',
        callbackUrl: getGitHubCallbackUrl(),
        repositories: [],
        totalCount: 0,
        page: 1,
        perPage: 20,
        hasMore: false,
      });
      return;
    }

    if (connection.status === 'revoked' || connection.status === 'suspended') {
      res.json({
        configured: true,
        connected: false,
        status: connection.status,
        installationId: connection.installation_id,
        accountLogin: connection.account_login,
        accountType: connection.account_type ?? 'User',
        repositorySelection: connection.repository_selection ?? 'selected',
        permissions: connection.permissions ?? {},
        callbackUrl: getGitHubCallbackUrl(),
        repositories: [],
        totalCount: 0,
        page: 1,
        perPage: 20,
        hasMore: false,
      });
      return;
    }

    const page = Number(req.query.page ?? 1) || 1;
    const perPage = Number(req.query.per_page ?? 20) || 20;

    try {
      const token = await getInstallationAccessToken(db, connection.installation_id as string);
      const repoPage = await listInstallationRepositories({ token, page, perPage });

      const { data: openProposals } = await db
        .from('repair_proposals')
        .select('pr_url, pr_status, assessments(repository_slug)')
        .eq('user_id', req.userId!)
        .neq('pr_status', 'none');

      const prByRepo = new Map<string, { prUrl?: string; prStatus: string }>();
      for (const p of openProposals ?? []) {
        const assess = p.assessments as { repository_slug?: string | null } | null;
        if (assess?.repository_slug && p.pr_url) {
          prByRepo.set(assess.repository_slug.toLowerCase(), {
            prUrl: p.pr_url as string,
            prStatus: (p.pr_status as string) ?? 'open',
          });
        }
      }

      res.json({
        configured: true,
        connected: true,
        status: 'active',
        installationId: connection.installation_id,
        accountLogin: connection.account_login,
        accountType: connection.account_type ?? 'User',
        repositorySelection: connection.repository_selection ?? 'selected',
        permissions: connection.permissions ?? {},
        callbackUrl: getGitHubCallbackUrl(),
        repositories: repoPage.repositories.map((r) => {
          const prInfo = prByRepo.get(r.fullName.toLowerCase());
          return {
            ...r,
            openPullRequestUrl: prInfo?.prUrl,
            prStatus: prInfo?.prStatus ?? 'none',
          };
        }),
        totalCount: repoPage.totalCount,
        page,
        perPage,
        hasMore: repoPage.hasMore,
      });
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) {
        res.json({
          configured: true,
          connected: false,
          status: 'revoked',
          installationId: connection.installation_id,
          accountLogin: connection.account_login,
          accountType: connection.account_type ?? 'User',
          callbackUrl: getGitHubCallbackUrl(),
          repositories: [],
          totalCount: 0,
          page: 1,
          perPage: 20,
          hasMore: false,
        });
        return;
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

githubRouter.get('/authorize', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!isGitHubConfigured()) {
      res.status(503).json({
        code: 'BACKEND_NOT_CONFIGURED',
        message:
          'GitHub App credentials (GITHUB_APP_ID, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_PRIVATE_KEY) are not configured on the server.',
      });
      return;
    }

    const db = getSupabaseServiceClient()!;
    const state = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const { error: stateErr } = await db.from('github_oauth_states').insert({
      state,
      user_id: req.userId!,
      redirect_after: '/app/github',
      expires_at: expiresAt,
    });

    if (stateErr) {
      throw new HttpError(500, 'SERVER_ERROR', `Failed to initialize OAuth state: ${stateErr.message}`);
    }

    const webBase = getGitHubWebBase();
    const authorizeUrl = serverEnv.GITHUB_APP_SLUG
      ? `${webBase}/apps/${encodeURIComponent(serverEnv.GITHUB_APP_SLUG)}/installations/new?state=${encodeURIComponent(state)}`
      : `${webBase}/login/oauth/authorize?client_id=${encodeURIComponent(
          serverEnv.GITHUB_CLIENT_ID,
        )}&redirect_uri=${encodeURIComponent(getGitHubCallbackUrl())}&state=${encodeURIComponent(state)}`;

    res.json({
      authorizeUrl,
      callbackUrl: getGitHubCallbackUrl(),
      flowType: serverEnv.GITHUB_APP_SLUG ? 'github_app_installation' : 'github_app_oauth',
    });
  } catch (err) {
    next(err);
  }
});

githubRouter.get('/callback', async (req, res) => {
  const frontendUrl = getFrontendAppUrl();
  const redirectError = (reason: string) => {
    res.redirect(`${frontendUrl}/app/github?github=error&reason=${encodeURIComponent(reason)}`);
  };

  try {
    if (!isGitHubConfigured()) {
      redirectError('github_app_not_configured');
      return;
    }

    const errorParam = typeof req.query.error === 'string' ? req.query.error : undefined;
    if (errorParam) {
      redirectError(errorParam);
      return;
    }

    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const rawInstallationId =
      typeof req.query.installation_id === 'string' ? req.query.installation_id : undefined;

    if (!state || !code) {
      redirectError('missing_state_or_code');
      return;
    }

    const db = getSupabaseServiceClient();
    if (!db) {
      redirectError('database_unavailable');
      return;
    }

    // Consume single-use CSRF state bound to the AccessAble user
    const { data: stateRow, error: stateErr } = await db
      .from('github_oauth_states')
      .select('state, user_id, redirect_after, expires_at')
      .eq('state', state)
      .maybeSingle();

    await db.from('github_oauth_states').delete().eq('state', state);

    if (
      stateErr ||
      !stateRow ||
      new Date(stateRow.expires_at as string).getTime() < Date.now()
    ) {
      redirectError('invalid_or_expired_state');
      return;
    }

    const userId = stateRow.user_id as string;

    // Verify GitHub user & installation ownership via OAuth code exchange
    const userAccessToken = await exchangeGitHubOAuthCode(code);
    const verified = await verifyUserAccessToInstallation(userAccessToken, rawInstallationId);
    const installationMeta = await fetchInstallationMetadata(verified.installationId);

    // Mark any prior installations disconnected before activating the current connection
    await db
      .from('github_connections')
      .update({ status: 'disconnected', updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .neq('installation_id', verified.installationId);

    const status = installationMeta.suspendedAt ? 'suspended' : 'active';
    const { error: upsertErr } = await db.from('github_connections').upsert(
      {
        user_id: userId,
        installation_id: verified.installationId,
        app_id: String(installationMeta.appId),
        account_login: installationMeta.accountLogin,
        account_type: installationMeta.accountType,
        repository_selection: installationMeta.repositorySelection,
        permissions: installationMeta.permissions,
        status,
        revoked_at: installationMeta.suspendedAt,
        metadata: {
          connectedByGitHubUser: verified.githubUserLogin,
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,installation_id' },
    );

    if (upsertErr) {
      redirectError('connection_persist_failed');
      return;
    }

    // Mint & cache initial installation access token server-side
    await getInstallationAccessToken(db, verified.installationId);

    await db.from('activity_events').insert({
      user_id: userId,
      project_id: null,
      event_type: 'github',
      summary: `Connected GitHub App installation for ${installationMeta.accountLogin}.`,
    });

    const targetPath =
      typeof stateRow.redirect_after === 'string' && stateRow.redirect_after.startsWith('/app')
        ? stateRow.redirect_after
        : '/app/github';
    res.redirect(`${frontendUrl}${targetPath}?github=connected`);
  } catch (err) {
    const code = err instanceof HttpError ? err.code.toLowerCase() : 'callback_failed';
    redirectError(code);
  }
});

githubRouter.get('/repositories', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!isGitHubConfigured()) {
      throw new HttpError(503, 'BACKEND_NOT_CONFIGURED', 'GitHub App credentials are not configured.');
    }

    const db = getSupabaseServiceClient()!;
    const connection = await getActiveConnectionForUser(req.userId!);
    if (!connection || connection.status !== 'active') {
      throw new HttpError(
        401,
        'UNAUTHORIZED',
        'No active GitHub App installation connected for your account.',
      );
    }

    const page = Number(req.query.page ?? 1) || 1;
    const perPage = Number(req.query.per_page ?? 20) || 20;
    const token = await getInstallationAccessToken(db, connection.installation_id as string);
    const repoPage = await listInstallationRepositories({ token, page, perPage });

    res.json({
      page,
      perPage,
      ...repoPage,
    });
  } catch (err) {
    next(err);
  }
});

githubRouter.get(
  '/repositories/:owner/:repo/branches',
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!isGitHubConfigured()) {
        throw new HttpError(503, 'BACKEND_NOT_CONFIGURED', 'GitHub App credentials are not configured.');
      }

      const db = getSupabaseServiceClient()!;
      const connection = await getActiveConnectionForUser(req.userId!);
      if (!connection || connection.status !== 'active') {
        throw new HttpError(
          401,
          'UNAUTHORIZED',
          'No active GitHub App installation connected for your account.',
        );
      }

      const owner = String(req.params.owner ?? '').trim();
      const repo = String(req.params.repo ?? '').trim();
      if (!owner || !repo) {
        throw new HttpError(422, 'VALIDATION_ERROR', 'Repository owner and name are required.');
      }

      const page = Number(req.query.page ?? 1) || 1;
      const perPage = Number(req.query.per_page ?? 30) || 30;
      const token = await getInstallationAccessToken(db, connection.installation_id as string);
      const branchPage = await listRepositoryBranches({ token, owner, repo, page, perPage });

      res.json({
        page,
        perPage,
        ...branchPage,
      });
    } catch (err) {
      next(err);
    }
  },
);

githubRouter.post('/disconnect', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const connection = await getActiveConnectionForUser(req.userId!);
    if (!connection) {
      res.json({ connected: false, status: 'disconnected' });
      return;
    }

    await db
      .from('github_connections')
      .update({
        status: 'disconnected',
        revoked_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', connection.id)
      .eq('user_id', req.userId!);

    const { count } = await db
      .from('github_connections')
      .select('id', { count: 'exact', head: true })
      .eq('installation_id', connection.installation_id)
      .eq('status', 'active');

    if ((count ?? 0) === 0) {
      await db
        .from('github_installation_tokens')
        .delete()
        .eq('installation_id', connection.installation_id);
    }

    await db.from('activity_events').insert({
      user_id: req.userId!,
      project_id: null,
      event_type: 'github',
      summary: 'Disconnected GitHub App integration.',
    });

    res.json({ connected: false, status: 'disconnected' });
  } catch (err) {
    next(err);
  }
});

githubRouter.post('/webhook', async (req: Request, res, next) => {
  try {
    const secret = serverEnv.GITHUB_WEBHOOK_SECRET;
    if (!secret) {
      throw new HttpError(503, 'BACKEND_NOT_CONFIGURED', 'GITHUB_WEBHOOK_SECRET is not configured.');
    }

    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const sig = req.header('x-hub-signature-256');

    if (!verifyGitHubWebhookSignature(rawBody, sig, secret)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Invalid GitHub webhook signature.');
    }

    const event = req.header('x-github-event') ?? '';
    const payload = (req.body ?? {}) as {
      action?: string;
      installation?: { id?: number };
      repository_selection?: 'all' | 'selected';
    };

    const db = getSupabaseServiceClient();
    const installationId = payload.installation?.id ? String(payload.installation.id) : null;

    if (db && installationId) {
      if (event === 'installation') {
        if (payload.action === 'deleted') {
          await markInstallationRevoked(db, installationId, 'revoked');
        } else if (payload.action === 'suspend') {
          await markInstallationRevoked(db, installationId, 'suspended');
        } else if (payload.action === 'unsuspend') {
          await db
            .from('github_connections')
            .update({
              status: 'active',
              revoked_at: null,
              updated_at: new Date().toISOString(),
            })
            .eq('installation_id', installationId);
        }
      } else if (event === 'installation_repositories' && payload.repository_selection) {
        await db
          .from('github_connections')
          .update({
            repository_selection: payload.repository_selection,
            updated_at: new Date().toISOString(),
          })
          .eq('installation_id', installationId);
      }
    }

    res.json({ received: true, event });
  } catch (err) {
    next(err);
  }
});

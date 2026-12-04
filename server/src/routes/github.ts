import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { Router } from 'express';
import {
  getFrontendAppUrl,
  getGitHubCallbackUrl,
  getGitHubSetupUrl,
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
  listUserAppInstallations,
  markInstallationRevoked,
  verifyGitHubWebhookSignature,
  verifyInstallationAccountAndPermissions,
  type GitHubInstallationMetadata,
} from '../lib/githubApp.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { HttpError } from '../middleware/errorHandler.ts';

export const githubRouter = Router();

function buildManageRepositoriesUrl(params: {
  accountType?: string | null;
  accountLogin?: string | null;
  installationId: string;
}): string {
  const webBase = getGitHubWebBase();
  if (params.accountType === 'Organization' && params.accountLogin) {
    return `${webBase}/organizations/${encodeURIComponent(params.accountLogin)}/settings/installations/${encodeURIComponent(params.installationId)}`;
  }
  return `${webBase}/settings/installations/${encodeURIComponent(params.installationId)}`;
}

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

async function createSingleUseOAuthState(params: {
  userId: string;
  redirectAfter?: string;
}): Promise<string> {
  const db = getSupabaseServiceClient()!;
  const state = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  await db
    .from('github_oauth_states')
    .delete()
    .lt('expires_at', new Date().toISOString());

  const { error: stateErr } = await db.from('github_oauth_states').insert({
    state,
    user_id: params.userId,
    redirect_after: params.redirectAfter ?? '/app/github',
    expires_at: expiresAt,
  });

  if (stateErr) {
    throw new HttpError(
      500,
      'SERVER_ERROR',
      `Failed to initialize OAuth state: ${stateErr.message}`,
    );
  }

  return state;
}

async function consumeSingleUseOAuthState(state: string): Promise<{
  userId: string;
  redirectAfter: string;
} | null> {
  const db = getSupabaseServiceClient();
  if (!db) return null;

  const { data: stateRow, error: stateErr } = await db
    .from('github_oauth_states')
    .delete()
    .eq('state', state)
    .select('state, user_id, redirect_after, expires_at')
    .maybeSingle();

  if (
    stateErr ||
    !stateRow ||
    new Date(stateRow.expires_at as string).getTime() < Date.now()
  ) {
    return null;
  }

  return {
    userId: stateRow.user_id as string,
    redirectAfter:
      typeof stateRow.redirect_after === 'string' && stateRow.redirect_after.startsWith('/app')
        ? stateRow.redirect_after
        : '/app/github',
  };
}

function extractClaimedInstallationId(redirectAfter: string): string | undefined {
  try {
    const parsed = new URL(redirectAfter, 'https://accessable.local');
    const raw = parsed.searchParams.get('claim_installation');
    if (raw && /^\d+$/.test(raw)) return raw;
  } catch {
    // Ignore parse errors
  }
  return undefined;
}

async function persistVerifiedInstallation(params: {
  userId: string;
  installationId: string;
  installationMeta: GitHubInstallationMetadata;
  connectedByGitHubUser: string;
}): Promise<'active' | 'suspended'> {
  const db = getSupabaseServiceClient()!;
  const { userId, installationId, installationMeta, connectedByGitHubUser } = params;

  await db
    .from('github_connections')
    .update({ status: 'disconnected', updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .neq('installation_id', installationId);

  const status: 'active' | 'suspended' = installationMeta.suspendedAt ? 'suspended' : 'active';
  const { error: upsertErr } = await db.from('github_connections').upsert(
    {
      user_id: userId,
      installation_id: installationId,
      app_id: String(installationMeta.appId),
      account_login: installationMeta.accountLogin,
      account_type: installationMeta.accountType,
      repository_selection: installationMeta.repositorySelection,
      permissions: installationMeta.permissions,
      status,
      revoked_at: installationMeta.suspendedAt,
      metadata: {
        connectedByGitHubUser,
      },
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,installation_id' },
  );

  if (upsertErr) {
    throw new HttpError(500, 'SERVER_ERROR', 'connection_persist_failed');
  }

  if (status === 'active') {
    await getInstallationAccessToken(db, installationId);
  } else {
    await markInstallationRevoked(db, installationId, 'suspended');
  }

  await db.from('activity_events').insert({
    user_id: userId,
    project_id: null,
    event_type: 'github',
    summary: `Connected GitHub App installation for ${installationMeta.accountLogin}.`,
  });

  return status;
}

githubRouter.get('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const configured = isGitHubConfigured();
    const callbackUrl = getGitHubCallbackUrl();
    const setupUrl = getGitHubSetupUrl();

    if (!configured) {
      res.json({
        configured: false,
        connected: false,
        status: 'not_configured',
        callbackUrl,
        setupUrl,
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
        callbackUrl,
        setupUrl,
        repositories: [],
        totalCount: 0,
        page: 1,
        perPage: 20,
        hasMore: false,
      });
      return;
    }

    const installationId = String(connection.installation_id);
    if (connection.status === 'revoked' || connection.status === 'suspended') {
      res.json({
        configured: true,
        connected: false,
        status: connection.status,
        installationId,
        accountLogin: connection.account_login,
        accountType: connection.account_type ?? 'User',
        repositorySelection: connection.repository_selection ?? 'selected',
        permissions: connection.permissions ?? {},
        callbackUrl,
        setupUrl,
        manageRepositoriesUrl: buildManageRepositoriesUrl({
          accountType: connection.account_type as string | null,
          accountLogin: connection.account_login as string | null,
          installationId,
        }),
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
      const liveMeta = await fetchInstallationMetadata(installationId);
      if (liveMeta.suspendedAt) {
        await markInstallationRevoked(db, installationId, 'suspended');
        res.json({
          configured: true,
          connected: false,
          status: 'suspended',
          installationId,
          accountLogin: liveMeta.accountLogin,
          accountType: liveMeta.accountType,
          repositorySelection: liveMeta.repositorySelection,
          permissions: liveMeta.permissions,
          callbackUrl,
          setupUrl,
          manageRepositoriesUrl: buildManageRepositoriesUrl({
            accountType: liveMeta.accountType,
            accountLogin: liveMeta.accountLogin,
            installationId,
          }),
          repositories: [],
          totalCount: 0,
          page: 1,
          perPage: 20,
          hasMore: false,
        });
        return;
      }

      verifyInstallationAccountAndPermissions(liveMeta, serverEnv.GITHUB_APP_ID);

      await db
        .from('github_connections')
        .update({
          account_login: liveMeta.accountLogin,
          account_type: liveMeta.accountType,
          repository_selection: liveMeta.repositorySelection,
          permissions: liveMeta.permissions,
          updated_at: new Date().toISOString(),
        })
        .eq('id', connection.id)
        .eq('user_id', req.userId!);

      const token = await getInstallationAccessToken(db, installationId);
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
        installationId,
        accountLogin: liveMeta.accountLogin,
        accountType: liveMeta.accountType,
        repositorySelection: liveMeta.repositorySelection,
        permissions: liveMeta.permissions,
        callbackUrl,
        setupUrl,
        manageRepositoriesUrl: buildManageRepositoriesUrl({
          accountType: liveMeta.accountType,
          accountLogin: liveMeta.accountLogin,
          installationId,
        }),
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
      if (err instanceof HttpError && (err.status === 401 || err.status === 404)) {
        await markInstallationRevoked(db, installationId, 'revoked');
        res.json({
          configured: true,
          connected: false,
          status: 'revoked',
          installationId,
          accountLogin: connection.account_login,
          accountType: connection.account_type ?? 'User',
          callbackUrl,
          setupUrl,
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

    const intent = typeof req.query.intent === 'string' ? req.query.intent : 'connect';
    const rawInstallationId =
      typeof req.query.installation_id === 'string' ? req.query.installation_id.trim() : '';

    if (rawInstallationId && !/^\d+$/.test(rawInstallationId)) {
      throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid GitHub installation ID format.');
    }

    const webBase = getGitHubWebBase();
    const callbackUrl = getGitHubCallbackUrl();
    const setupUrl = getGitHubSetupUrl();

    if (intent === 'manage') {
      const existing = await getActiveConnectionForUser(req.userId!);
      if (existing && existing.status === 'active') {
        res.json({
          authorizeUrl: buildManageRepositoriesUrl({
            accountType: existing.account_type as string | null,
            accountLogin: existing.account_login as string | null,
            installationId: String(existing.installation_id),
          }),
          callbackUrl,
          setupUrl,
          flowType: 'github_app_manage',
        });
        return;
      }
    }

    const redirectAfter = rawInstallationId
      ? `/app/github?claim_installation=${encodeURIComponent(rawInstallationId)}`
      : '/app/github';
    const state = await createSingleUseOAuthState({
      userId: req.userId!,
      redirectAfter,
    });

    const authorizeUrl =
      intent === 'install' && serverEnv.GITHUB_APP_SLUG
        ? `${webBase}/apps/${encodeURIComponent(serverEnv.GITHUB_APP_SLUG)}/installations/new?state=${encodeURIComponent(state)}`
        : `${webBase}/login/oauth/authorize?client_id=${encodeURIComponent(
            serverEnv.GITHUB_CLIENT_ID,
          )}&redirect_uri=${encodeURIComponent(callbackUrl)}&state=${encodeURIComponent(state)}`;

    res.json({
      authorizeUrl,
      callbackUrl,
      setupUrl,
      flowType:
        intent === 'install' && serverEnv.GITHUB_APP_SLUG
          ? 'github_app_installation'
          : 'github_app_oauth',
    });
  } catch (err) {
    next(err);
  }
});

async function handleGitHubCallback(req: Request, res: Response): Promise<void> {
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
      typeof req.query.installation_id === 'string' ? req.query.installation_id.trim() : undefined;
    const setupAction =
      typeof req.query.setup_action === 'string' ? req.query.setup_action.trim() : undefined;

    if (rawInstallationId && !/^\d+$/.test(rawInstallationId)) {
      redirectError('invalid_installation_id');
      return;
    }

    const db = getSupabaseServiceClient();
    if (!db) {
      redirectError('database_unavailable');
      return;
    }

    // Organization non-admin install requests wait for org admin approval
    if (setupAction === 'request' && !rawInstallationId) {
      if (state) {
        await consumeSingleUseOAuthState(state);
      }
      res.redirect(`${frontendUrl}/app/github?github=pending_approval`);
      return;
    }

    // Flow A: OAuth callback or combined OAuth+Install callback (contains code + single-use state)
    if (code) {
      if (!state) {
        redirectError('missing_state');
        return;
      }

      const consumed = await consumeSingleUseOAuthState(state);
      if (!consumed) {
        redirectError('invalid_or_expired_state');
        return;
      }

      const userAccessToken = await exchangeGitHubOAuthCode(code, !rawInstallationId);
      const { githubUserLogin, installations } = await listUserAppInstallations(userAccessToken);
      const accessibleIds = installations.map((i) => i.id);
      const claimedId = extractClaimedInstallationId(consumed.redirectAfter);
      const requestedId = rawInstallationId || claimedId;

      let targetInstallationId: string | undefined;
      if (requestedId) {
        if (!accessibleIds.includes(String(requestedId))) {
          redirectError('forbidden');
          return;
        }
        targetInstallationId = String(requestedId);
      } else if (accessibleIds.length > 0) {
        targetInstallationId = accessibleIds[0];
      } else if (serverEnv.GITHUB_APP_SLUG) {
        // User authorized via OAuth cleanly, but has not installed the GitHub App yet.
        const installState = await createSingleUseOAuthState({
          userId: consumed.userId,
          redirectAfter: '/app/github',
        });
        res.redirect(
          `${getGitHubWebBase()}/apps/${encodeURIComponent(
            serverEnv.GITHUB_APP_SLUG,
          )}/installations/new?state=${encodeURIComponent(installState)}`,
        );
        return;
      } else {
        redirectError('no_installation_found');
        return;
      }

      const installationMeta = await fetchInstallationMetadata(targetInstallationId);
      verifyInstallationAccountAndPermissions(installationMeta, serverEnv.GITHUB_APP_ID);

      const finalStatus = await persistVerifiedInstallation({
        userId: consumed.userId,
        installationId: targetInstallationId,
        installationMeta,
        connectedByGitHubUser: githubUserLogin,
      });

      res.redirect(
        `${frontendUrl}/app/github?github=${finalStatus === 'suspended' ? 'suspended' : 'connected'}`,
      );
      return;
    }

    // Flow B: Pure GitHub App Installation / Setup callback (installation_id + setup_action, no OAuth code)
    if (rawInstallationId) {
      if (state) {
        const consumed = await consumeSingleUseOAuthState(state);
        if (!consumed) {
          redirectError('invalid_or_expired_state');
          return;
        }
      }

      const installationMeta = await fetchInstallationMetadata(rawInstallationId);
      verifyInstallationAccountAndPermissions(installationMeta, serverEnv.GITHUB_APP_ID);

      if (installationMeta.suspendedAt) {
        await markInstallationRevoked(db, rawInstallationId, 'suspended');
        res.redirect(`${frontendUrl}/app/github?github=suspended`);
        return;
      }

      // Require authenticated AccessAble session + GitHub user ownership verification on /app/github
      res.redirect(
        `${frontendUrl}/app/github?github=verify_installation&installation_id=${encodeURIComponent(
          rawInstallationId,
        )}&setup_action=${encodeURIComponent(setupAction ?? 'install')}`,
      );
      return;
    }

    redirectError('missing_callback_parameters');
  } catch (err) {
    const code = err instanceof HttpError ? err.code.toLowerCase() : 'callback_failed';
    redirectError(code);
  }
}

githubRouter.get('/callback', handleGitHubCallback);
githubRouter.get('/setup', handleGitHubCallback);

githubRouter.post('/sync', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!isGitHubConfigured()) {
      throw new HttpError(503, 'BACKEND_NOT_CONFIGURED', 'GitHub App credentials are not configured.');
    }

    const db = getSupabaseServiceClient()!;
    const connection = await getActiveConnectionForUser(req.userId!);
    if (!connection) {
      throw new HttpError(404, 'NOT_FOUND', 'No GitHub App installation connected for your account.');
    }

    const installationId = String(connection.installation_id);
    const liveMeta = await fetchInstallationMetadata(installationId);
    verifyInstallationAccountAndPermissions(liveMeta, serverEnv.GITHUB_APP_ID);

    if (liveMeta.suspendedAt) {
      await markInstallationRevoked(db, installationId, 'suspended');
      res.json({ connected: false, status: 'suspended', installationId });
      return;
    }

    await db
      .from('github_connections')
      .update({
        app_id: String(liveMeta.appId),
        account_login: liveMeta.accountLogin,
        account_type: liveMeta.accountType,
        repository_selection: liveMeta.repositorySelection,
        permissions: liveMeta.permissions,
        status: 'active',
        revoked_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', connection.id)
      .eq('user_id', req.userId!);

    await getInstallationAccessToken(db, installationId);
    res.json({
      connected: true,
      status: 'active',
      installationId,
      accountLogin: liveMeta.accountLogin,
      repositorySelection: liveMeta.repositorySelection,
    });
  } catch (err) {
    next(err);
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

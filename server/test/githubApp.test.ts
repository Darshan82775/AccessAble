import assert from 'node:assert/strict';
import { createHmac, createVerify, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { zipSync } from 'fflate';
import {
  buildSanitizedEnv,
  createIsolatedTempDir,
  extractZipSafely,
  removeDirSafe,
  startEphemeralStaticServer,
} from '../src/lib/archiveSandbox.ts';
import { createApp } from '../src/app.ts';
import { serverEnv } from '../src/config/env.ts';
import {
  createGitHubAppJwt,
  createRepairBranchAndPullRequest,
  decryptServerToken,
  downloadRepositoryZipball,
  encryptServerToken,
  exchangeGitHubOAuthCode,
  fetchInstallationMetadata,
  getInstallationAccessToken,
  listInstallationRepositories,
  listRepositoryBranches,
  listUserAppInstallations,
  verifyGitHubWebhookSignature,
  verifyInstallationAccountAndPermissions,
  verifyUserAccessToInstallation,
} from '../src/lib/githubApp.ts';
import { HttpError } from '../src/middleware/errorHandler.ts';
import { runAccessibilityScan } from '../src/workers/accessibilityScanner.ts';

describe('GitHub App Authentication, Sandbox & PR Workflow', () => {
  let mockServer: http.Server;
  let mockBaseUrl = '';
  let prevApiBase: string | undefined;
  let prevWebBase: string | undefined;
  let prevAppId: string;
  let prevClientId: string;
  let prevClientSecret: string;
  let prevPrivateKey: string;
  let rsaPublicKeyPem = '';
  let rsaPrivateKeyPem = '';
  let createdRefs: Array<{ ref: string; sha: string }> = [];
  let createdCommits: Array<{ path: string; branch: string; content: string }> = [];
  let createdPrs: Array<{ title: string; head: string; base: string; body: string }> = [];
  let nextTokenStatus = 201;
  let mockInstallationsResponse: Array<Record<string, unknown>> = [
    { id: 9001, app_id: 123456, account: { login: 'Darshan82775', type: 'User' } },
  ];
  let mockAppInstallationMeta: Record<string, unknown> = {
    id: 9001,
    app_id: 123456,
    account: { login: 'Darshan82775', type: 'User' },
    repository_selection: 'selected',
    permissions: { metadata: 'read', contents: 'write', pull_requests: 'write' },
    suspended_at: null,
  };
  let lastOAuthBody: Record<string, unknown> | null = null;

  before(async () => {
    const pair = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    rsaPublicKeyPem = pair.publicKey;
    rsaPrivateKeyPem = pair.privateKey;

    prevApiBase = process.env.GITHUB_API_BASE_URL;
    prevWebBase = process.env.GITHUB_WEB_BASE_URL;
    prevAppId = serverEnv.GITHUB_APP_ID;
    prevClientId = serverEnv.GITHUB_CLIENT_ID;
    prevClientSecret = serverEnv.GITHUB_CLIENT_SECRET;
    prevPrivateKey = serverEnv.GITHUB_PRIVATE_KEY;

    const repoZip = Buffer.from(
      zipSync({
        'acme-web-main/index.html': Buffer.from(
          '<!doctype html><html lang="en"><head><title>Repo Demo</title></head><body><main><h1>Portal</h1><img src="logo.png"></main></body></html>',
          'utf8',
        ),
        'acme-web-main/.env': Buffer.from('SECRET_TOKEN=should_never_extract', 'utf8'),
        'acme-web-main/.git/hooks/pre-commit': Buffer.from('#!/bin/sh\necho bad', 'utf8'),
      }),
    );

    mockServer = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const rawBody = Buffer.concat(chunks).toString('utf8');

      if (url.pathname === '/login/oauth/access_token') {
        lastOAuthBody = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : null;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'ghu_mock_user_token' }));
        return;
      }

      if (url.pathname === '/user') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ login: 'octo-dev' }));
        return;
      }

      if (url.pathname === '/user/installations') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ installations: mockInstallationsResponse }));
        return;
      }

      if (url.pathname === '/app/installations/9001') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(mockAppInstallationMeta));
        return;
      }

      if (url.pathname === '/app/installations/9998') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ...mockAppInstallationMeta, id: 9998, app_id: 777777 }));
        return;
      }

      if (url.pathname === '/app/installations/9001/access_tokens') {
        if (nextTokenStatus !== 201) {
          res.writeHead(nextTokenStatus, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'Not Found' }));
          return;
        }
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            token: 'ghs_mock_installation_token',
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
          }),
        );
        return;
      }

      if (url.pathname === '/installation/repositories') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            total_count: 2,
            repositories: [
              {
                id: 101,
                name: 'web-portal',
                full_name: 'acme/web-portal',
                private: true,
                default_branch: 'main',
                owner: { login: 'acme' },
                permissions: { pull: true, push: true },
              },
            ],
          }),
        );
        return;
      }

      if (url.pathname === '/repos/acme/web-portal/branches') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            { name: 'main', protected: true, commit: { sha: 'abc123def456' } },
            { name: 'develop', protected: false, commit: { sha: 'def456789012' } },
          ]),
        );
        return;
      }

      if (url.pathname === '/repos/acme/web-portal/zipball/main') {
        res.writeHead(200, { 'Content-Type': 'application/zip' });
        res.end(repoZip);
        return;
      }

      if (url.pathname === '/repos/acme/web-portal/git/ref/heads/main') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ object: { sha: 'abc123def456' } }));
        return;
      }

      if (url.pathname === '/repos/acme/web-portal/git/refs' && req.method === 'POST') {
        const body = JSON.parse(rawBody) as { ref: string; sha: string };
        createdRefs.push(body);
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ref: body.ref }));
        return;
      }

      if (url.pathname === '/repos/acme/web-portal/contents/index.html' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ sha: 'file-sha-001' }));
        return;
      }

      if (url.pathname === '/repos/acme/web-portal/contents/index.html' && req.method === 'PUT') {
        const body = JSON.parse(rawBody) as { branch: string; content: string };
        createdCommits.push({
          path: 'index.html',
          branch: body.branch,
          content: Buffer.from(body.content, 'base64').toString('utf8'),
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ commit: { sha: 'commit-sha-002' } }));
        return;
      }

      if (url.pathname === '/repos/acme/web-portal/pulls' && req.method === 'POST') {
        const body = JSON.parse(rawBody) as {
          title: string;
          head: string;
          base: string;
          body: string;
        };
        createdPrs.push(body);
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            number: 42,
            html_url: 'https://github.com/acme/web-portal/pull/42',
          }),
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const addr = mockServer.address() as { port: number };
    mockBaseUrl = `http://127.0.0.1:${addr.port}`;

    process.env.GITHUB_API_BASE_URL = mockBaseUrl;
    process.env.GITHUB_WEB_BASE_URL = mockBaseUrl;
    serverEnv.GITHUB_APP_ID = '123456';
    serverEnv.GITHUB_CLIENT_ID = 'Iv1.testclientid';
    serverEnv.GITHUB_CLIENT_SECRET = 'test-client-secret';
    serverEnv.GITHUB_PRIVATE_KEY = rsaPrivateKeyPem;
  });

  after(async () => {
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    process.env.GITHUB_API_BASE_URL = prevApiBase;
    process.env.GITHUB_WEB_BASE_URL = prevWebBase;
    serverEnv.GITHUB_APP_ID = prevAppId;
    serverEnv.GITHUB_CLIENT_ID = prevClientId;
    serverEnv.GITHUB_CLIENT_SECRET = prevClientSecret;
    serverEnv.GITHUB_PRIVATE_KEY = prevPrivateKey;
  });

  it('signs verifiable RS256 GitHub App JWTs and encrypts cached server tokens', () => {
    const jwt = createGitHubAppJwt('123456', rsaPrivateKeyPem, 1_700_000_000);
    const [hdr, pay, sig] = jwt.split('.');
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${hdr}.${pay}`);
    verifier.end();
    assert.equal(verifier.verify(rsaPublicKeyPem, Buffer.from(sig, 'base64url')), true);

    const decodedPayload = JSON.parse(Buffer.from(pay, 'base64url').toString('utf8')) as {
      iss: string;
    };
    assert.equal(decodedPayload.iss, '123456');

    const encrypted = encryptServerToken('ghs_secret_token_value');
    assert.equal(encrypted.includes('ghs_secret_token_value'), false);
    assert.equal(decryptServerToken(encrypted), 'ghs_secret_token_value');
  });

  it('verifies X-Hub-Signature-256 webhook signatures cleanly and rejects tampering', () => {
    const body = Buffer.from('{"action":"deleted","installation":{"id":9001}}', 'utf8');
    const secret = 'webhook-secret-xyz';
    const digest = createHmac('sha256', secret).update(body).digest('hex');

    assert.equal(verifyGitHubWebhookSignature(body, `sha256=${digest}`, secret), true);
    assert.equal(verifyGitHubWebhookSignature(body, `sha256=${'0'.repeat(64)}`, secret), false);
    assert.equal(verifyGitHubWebhookSignature(body, undefined, secret), false);
  });

  it('strips secrets and isolates HOME/USERPROFILE in buildSanitizedEnv', () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'secret-role';
    process.env.GITHUB_PRIVATE_KEY = 'secret-pem';
    const safe = buildSanitizedEnv('/tmp/isolated-home');

    assert.equal(safe.SUPABASE_SERVICE_ROLE_KEY, undefined);
    assert.equal(safe.GITHUB_PRIVATE_KEY, undefined);
    assert.equal(safe.GITHUB_CLIENT_SECRET, undefined);
    assert.equal(safe.HOME, '/tmp/isolated-home');
    assert.equal(safe.USERPROFILE, '/tmp/isolated-home');
    assert.equal(safe.npm_config_ignore_scripts, 'true');
  });

  it('verifies installation ownership and blocks unauthorized installation claims', async () => {
    const userToken = await exchangeGitHubOAuthCode('mock-code');
    assert.equal(userToken, 'ghu_mock_user_token');

    const okInstall = await verifyUserAccessToInstallation(userToken, '9001');
    assert.equal(okInstall.githubUserLogin, 'octo-dev');
    assert.equal(okInstall.installationId, '9001');

    await assert.rejects(
      () => verifyUserAccessToInstallation(userToken, '9999'),
      (err: unknown) => err instanceof HttpError && err.status === 403,
    );
  });

  it('lists repos & branches, downloads zipball safely without .env/.git, scans UI, and opens repair PR on dedicated branch', async () => {
    createdRefs = [];
    createdCommits = [];
    createdPrs = [];
    nextTokenStatus = 201;

    const statusUpdates: Array<Record<string, unknown>> = [];
    const tokenDeletes: string[] = [];

    const mockDb = {
      from(table: string) {
        let mode = 'select';
        const builder: Record<string, unknown> = {
          select() { mode = 'select'; return builder; },
          update(patch: Record<string, unknown>) {
            mode = 'update';
            if (table === 'github_connections') statusUpdates.push(patch);
            return builder;
          },
          delete() {
            mode = 'delete';
            if (table === 'github_installation_tokens') tokenDeletes.push('deleted');
            return builder;
          },
          async upsert() { return { data: null, error: null }; },
          eq() { return builder; },
          async maybeSingle() { return { data: null, error: null }; },
          then(resolve: (val: unknown) => void) {
            if (mode === 'update' || mode === 'delete') return resolve({ data: null, error: null });
            return resolve({ data: null, error: null });
          },
        };
        return builder;
      },
    } as unknown as SupabaseClient;

    const token = await getInstallationAccessToken(mockDb, '9001');
    assert.equal(token, 'ghs_mock_installation_token');

    const repoPage = await listInstallationRepositories({ token, page: 1, perPage: 1 });
    assert.equal(repoPage.repositories[0].fullName, 'acme/web-portal');
    assert.equal(repoPage.repositories[0].defaultBranch, 'main');
    assert.equal(repoPage.hasMore, true);

    const branchPage = await listRepositoryBranches({ token, owner: 'acme', repo: 'web-portal' });
    assert.equal(branchPage.branches.length, 2);
    assert.equal(branchPage.branches[0].name, 'main');
    assert.equal(branchPage.branches[0].protected, true);

    const zipBytes = await downloadRepositoryZipball({
      token,
      owner: 'acme',
      repo: 'web-portal',
      ref: 'main',
    });

    const tempDir = await createIsolatedTempDir('accessable-gh-test-');
    let staticServer: { url: string; close: () => Promise<void> } | null = null;
    try {
      const files = await extractZipSafely(zipBytes, tempDir);
      assert.equal(files.some((f) => f.endsWith('.env')), false);
      assert.equal(files.some((f) => f.includes('.git/')), false);
      const rootHtml = await fs.readFile(`${tempDir}/acme-web-main/index.html`, 'utf8');
      assert.ok(rootHtml.includes('Portal'));

      staticServer = await startEphemeralStaticServer(`${tempDir}/acme-web-main`);
      const scan = await runAccessibilityScan({
        targetUrl: staticServer.url,
        wcagLevel: '2.2-AA',
      });
      assert.ok(scan.issues.some((i) => i.ruleId === 'image-alt'));
    } finally {
      if (staticServer) await staticServer.close().catch(() => undefined);
      await removeDirSafe(tempDir);
    }

    // Refuse pushing directly to base branch
    await assert.rejects(
      () =>
        createRepairBranchAndPullRequest({
          token,
          owner: 'acme',
          repo: 'web-portal',
          baseBranch: 'main',
          repairBranch: 'main',
          filePath: 'index.html',
          updatedContent: '<html></html>',
          commitMessage: 'bad',
          prTitle: 'bad',
          prBody: 'bad',
        }),
      (err: unknown) => err instanceof HttpError && err.status === 422,
    );

    // Create dedicated branch & PR
    const pr = await createRepairBranchAndPullRequest({
      token,
      owner: 'acme',
      repo: 'web-portal',
      baseBranch: 'main',
      repairBranch: 'accessable/fix-image-alt-1234',
      filePath: 'index.html',
      updatedContent: '<img src="logo.png" alt="Portal logo">',
      commitMessage: 'fix(a11y): add alt text',
      prTitle: 'fix(a11y): Images must have alternative text',
      prBody: 'Verified accessibility fix.',
    });

    assert.equal(pr.branchName, 'accessable/fix-image-alt-1234');
    assert.equal(pr.prNumber, 42);
    assert.equal(createdRefs[0].ref, 'refs/heads/accessable/fix-image-alt-1234');
    assert.equal(createdCommits[0].branch, 'accessable/fix-image-alt-1234');
    assert.equal(createdPrs[0].base, 'main');

    // Revoked installation handling marks connection revoked and clears token cache
    nextTokenStatus = 404;
    await assert.rejects(
      () => getInstallationAccessToken(mockDb, '9001'),
      (err: unknown) => err instanceof HttpError && err.status === 401,
    );
    assert.equal(statusUpdates[0]?.status, 'revoked');
    assert.equal(tokenDeletes.length, 1);
  });

  it('filters installations by app_id, validates permissions & app ownership, and omits redirect_uri when requested', async () => {
    mockInstallationsResponse = [
      { id: 9001, app_id: 123456, account: { login: 'Darshan82775', type: 'User' } },
      { id: 8888, app_id: 999999, account: { login: 'other-app', type: 'User' } },
    ];

    const tokenNoRedirect = await exchangeGitHubOAuthCode('mock-code', false);
    assert.equal(tokenNoRedirect, 'ghu_mock_user_token');
    assert.equal(lastOAuthBody?.redirect_uri, undefined);

    const tokenWithRedirect = await exchangeGitHubOAuthCode('mock-code', true);
    assert.equal(tokenWithRedirect, 'ghu_mock_user_token');
    assert.ok(typeof lastOAuthBody?.redirect_uri === 'string');

    const userInstalls = await listUserAppInstallations(tokenWithRedirect);
    assert.deepEqual(
      userInstalls.installations.map((i) => i.id),
      ['9001'],
    );

    const validMeta = await fetchInstallationMetadata('9001');
    assert.doesNotThrow(() => verifyInstallationAccountAndPermissions(validMeta, '123456'));

    const wrongAppMeta = await fetchInstallationMetadata('9998');
    assert.throws(
      () => verifyInstallationAccountAndPermissions(wrongAppMeta, '123456'),
      (err: unknown) => err instanceof HttpError && err.status === 403,
    );

    assert.throws(
      () =>
        verifyInstallationAccountAndPermissions(
          {
            ...validMeta,
            permissions: { metadata: 'read', contents: 'read', pull_requests: 'write' },
          },
          '123456',
        ),
      (err: unknown) => err instanceof HttpError && err.status === 403,
    );
  });

  it('enforces auth, validates callback/setup parameters, and checks webhook HMAC via HTTP routes', async () => {
    const prevWebhookSecret = serverEnv.GITHUB_WEBHOOK_SECRET;
    serverEnv.GITHUB_WEBHOOK_SECRET = 'test-webhook-secret';
    const app = createApp(['http://localhost:5173']);
    const apiServer = http.createServer(app);
    await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
    const apiAddr = apiServer.address() as { port: number };
    const apiBase = `http://127.0.0.1:${apiAddr.port}`;

    try {
      // Unauthenticated requests to protected GitHub endpoints must be rejected
      for (const endpoint of [
        '/api/v1/integrations/github',
        '/api/v1/integrations/github/authorize',
        '/api/v1/integrations/github/repositories',
        '/api/v1/integrations/github/repositories/Darshan82775/AccessAble/branches',
      ]) {
        const res = await fetch(`${apiBase}${endpoint}`);
        assert.ok(res.status === 401 || res.status === 503);
      }

      // Invalid/missing callback params redirect safely with explicit reason
      const missingRes = await fetch(`${apiBase}/api/v1/integrations/github/callback`, {
        redirect: 'manual',
      });
      assert.equal(missingRes.status, 302);
      const missingLoc = missingRes.headers.get('location') ?? '';
      assert.ok(missingLoc.includes('github=error'));

      // Pending org approval redirects cleanly without failing on missing code
      const reqRes = await fetch(
        `${apiBase}/api/v1/integrations/github/setup?setup_action=request`,
        { redirect: 'manual' },
      );
      assert.equal(reqRes.status, 302);
      assert.ok((reqRes.headers.get('location') ?? '').includes('github=pending_approval'));

      // Webhook rejects invalid signature and accepts valid HMAC signature
      const payload = JSON.stringify({ action: 'deleted', installation: { id: 9001 } });
      const badWebhook = await fetch(`${apiBase}/api/v1/integrations/github/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-github-event': 'installation',
          'x-hub-signature-256': `sha256=${'a'.repeat(64)}`,
        },
        body: payload,
      });
      assert.equal(badWebhook.status, 401);

      const goodSig = createHmac('sha256', 'test-webhook-secret').update(payload).digest('hex');
      const goodWebhook = await fetch(`${apiBase}/api/v1/integrations/github/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-github-event': 'installation',
          'x-hub-signature-256': `sha256=${goodSig}`,
        },
        body: payload,
      });
      assert.equal(goodWebhook.status, 200);
    } finally {
      serverEnv.GITHUB_WEBHOOK_SECRET = prevWebhookSecret;
      await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    }
  });
});

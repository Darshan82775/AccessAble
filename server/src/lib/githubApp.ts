import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createSign,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getGitHubCallbackUrl, serverEnv } from '../config/env.ts';
import { HttpError } from '../middleware/errorHandler.ts';

const DEFAULT_GITHUB_API_BASE = 'https://api.github.com';
const DEFAULT_GITHUB_WEB_BASE = 'https://github.com';

export function getGitHubApiBase(): string {
  return (process.env.GITHUB_API_BASE_URL?.trim() || DEFAULT_GITHUB_API_BASE).replace(/\/+$/, '');
}

export function getGitHubWebBase(): string {
  return (process.env.GITHUB_WEB_BASE_URL?.trim() || DEFAULT_GITHUB_WEB_BASE).replace(/\/+$/, '');
}

export function normalizePrivateKeyPem(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.includes('-----BEGIN')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  // Support base64-encoded PEM values often used in CI/PaaS secrets
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
    if (decoded.includes('-----BEGIN')) {
      return decoded.replace(/\\n/g, '\n');
    }
  } catch {
    // Fall through
  }
  return trimmed.replace(/\\n/g, '\n');
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function createGitHubAppJwt(
  appId: string,
  privateKeyRaw: string,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const pem = normalizePrivateKeyPem(privateKeyRaw);
  if (!appId || !pem) {
    throw new HttpError(503, 'BACKEND_NOT_CONFIGURED', 'GitHub App ID or private key is missing.');
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: nowSec - 60,
      exp: nowSec + 540, // max allowed by GitHub is 10 minutes
      iss: appId,
    }),
  );

  const signingInput = `${header}.${payload}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(pem));
  return `${signingInput}.${signature}`;
}

export function verifyGitHubWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!secret || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const expectedHex = createHmac('sha256', secret).update(rawBody).digest('hex');
  const providedHex = signatureHeader.slice('sha256='.length);
  if (expectedHex.length !== providedHex.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(providedHex, 'hex'));
}

function deriveEncryptionKey(): Buffer {
  const material = `${serverEnv.GITHUB_CLIENT_SECRET}:${serverEnv.SUPABASE_SERVICE_ROLE_KEY}:${serverEnv.GITHUB_APP_ID}`;
  return createHash('sha256').update(material).digest();
}

export function encryptServerToken(plaintext: string): string {
  const key = deriveEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptServerToken(encoded: string): string {
  const parts = encoded.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted token payload.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = createDecipheriv(
    'aes-256-gcm',
    deriveEncryptionKey(),
    Buffer.from(ivB64, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

async function githubFetchJson<T>(url: string, init: RequestInit = {}): Promise<{ status: number; ok: boolean; data: T | null; rawError?: string }> {
  const headers = new Headers(init.headers ?? {});
  if (!headers.has('Accept')) headers.set('Accept', 'application/vnd.github+json');
  if (!headers.has('User-Agent')) headers.set('User-Agent', 'AccessAble-GitHub-App/1.0');
  if (!headers.has('X-GitHub-Api-Version')) headers.set('X-GitHub-Api-Version', '2022-11-28');

  const response = await fetch(url, {
    ...init,
    headers,
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const rawError = await response.text().catch(() => '');
    return { status: response.status, ok: false, data: null, rawError };
  }

  const data = (await response.json()) as T;
  return { status: response.status, ok: true, data };
}

export interface GitHubInstallationMetadata {
  id: number;
  appId: number;
  accountLogin: string;
  accountType: 'User' | 'Organization';
  repositorySelection: 'all' | 'selected';
  permissions: Record<string, string>;
  suspendedAt: string | null;
}

export async function fetchInstallationMetadata(
  installationId: string,
): Promise<GitHubInstallationMetadata> {
  const jwt = createGitHubAppJwt(serverEnv.GITHUB_APP_ID, serverEnv.GITHUB_PRIVATE_KEY);
  const res = await githubFetchJson<{
    id: number;
    app_id: number;
    account?: { login?: string; type?: string };
    repository_selection?: string;
    permissions?: Record<string, string>;
    suspended_at?: string | null;
  }>(`${getGitHubApiBase()}/app/installations/${encodeURIComponent(installationId)}`, {
    headers: { Authorization: `Bearer ${jwt}` },
  });

  if (!res.ok || !res.data) {
    throw new HttpError(
      res.status === 404 ? 404 : 502,
      res.status === 404 ? 'NOT_FOUND' : 'SERVER_ERROR',
      res.status === 404
        ? 'GitHub App installation no longer exists on GitHub.'
        : 'Failed to inspect GitHub App installation.',
    );
  }

  return {
    id: res.data.id,
    appId: res.data.app_id,
    accountLogin: res.data.account?.login ?? 'github-account',
    accountType: res.data.account?.type === 'Organization' ? 'Organization' : 'User',
    repositorySelection: res.data.repository_selection === 'all' ? 'all' : 'selected',
    permissions: res.data.permissions ?? {},
    suspendedAt: res.data.suspended_at ?? null,
  };
}

export async function exchangeGitHubOAuthCode(
  code: string,
  includeRedirectUri = true,
): Promise<string> {
  const payload: Record<string, string> = {
    client_id: serverEnv.GITHUB_CLIENT_ID,
    client_secret: serverEnv.GITHUB_CLIENT_SECRET,
    code,
  };
  if (includeRedirectUri) {
    payload.redirect_uri = getGitHubCallbackUrl();
  }

  const response = await fetch(`${getGitHubWebBase()}/login/oauth/access_token`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'AccessAble-GitHub-App/1.0',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Failed to exchange GitHub authorization code.');
  }

  const body = (await response.json()) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!body.access_token) {
    throw new HttpError(
      401,
      'UNAUTHORIZED',
      body.error_description ?? body.error ?? 'GitHub authorization did not issue a user access token.',
    );
  }
  return body.access_token;
}

export interface UserAccessibleInstallation {
  id: string;
  appId?: number;
  accountLogin?: string;
  accountType?: 'User' | 'Organization';
}

export async function listUserAppInstallations(
  userAccessToken: string,
): Promise<{ githubUserLogin: string; installations: UserAccessibleInstallation[] }> {
  const userRes = await githubFetchJson<{ login?: string }>(`${getGitHubApiBase()}/user`, {
    headers: { Authorization: `Bearer ${userAccessToken}` },
  });
  if (!userRes.ok || !userRes.data?.login) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Failed to verify GitHub user identity.');
  }

  const instRes = await githubFetchJson<{
    installations?: Array<{
      id: number;
      app_id?: number;
      account?: { login?: string; type?: string };
    }>;
  }>(`${getGitHubApiBase()}/user/installations?per_page=100`, {
    headers: { Authorization: `Bearer ${userAccessToken}` },
  });

  if (!instRes.ok || !instRes.data?.installations) {
    throw new HttpError(403, 'FORBIDDEN', 'Unable to verify GitHub App installations for this user.');
  }

  const expectedAppId = serverEnv.GITHUB_APP_ID?.trim();
  const filtered = instRes.data.installations.filter(
    (inst) => inst.app_id === undefined || !expectedAppId || String(inst.app_id) === expectedAppId,
  );

  return {
    githubUserLogin: userRes.data.login,
    installations: filtered.map((i) => ({
      id: String(i.id),
      appId: i.app_id,
      accountLogin: i.account?.login,
      accountType: i.account?.type === 'Organization' ? 'Organization' : 'User',
    })),
  };
}

export function verifyInstallationAccountAndPermissions(
  meta: GitHubInstallationMetadata,
  expectedAppId: string,
): void {
  if (expectedAppId && String(meta.appId) !== String(expectedAppId)) {
    throw new HttpError(
      403,
      'FORBIDDEN',
      'GitHub App installation belongs to a different GitHub App.',
    );
  }

  if (!meta.accountLogin) {
    throw new HttpError(
      422,
      'VALIDATION_ERROR',
      'GitHub App installation is missing account information.',
    );
  }

  const metadataAccess = meta.permissions.metadata;
  const contentsAccess = meta.permissions.contents;
  const pullRequestsAccess = meta.permissions.pull_requests;

  const hasMetadata = metadataAccess === 'read' || metadataAccess === 'write';
  const hasContents = contentsAccess === 'write';
  const hasPullRequests = pullRequestsAccess === 'write';

  if (!hasMetadata || !hasContents || !hasPullRequests) {
    throw new HttpError(
      403,
      'FORBIDDEN',
      'GitHub App installation is missing required permissions (Metadata: Read, Contents: Read & Write, Pull requests: Read & Write).',
    );
  }
}

export async function verifyUserAccessToInstallation(
  userAccessToken: string,
  targetInstallationId?: string,
): Promise<{ githubUserLogin: string; installationId: string }> {
  const { githubUserLogin, installations } = await listUserAppInstallations(userAccessToken);
  const accessibleIds = installations.map((i) => i.id);

  if (targetInstallationId) {
    if (!accessibleIds.includes(String(targetInstallationId))) {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'Authenticated GitHub account does not have access to this App installation.',
      );
    }
    return {
      githubUserLogin,
      installationId: String(targetInstallationId),
    };
  }

  if (accessibleIds.length === 0) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      'No AccessAble GitHub App installation found for your GitHub account.',
    );
  }

  return {
    githubUserLogin,
    installationId: accessibleIds[0],
  };
}

export async function markInstallationRevoked(
  db: SupabaseClient,
  installationId: string,
  nextStatus: 'revoked' | 'suspended' = 'revoked',
): Promise<void> {
  await db
    .from('github_connections')
    .update({
      status: nextStatus,
      revoked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('installation_id', installationId);

  await db
    .from('github_installation_tokens')
    .delete()
    .eq('installation_id', installationId);
}

export async function getInstallationAccessToken(
  db: SupabaseClient,
  installationId: string,
): Promise<string> {
  // Check encrypted server-only cache first (refresh if expiring within 2 minutes)
  const { data: cached } = await db
    .from('github_installation_tokens')
    .select('access_token_encrypted, expires_at')
    .eq('installation_id', installationId)
    .maybeSingle();

  if (cached?.access_token_encrypted && cached?.expires_at) {
    const expiresMs = new Date(cached.expires_at as string).getTime();
    if (expiresMs - Date.now() > 120_000) {
      try {
        return decryptServerToken(cached.access_token_encrypted as string);
      } catch {
        // Ignore corrupted cache entry and mint fresh token
      }
    }
  }

  const jwt = createGitHubAppJwt(serverEnv.GITHUB_APP_ID, serverEnv.GITHUB_PRIVATE_KEY);
  const res = await githubFetchJson<{ token: string; expires_at: string }>(
    `${getGitHubApiBase()}/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
    },
  );

  if (!res.ok || !res.data?.token) {
    if (res.status === 404 || res.status === 403 || res.status === 401) {
      await markInstallationRevoked(
        db,
        installationId,
        res.status === 403 ? 'suspended' : 'revoked',
      );
      throw new HttpError(
        401,
        'UNAUTHORIZED',
        'GitHub App installation access has been revoked or suspended. Reconnect on GitHub Connections.',
      );
    }
    throw new HttpError(502, 'SERVER_ERROR', 'Failed to obtain GitHub App installation access token.');
  }

  await db.from('github_installation_tokens').upsert({
    installation_id: installationId,
    access_token_encrypted: encryptServerToken(res.data.token),
    expires_at: res.data.expires_at,
    updated_at: new Date().toISOString(),
  });

  return res.data.token;
}

export interface GitHubRepoSummary {
  id: string;
  fullName: string;
  name: string;
  owner: string;
  defaultBranch: string;
  private: boolean;
  permissions?: {
    pull?: boolean;
    push?: boolean;
    admin?: boolean;
  };
  updatedAt?: string;
}

export async function listInstallationRepositories(params: {
  token: string;
  page?: number;
  perPage?: number;
}): Promise<{ repositories: GitHubRepoSummary[]; totalCount: number; hasMore: boolean }> {
  const page = Math.max(1, params.page ?? 1);
  const perPage = Math.min(100, Math.max(1, params.perPage ?? 20));

  const res = await githubFetchJson<{
    total_count?: number;
    repositories?: Array<{
      id: number;
      name: string;
      full_name: string;
      private: boolean;
      default_branch: string;
      updated_at?: string;
      owner?: { login?: string };
      permissions?: { pull?: boolean; push?: boolean; admin?: boolean };
    }>;
  }>(`${getGitHubApiBase()}/installation/repositories?page=${page}&per_page=${perPage}`, {
    headers: { Authorization: `Bearer ${params.token}` },
  });

  if (!res.ok || !res.data) {
    throw new HttpError(
      res.status === 401 || res.status === 403 ? 401 : 502,
      res.status === 401 || res.status === 403 ? 'UNAUTHORIZED' : 'SERVER_ERROR',
      res.status === 401 || res.status === 403
        ? 'GitHub App installation token rejected or permissions revoked.'
        : 'Failed to retrieve repositories from GitHub.',
    );
  }

  const totalCount = res.data.total_count ?? res.data.repositories?.length ?? 0;
  const repositories: GitHubRepoSummary[] = (res.data.repositories ?? []).map((r) => ({
    id: String(r.id),
    fullName: r.full_name,
    name: r.name,
    owner: r.owner?.login ?? r.full_name.split('/')[0] ?? '',
    defaultBranch: r.default_branch,
    private: Boolean(r.private),
    permissions: r.permissions,
    updatedAt: r.updated_at,
  }));

  return {
    repositories,
    totalCount,
    hasMore: page * perPage < totalCount,
  };
}

export interface GitHubBranchSummary {
  name: string;
  protected: boolean;
  commitSha: string;
}

export async function listRepositoryBranches(params: {
  token: string;
  owner: string;
  repo: string;
  page?: number;
  perPage?: number;
}): Promise<{ branches: GitHubBranchSummary[]; hasMore: boolean }> {
  const page = Math.max(1, params.page ?? 1);
  const perPage = Math.min(100, Math.max(1, params.perPage ?? 30));

  const res = await githubFetchJson<
    Array<{
      name: string;
      protected?: boolean;
      commit?: { sha?: string };
    }>
  >(
    `${getGitHubApiBase()}/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(
      params.repo,
    )}/branches?page=${page}&per_page=${perPage}`,
    {
      headers: { Authorization: `Bearer ${params.token}` },
    },
  );

  if (!res.ok || !res.data) {
    throw new HttpError(
      res.status === 404 ? 404 : res.status === 403 ? 403 : 502,
      res.status === 404 ? 'NOT_FOUND' : res.status === 403 ? 'FORBIDDEN' : 'SERVER_ERROR',
      'Could not load branches for this repository. Verify App repository access.',
    );
  }

  return {
    branches: res.data.map((b) => ({
      name: b.name,
      protected: Boolean(b.protected),
      commitSha: b.commit?.sha ?? '',
    })),
    hasMore: res.data.length === perPage,
  };
}

export async function resolveBranchHeadSha(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
}): Promise<string> {
  const res = await githubFetchJson<{ object?: { sha?: string } }>(
    `${getGitHubApiBase()}/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(
      params.repo,
    )}/git/ref/heads/${params.branch.split('/').map(encodeURIComponent).join('/')}`,
    {
      headers: { Authorization: `Bearer ${params.token}` },
    },
  );

  if (!res.ok || !res.data?.object?.sha) {
    throw new HttpError(
      res.status === 404 ? 404 : 502,
      res.status === 404 ? 'NOT_FOUND' : 'SERVER_ERROR',
      `Branch "${params.branch}" was not found or is inaccessible in ${params.owner}/${params.repo}.`,
    );
  }

  return res.data.object.sha;
}

export async function downloadRepositoryZipball(params: {
  token: string;
  owner: string;
  repo: string;
  ref: string;
}): Promise<Uint8Array> {
  const url = `${getGitHubApiBase()}/repos/${encodeURIComponent(
    params.owner,
  )}/${encodeURIComponent(params.repo)}/zipball/${encodeURIComponent(params.ref)}`;

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${params.token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'AccessAble-GitHub-App/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(45000),
  });

  if (!response.ok) {
    throw new HttpError(
      response.status === 404 ? 404 : 502,
      resErrorCode(response.status),
      `Failed to retrieve source zipball for ${params.owner}/${params.repo}@${params.ref} (HTTP ${response.status}).`,
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  return new Uint8Array(arrayBuffer);
}

function resErrorCode(status: number): string {
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  return 'SERVER_ERROR';
}

export async function pushRepairBranchCommit(params: {
  token: string;
  owner: string;
  repo: string;
  baseBranch: string;
  repairBranch: string;
  filePath: string;
  updatedContent: string;
  commitMessage: string;
}): Promise<{ branchName: string; commitSha?: string }> {
  const { token, owner, repo, baseBranch, repairBranch, filePath } = params;

  if (repairBranch === baseBranch) {
    throw new HttpError(
      422,
      'VALIDATION_ERROR',
      'Refusing to push directly to the base branch; a dedicated repair branch is required.',
    );
  }

  const baseSha = await resolveBranchHeadSha({ token, owner, repo, branch: baseBranch });

  // 1. Create dedicated repair branch (never modify baseBranch directly)
  const createRefRes = await githubFetchJson<{ ref?: string }>(
    `${getGitHubApiBase()}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ref: `refs/heads/${repairBranch}`,
        sha: baseSha,
      }),
    },
  );

  if (!createRefRes.ok && createRefRes.status !== 422) {
    throw new HttpError(
      502,
      'SERVER_ERROR',
      `Failed to create repair branch "${repairBranch}" (HTTP ${createRefRes.status}). Confirm Contents: Read & Write permission.`,
    );
  }

  // 2. Fetch current file SHA on repair branch
  const encodedFilePath = filePath.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
  const existingFileRes = await githubFetchJson<{ sha?: string }>(
    `${getGitHubApiBase()}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
      repo,
    )}/contents/${encodedFilePath}?ref=${encodeURIComponent(repairBranch)}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  // 3. Commit ONLY the approved file onto the dedicated repair branch
  const updateRes = await githubFetchJson<{ commit?: { sha?: string } }>(
    `${getGitHubApiBase()}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
      repo,
    )}/contents/${encodedFilePath}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: params.commitMessage,
        content: Buffer.from(params.updatedContent, 'utf8').toString('base64'),
        branch: repairBranch,
        ...(existingFileRes.ok && existingFileRes.data?.sha
          ? { sha: existingFileRes.data.sha }
          : {}),
      }),
    },
  );

  if (!updateRes.ok) {
    throw new HttpError(
      502,
      'SERVER_ERROR',
      `Failed to commit repair change to "${repairBranch}" (HTTP ${updateRes.status}).`,
    );
  }

  return {
    branchName: repairBranch,
    commitSha: updateRes.data?.commit?.sha,
  };
}

export async function createRepairBranchAndPullRequest(params: {
  token: string;
  owner: string;
  repo: string;
  baseBranch: string;
  repairBranch: string;
  filePath: string;
  updatedContent: string;
  commitMessage: string;
  prTitle: string;
  prBody: string;
}): Promise<{ branchName: string; prNumber: number; prUrl: string }> {
  const { token, owner, repo, baseBranch, repairBranch } = params;

  await pushRepairBranchCommit({
    token,
    owner,
    repo,
    baseBranch,
    repairBranch,
    filePath: params.filePath,
    updatedContent: params.updatedContent,
    commitMessage: params.commitMessage,
  });

  // 4. Open Pull Request against baseBranch
  const prRes = await githubFetchJson<{ number: number; html_url: string }>(
    `${getGitHubApiBase()}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: params.prTitle,
        head: repairBranch,
        base: baseBranch,
        body: params.prBody,
      }),
    },
  );

  if (!prRes.ok || !prRes.data?.html_url) {
    throw new HttpError(
      502,
      'SERVER_ERROR',
      `Failed to create Pull Request from "${repairBranch}" into "${baseBranch}" (HTTP ${prRes.status}). Confirm Pull Requests: Read & Write permission.`,
    );
  }

  return {
    branchName: repairBranch,
    prNumber: prRes.data.number,
    prUrl: prRes.data.html_url,
  };
}

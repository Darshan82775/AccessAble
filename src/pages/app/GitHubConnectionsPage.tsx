import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  Unplug,
} from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { PageHeader } from '@/components/layout/PageHeader';
import { BackendNotice } from '@/components/ui/BackendNotice';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { useBackendResource } from '@/hooks/useBackendResource';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useToast } from '@/hooks/useToast';
import { githubService } from '@/services/verificationService';
import type {
  GitHubBranchSummary,
  GitHubConnectionState,
  GitHubRepositoryItem,
} from '@/types/accessibility';

export function GitHubConnectionsPage() {
  useDocumentTitle('GitHub Connections');
  const [searchParams, setSearchParams] = useSearchParams();
  const { pushToast } = useToast();

  const [page, setPage] = useState(1);
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepositoryItem | null>(null);
  const [branches, setBranches] = useState<GitHubBranchSummary[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchesError, setBranchesError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);

  const fetcher = useCallback(() => githubService.getConnectionState(page, 15), [page]);
  const connection = useBackendResource<GitHubConnectionState>(fetcher);

  // Surface installation callback outcomes and clear query parameters cleanly
  useEffect(() => {
    const githubParam = searchParams.get('github');
    if (!githubParam) return;
    const reason = searchParams.get('reason');
    const installationId = searchParams.get('installation_id') ?? undefined;
    const setupAction = searchParams.get('setup_action') ?? undefined;

    const next = new URLSearchParams(searchParams);
    next.delete('github');
    next.delete('reason');
    next.delete('installation_id');
    next.delete('setup_action');
    setSearchParams(next, { replace: true });

    if (githubParam === 'connected') {
      pushToast({
        title: 'GitHub App connected',
        description: 'Installation verified and repository access is ready.',
        variant: 'success',
      });
      void connection.reload();
      return;
    }

    if (githubParam === 'pending_approval') {
      pushToast({
        title: 'Approval requested on GitHub',
        description: 'An organization administrator must approve the installation before connecting.',
        variant: 'info',
      });
      return;
    }

    if (githubParam === 'suspended') {
      pushToast({
        title: 'GitHub App installation suspended',
        description: 'Unsuspend the installation on GitHub to restore repository access.',
        variant: 'warning',
      });
      void connection.reload();
      return;
    }

    if (githubParam === 'verify_installation' && installationId) {
      void (async () => {
        if (setupAction === 'update') {
          const syncRes = await githubService.syncConnection();
          if (syncRes.ok && syncRes.data?.connected) {
            pushToast({
              title: 'GitHub repositories updated',
              description: 'Repository selection and permissions refreshed.',
              variant: 'success',
            });
            await connection.reload();
            return;
          }
        }

        const authRes = await githubService.getOAuthAuthorizeUrl({ installationId });
        if (authRes.ok && authRes.data?.authorizeUrl) {
          window.location.assign(authRes.data.authorizeUrl);
        } else {
          pushToast({
            title: 'GitHub verification incomplete',
            description: authRes.error?.message ?? 'Click Connect GitHub App to finish linking your installation.',
            variant: 'warning',
          });
        }
      })();
      return;
    }

    pushToast({
      title: 'GitHub App installation incomplete',
      description: reason ? `Callback status: ${reason}` : 'Authorization did not complete.',
      variant: 'warning',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadRepoBranches = async (repo: GitHubRepositoryItem) => {
    const owner = repo.owner ?? repo.fullName.split('/')[0];
    const repoName = repo.name ?? repo.fullName.split('/')[1];
    if (!owner || !repoName) return;
    setSelectedRepo(repo);
    setBranchesLoading(true);
    setBranchesError(null);
    const res = await githubService.listBranches(owner, repoName, 1, 30);
    setBranchesLoading(false);
    if (!res.ok || !res.data) {
      setBranches([]);
      setBranchesError(res.error?.message ?? 'Unable to load repository branches.');
      return;
    }
    setBranches(res.data.branches);
  };

  const handleAuthorize = async () => {
    setAuthorizing(true);
    try {
      const res = await githubService.getOAuthAuthorizeUrl({
        intent: isConnected ? 'manage' : 'connect',
      });
      if (!res.ok || !res.data?.authorizeUrl) {
        pushToast({
          title: 'GitHub App not configured',
          description:
            res.error?.message ??
            'Configure server GitHub App credentials (GITHUB_APP_ID, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_PRIVATE_KEY) first.',
          variant: 'warning',
        });
        return;
      }
      window.location.assign(res.data.authorizeUrl);
    } finally {
      setAuthorizing(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      const res = await githubService.disconnect();
      if (!res.ok) {
        pushToast({
          title: 'Disconnect failed',
          description: res.error?.message,
          variant: 'error',
        });
        return;
      }
      setSelectedRepo(null);
      setBranches([]);
      pushToast({
        title: 'GitHub App disconnected',
        description: 'Stored installation session tokens were cleared.',
        variant: 'info',
      });
      await connection.reload();
    } finally {
      setDisconnecting(false);
    }
  };

  const conn = connection.data;
  const isConnected = Boolean(conn?.connected);
  const connStatus = conn?.status ?? 'not_configured';

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="GitHub Connections"
        description="Install and manage the AccessAble GitHub App with fine-grained repository selection and verification-gated Pull Request workflows."
        badge={
          <Badge
            tone={
              isConnected
                ? 'emerald'
                : connStatus === 'revoked' || connStatus === 'suspended'
                  ? 'rose'
                  : 'amber'
            }
          >
            {isConnected
              ? `Connected: ${conn?.accountLogin}`
              : connStatus === 'revoked'
                ? 'Installation Revoked'
                : connStatus === 'suspended'
                  ? 'Installation Suspended'
                  : conn?.configured === false
                    ? 'App Not Configured'
                    : 'Not Connected'}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {isConnected && (
              <Button
                variant="outline"
                size="sm"
                loading={disconnecting}
                onClick={() => void handleDisconnect()}
              >
                <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
                Disconnect
              </Button>
            )}
            <Button size="sm" loading={authorizing} onClick={() => void handleAuthorize()}>
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
              {isConnected ? 'Manage Repositories' : 'Connect GitHub App'}
            </Button>
          </div>
        }
      />

      {(connection.status === 'not_configured' || connection.status === 'error') && (
        <BackendNotice
          title="GitHub integration service unreachable"
          description="Connecting repositories requires the Express API and server-side GitHub App credentials."
          integrationTarget="Express (/api/v1/integrations/github) + GitHub App JWT/OAuth"
          error={connection.error}
          onRetry={() => void connection.reload()}
        />
      )}

      {(connStatus === 'revoked' || connStatus === 'suspended') && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-100"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">
              GitHub App installation was {connStatus}.
            </p>
            <p className="text-rose-200/90">
              Cached tokens have been purged. Re-authorize via &ldquo;Connect GitHub App&rdquo; to restore repository scanning and Pull Request creation.
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>GitHub App Installation Status</CardTitle>
            <CardDescription>
              Private keys and minted installation tokens remain encrypted on the server.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
              <span className="text-slate-400">Installation Status</span>
              <Badge tone={isConnected ? 'emerald' : 'amber'}>
                {isConnected ? 'Active' : connStatus}
              </Badge>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
              <span className="text-slate-400">GitHub Account / Org</span>
              <span className="font-mono text-slate-200">
                {conn?.accountLogin ? `${conn.accountLogin} (${conn.accountType ?? 'User'})` : 'None'}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
              <span className="text-slate-400">Repository Scope</span>
              <span className="font-mono text-slate-200">
                {conn?.repositorySelection ?? 'Not connected'}
              </span>
            </div>
            {conn?.permissions && Object.keys(conn.permissions).length > 0 && (
              <div className="rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
                <p className="mb-2 text-slate-400">Granted App Permissions</p>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(conn.permissions).map(([perm, level]) => (
                    <Badge key={perm} tone="indigo">
                      {perm}: {level}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            {(conn?.callbackUrl || conn?.setupUrl) && (
              <div className="space-y-2 rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
                {conn?.callbackUrl && (
                  <div>
                    <p className="text-slate-400">OAuth Callback URL</p>
                    <p className="mt-1 break-all font-mono text-[11px] text-slate-300">
                      {conn.callbackUrl}
                    </p>
                  </div>
                )}
                {conn?.setupUrl && (
                  <div>
                    <p className="text-slate-400">Installation Setup URL (optional)</p>
                    <p className="mt-1 break-all font-mono text-[11px] text-slate-300">
                      {conn.setupUrl}
                    </p>
                  </div>
                )}
              </div>
            )}
            <div className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-[#060913]/80 p-3 text-slate-300">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" aria-hidden="true" />
              <p className="leading-relaxed">
                Repairs never push directly to protected or base branches. Pull requests require explicit developer approval and a passing verification run.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-7">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle>
                Accessible Repositories
                {conn?.totalCount !== undefined ? ` (${conn.totalCount})` : ''}
              </CardTitle>
              <CardDescription>
                Repositories granted to your GitHub App installation, branches, and PR workflows.
              </CardDescription>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void connection.reload()}
              aria-label="Refresh GitHub repository list"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {connection.status === 'loading' ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : conn?.repositories.length ? (
              <>
                <ul className="divide-y divide-slate-800 text-xs">
                  {conn.repositories.map((repo) => {
                    const isPicked = selectedRepo?.id === repo.id;
                    return (
                      <li key={repo.id} className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-mono font-semibold text-slate-100">
                              {repo.fullName}
                            </span>
                            <Badge tone={repo.private ? 'amber' : 'neutral'}>
                              {repo.private ? 'Private' : 'Public'}
                            </Badge>
                            <Badge tone="neutral">default: {repo.defaultBranch}</Badge>
                          </div>
                          {repo.openPullRequestUrl && (
                            <a
                              href={repo.openPullRequestUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:underline"
                            >
                              Open PR ({repo.prStatus ?? 'open'}) <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            </a>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant={isPicked ? 'primary' : 'outline'}
                            size="sm"
                            onClick={() => void loadRepoBranches(repo)}
                          >
                            <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                            Branches
                          </Button>
                          <Button variant="secondary" size="sm" asChild>
                            <Link
                              to={`/app/assessments/new?source=github&repo=${encodeURIComponent(
                                repo.fullName,
                              )}&branch=${encodeURIComponent(repo.defaultBranch)}`}
                            >
                              <Play className="h-3.5 w-3.5" aria-hidden="true" />
                              Assess
                            </Link>
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {(page > 1 || conn.hasMore) && (
                  <div className="flex items-center justify-between border-t border-slate-800 pt-3 text-xs text-slate-400">
                    <span>Page {page}</span>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        Prev
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!conn.hasMore}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        Next
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )}

                {selectedRepo && (
                  <div className="rounded-xl border border-slate-800 bg-[#060913]/80 p-3 text-xs">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-semibold text-slate-200">
                        Branches for {selectedRepo.fullName}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {branches.length} loaded
                      </span>
                    </div>
                    {branchesLoading ? (
                      <Skeleton className="h-10 w-full" />
                    ) : branchesError ? (
                      <p className="text-rose-300">{branchesError}</p>
                    ) : branches.length === 0 ? (
                      <p className="text-slate-400">No branches found.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {branches.map((b) => (
                          <Link
                            key={b.name}
                            to={`/app/assessments/new?source=github&repo=${encodeURIComponent(
                              selectedRepo.fullName,
                            )}&branch=${encodeURIComponent(b.name)}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-[#0B1020] px-2 py-1 font-mono text-[11px] text-slate-200 hover:border-indigo-400 hover:text-white"
                          >
                            {b.name}
                            {b.protected && (
                              <span className="text-[10px] text-amber-300">protected</span>
                            )}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <EmptyState
                icon={GitPullRequest}
                title={isConnected ? 'No repositories selected on installation' : 'No GitHub repositories connected'}
                description={
                  isConnected
                    ? 'Your GitHub App installation is active, but zero repositories were granted access. Click "Manage Repositories" above to select repositories.'
                    : 'Click "Connect GitHub App" to install AccessAble on your GitHub account or organization and select repositories.'
                }
              />
            )}
          </CardContent>
        </Card>
      </div>
    </PageTransition>
  );
}

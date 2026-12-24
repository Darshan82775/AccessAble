import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  FileArchive,
  GitBranch,
  Globe,
  Loader2,
  Play,
  RefreshCw,
  SlidersHorizontal,
  UploadCloud,
} from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { PageHeader } from '@/components/layout/PageHeader';
import { BackendNotice } from '@/components/ui/BackendNotice';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Switch } from '@/components/ui/Switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs';
import { isBackendConfigured } from '@/config/env';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useToast } from '@/hooks/useToast';
import { formatBytes } from '@/lib/utils';
import {
  MAX_ARCHIVE_BYTES,
  validateArchiveFile,
  validateAssessmentUrl,
  validateGitHubRepoSlug,
} from '@/lib/validation';
import { assessmentsService } from '@/services/assessmentsService';
import { projectsService } from '@/services/projectsService';
import { githubService } from '@/services/verificationService';
import { useAppState } from '@/state/AppStateContext';
import type {
  AssessmentRecord,
  AssessmentSourceType,
  GitHubBranchSummary,
  GitHubConnectionState,
  GitHubRepositoryItem,
  ProjectSummary,
} from '@/types/accessibility';

export function NewAssessmentPage() {
  useDocumentTitle('New Assessment');
  const [searchParams, setSearchParams] = useSearchParams();
  const { preferences, activeAssessmentId, setWorkspaceContext, backendHealth } = useAppState();
  const { pushToast } = useToast();

  const [selectedExistingProject, setSelectedExistingProject] = useState<ProjectSummary | null>(null);
  const [sourceType, setSourceType] = useState<AssessmentSourceType>('url');
  const [projectName, setProjectName] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [repoSlug, setRepoSlug] = useState('');
  const [branch, setBranch] = useState('main');

  const [wcagLevel, setWcagLevel] = useState<'2.1-AA' | '2.2-AA' | '2.2-AAA'>(
    preferences.defaultWcagTarget,
  );
  const [viewportPreset, setViewportPreset] = useState<'desktop' | 'mobile' | 'both'>('both');
  const [includeKeyboardAudit, setIncludeKeyboardAudit] = useState(true);
  const [includeScreenReaderSnapshot, setIncludeScreenReaderSnapshot] = useState(true);
  const [crawlMaxPages, setCrawlMaxPages] = useState(1);
  const [crawlDepth, setCrawlDepth] = useState(2);
  const [respectRobotsTxt, setRespectRobotsTxt] = useState(true);
  const [enableAuthScan, setEnableAuthScan] = useState(false);
  const [authLoginUrl, setAuthLoginUrl] = useState('');
  const [authUsername, setAuthUsername] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authSuccessIndicator, setAuthSuccessIndicator] = useState('');

  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [trackedAssessment, setTrackedAssessment] = useState<
    (AssessmentRecord & { errorMessage?: string }) | null
  >(null);

  const [githubState, setGithubState] = useState<GitHubConnectionState | null>(null);
  const [githubRepos, setGithubRepos] = useState<GitHubRepositoryItem[]>([]);
  const [githubRepoPage, setGithubRepoPage] = useState(1);
  const [githubHasMore, setGithubHasMore] = useState(false);
  const [githubLoading, setGithubLoading] = useState(false);
  const [githubBranches, setGithubBranches] = useState<GitHubBranchSummary[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchesError, setBranchesError] = useState<string | null>(null);

  const backendReady = isBackendConfigured();
  const projectIdParam = searchParams.get('projectId');
  const sourceParam = searchParams.get('source');
  const repoParam = searchParams.get('repo');
  const branchParam = searchParams.get('branch');

  const loadGitHubConnection = useCallback(async (pageToLoad = 1, append = false) => {
    setGithubLoading(true);
    const res = await githubService.getConnectionState(pageToLoad, 30);
    setGithubLoading(false);
    if (!res.ok || !res.data) {
      setGithubState(null);
      if (!append) setGithubRepos([]);
      return;
    }
    setGithubState(res.data);
    setGithubRepoPage(pageToLoad);
    setGithubHasMore(Boolean(res.data.hasMore));
    setGithubRepos((prev) =>
      append ? [...prev, ...res.data!.repositories] : res.data!.repositories,
    );
  }, []);

  useEffect(() => {
    void loadGitHubConnection(1, false);
  }, [loadGitHubConnection]);

  useEffect(() => {
    if (sourceParam === 'github') {
      setSourceType('github');
      if (repoParam) {
        setRepoSlug(repoParam);
        if (!projectName) {
          setProjectName(repoParam.split('/')[1] ?? repoParam);
        }
      }
      if (branchParam) {
        setBranch(branchParam);
      }
    }
    // Only apply URL prefill when query parameters change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceParam, repoParam, branchParam]);

  useEffect(() => {
    if (!githubState?.connected || !repoSlug.includes('/')) {
      setGithubBranches([]);
      setBranchesError(null);
      return;
    }
    const [owner, repo] = repoSlug.split('/');
    if (!owner || !repo) return;

    let cancelled = false;
    setBranchesLoading(true);
    setBranchesError(null);
    void githubService.listBranches(owner, repo, 1, 40).then((res) => {
      if (cancelled) return;
      setBranchesLoading(false);
      if (!res.ok || !res.data) {
        setGithubBranches([]);
        setBranchesError(res.error?.message ?? 'Could not fetch branches.');
        return;
      }
      setGithubBranches(res.data.branches);
      if (
        res.data.branches.length > 0 &&
        !res.data.branches.some((b) => b.name === branch)
      ) {
        const matchedRepo = githubRepos.find((r) => r.fullName === repoSlug);
        const preferred = matchedRepo?.defaultBranch ?? res.data.branches[0].name;
        setBranch(preferred);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [githubState?.connected, repoSlug, githubRepos, branch]);

  // Prefill from ?projectId= when launching a repeat assessment from My Projects.
  useEffect(() => {
    if (!projectIdParam) {
      setSelectedExistingProject(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const res = await projectsService.getById(projectIdParam);
      if (cancelled || !res.ok || !res.data) return;
      const proj = res.data;
      setSelectedExistingProject(proj);
      setProjectName(proj.name);
      setSourceType(proj.sourceType);
      if (proj.targetUrl) setTargetUrl(proj.targetUrl);
      if (proj.repositorySlug) setRepoSlug(proj.repositorySlug);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectIdParam]);

  // Restore active assessment status when returning to this page.
  useEffect(() => {
    if (!activeAssessmentId) return;
    if (trackedAssessment?.id === activeAssessmentId) return;
    let cancelled = false;
    void (async () => {
      const res = await assessmentsService.getById(activeAssessmentId);
      if (cancelled || !res.ok || !res.data) return;
      setTrackedAssessment((prev) => prev ?? res.data ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeAssessmentId, trackedAssessment?.id]);

  const trackedId = trackedAssessment?.id;
  const trackedStatus = trackedAssessment?.status;

  useEffect(() => {
    if (!trackedId) return;
    if (trackedStatus !== 'queued' && trackedStatus !== 'running') {
      return;
    }

    let cancelled = false;
    let consecutiveFailures = 0;

    const interval = window.setInterval(async () => {
      const res = await assessmentsService.getById(trackedId);
      if (cancelled) return;
      if (res.ok && res.data) {
        consecutiveFailures = 0;
        setTrackedAssessment(res.data);
        return;
      }

      consecutiveFailures += 1;
      if (
        res.error?.code === 'BACKEND_NOT_CONFIGURED' ||
        res.error?.code === 'UNAUTHORIZED' ||
        res.error?.code === 'NOT_FOUND' ||
        consecutiveFailures >= 3
      ) {
        window.clearInterval(interval);
      }
    }, 2000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [trackedId, trackedStatus]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setArchiveFile(file);
    if (file) {
      const check = validateArchiveFile(file);
      setFormError(check.valid ? null : check.error ?? null);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!projectName.trim()) {
      setFormError('Provide a project name to organize this assessment.');
      return;
    }

    if (sourceType === 'url') {
      const urlCheck = validateAssessmentUrl(targetUrl);
      if (!urlCheck.valid) {
        setFormError(urlCheck.error ?? 'Invalid URL.');
        return;
      }
    } else if (sourceType === 'archive') {
      const fileCheck = validateArchiveFile(archiveFile);
      if (!fileCheck.valid) {
        setFormError(fileCheck.error ?? 'Invalid archive file.');
        return;
      }
    } else if (sourceType === 'github') {
      const slugCheck = validateGitHubRepoSlug(repoSlug);
      if (!slugCheck.valid) {
        setFormError(slugCheck.error ?? 'Invalid GitHub repository slug.');
        return;
      }
      if (!branch.trim()) {
        setFormError('Specify the branch to audit.');
        return;
      }
    }

    if (sourceType === 'url' && enableAuthScan) {
      if (!authUsername.trim() || !authPassword) {
        setFormError('Enter both test-account username and password to scan behind login, or disable authenticated scanning.');
        return;
      }
      if (authLoginUrl.trim()) {
        const loginUrlCheck = validateAssessmentUrl(authLoginUrl);
        if (!loginUrlCheck.valid) {
          setFormError(loginUrlCheck.error ?? 'Invalid Login URL.');
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      const matchedProjectId =
        selectedExistingProject &&
        ((sourceType === 'url' &&
          selectedExistingProject.targetUrl &&
          targetUrl.trim().toLowerCase() === selectedExistingProject.targetUrl.trim().toLowerCase()) ||
          (sourceType === 'archive' && selectedExistingProject.sourceType === 'archive') ||
          (sourceType === 'github' &&
            selectedExistingProject.repositorySlug?.toLowerCase() === repoSlug.trim().toLowerCase()))
          ? selectedExistingProject.id
          : undefined;

      const response =
        sourceType === 'archive' && archiveFile
          ? await assessmentsService.createFromArchive(archiveFile, {
              projectId: matchedProjectId,
              projectName: projectName.trim(),
              wcagLevel,
              sourceType: 'archive',
              includeKeyboardAudit,
              includeScreenReaderSnapshot,
            })
          : sourceType === 'github'
            ? await assessmentsService.create({
                projectId: matchedProjectId,
                sourceType: 'github',
                projectName: projectName.trim(),
                repositorySlug: repoSlug.trim(),
                branch: branch.trim(),
                wcagLevel,
                includeKeyboardAudit,
                includeScreenReaderSnapshot,
              })
            : await assessmentsService.create({
                projectId: matchedProjectId,
                sourceType: 'url',
                projectName: projectName.trim(),
                targetUrl: targetUrl.trim(),
                wcagLevel,
                includeKeyboardAudit,
                includeScreenReaderSnapshot,
                viewportPreset,
                crawlConfig:
                  crawlMaxPages > 1
                    ? {
                        maxPages: crawlMaxPages,
                        crawlDepth,
                        respectRobotsTxt,
                      }
                    : undefined,
                authConfig: enableAuthScan
                  ? {
                      loginUrl: authLoginUrl.trim() || undefined,
                      username: authUsername.trim(),
                      password: authPassword,
                      successIndicator: authSuccessIndicator.trim() || undefined,
                    }
                  : undefined,
              });

      if (!response.ok) {
        setFormError(response.error?.message ?? 'Assessment submission could not complete.');
        pushToast({
          title: 'Assessment not started',
          description:
            response.error?.message ??
            'Backend assessment service is not connected yet.',
          variant: 'warning',
        });
        return;
      }

      if (response.data) {
        setTrackedAssessment(response.data);
        setWorkspaceContext(response.data.projectId, response.data.id);
      }

      pushToast({
        title: response.data?.projectReused ? 'Assessment added to project' : 'Assessment queued',
        description: response.data?.projectReused
          ? `Reused existing project "${response.data.projectName}" and queued run ${response.data.id}.`
          : `Assessment ${response.data?.id ?? ''} submitted to Playwright worker.`,
        variant: 'success',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="New Assessment"
        description="Configure a deterministic WCAG assessment from a live website URL, uploaded source-code archive, or connected GitHub repository."
        badge={
          <Badge
            tone={
              !backendReady
                ? 'amber'
                : backendHealth.playwrightWorker === 'connected'
                  ? 'emerald'
                  : backendHealth.playwrightWorker === 'unreachable'
                    ? 'rose'
                    : 'amber'
            }
          >
            {!backendReady
              ? 'Backend Required'
              : backendHealth.playwrightWorker === 'connected'
                ? 'Worker Ready'
                : backendHealth.playwrightWorker === 'unreachable'
                  ? 'Worker Unreachable'
                  : 'Worker Not Configured'}
          </Badge>
        }
      />

      {!backendReady && (
        <BackendNotice
          title="Assessment runner not connected"
          description="Input validation and configuration options below are active, but submitting an assessment requires the Node.js + Express API, Playwright + axe-core worker, and Supabase Storage."
          integrationTarget="Express (/api/v1/assessments) + Playwright/axe-core + Supabase Storage"
        />
      )}

      {selectedExistingProject && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-100">
          <span>
            Adding a new assessment to existing project{' '}
            <strong className="text-white">{selectedExistingProject.name}</strong>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setSelectedExistingProject(null);
              setSearchParams({});
            }}
          >
            Start separate project
          </Button>
        </div>
      )}

      {trackedAssessment && (
        <Card className="border-indigo-500/35 bg-[#0B1020]">
          <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              {trackedAssessment.status === 'completed' ? (
                <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-400" aria-hidden="true" />
              ) : trackedAssessment.status === 'failed' ? (
                <AlertCircle className="mt-0.5 h-5 w-5 text-rose-400" aria-hidden="true" />
              ) : (
                <Loader2 className="mt-0.5 h-5 w-5 animate-spin text-indigo-400" aria-hidden="true" />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-white">
                    {trackedAssessment.projectName}
                  </p>
                  <Badge
                    tone={
                      trackedAssessment.status === 'completed'
                        ? 'emerald'
                        : trackedAssessment.status === 'failed'
                          ? 'rose'
                          : 'indigo'
                    }
                  >
                    {trackedAssessment.status}
                  </Badge>
                </div>
                <p className="mt-1 font-mono text-xs text-slate-400">
                  {trackedAssessment.targetLabel}
                </p>
                {trackedAssessment.errorMessage && (
                  <p className="mt-1.5 text-xs text-rose-300">
                    {trackedAssessment.errorMessage}
                  </p>
                )}
              </div>
            </div>

            {trackedAssessment.status === 'completed' && (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" asChild>
                  <Link
                    to={`/app/issues?projectId=${encodeURIComponent(trackedAssessment.projectId)}&assessmentId=${encodeURIComponent(trackedAssessment.id)}`}
                    onClick={() => setWorkspaceContext(trackedAssessment.projectId, trackedAssessment.id)}
                  >
                    Inspect Issues
                  </Link>
                </Button>
                <Button variant="secondary" size="sm" asChild>
                  <Link
                    to={`/app/screen-reader-lab?projectId=${encodeURIComponent(trackedAssessment.projectId)}&assessmentId=${encodeURIComponent(trackedAssessment.id)}`}
                    onClick={() => setWorkspaceContext(trackedAssessment.projectId, trackedAssessment.id)}
                  >
                    Screen Reader Lab
                  </Link>
                </Button>
                <Button size="sm" asChild>
                  <Link
                    to={`/app/ai-insights?projectId=${encodeURIComponent(trackedAssessment.projectId)}&assessmentId=${encodeURIComponent(trackedAssessment.id)}`}
                    onClick={() => setWorkspaceContext(trackedAssessment.projectId, trackedAssessment.id)}
                  >
                    AI Insights
                  </Link>
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <Link
                    to={`/app/reports?projectId=${encodeURIComponent(trackedAssessment.projectId)}&assessmentId=${encodeURIComponent(trackedAssessment.id)}`}
                    onClick={() => setWorkspaceContext(trackedAssessment.projectId, trackedAssessment.id)}
                  >
                    Reports &amp; History
                  </Link>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <form onSubmit={handleSubmit} noValidate className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-8">
          <Card>
            <CardHeader>
              <CardTitle>1. Select Assessment Source</CardTitle>
              <CardDescription>
                Choose how AccessAble should access your application for inspection.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div>
                <label htmlFor="project-name-input" className="block text-xs font-medium text-slate-200">
                  Project Name <span className="text-rose-400">*</span>
                </label>
                <Input
                  id="project-name-input"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="e.g. Customer Checkout Portal"
                  className="mt-1.5"
                />
              </div>

              <Tabs
                value={sourceType}
                onValueChange={(value) => {
                  setSourceType(value as AssessmentSourceType);
                  setFormError(null);
                }}
              >
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="url">
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    Website URL
                  </TabsTrigger>
                  <TabsTrigger value="archive">
                    <FileArchive className="h-3.5 w-3.5" aria-hidden="true" />
                    Upload Source
                  </TabsTrigger>
                  <TabsTrigger value="github">
                    <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                    GitHub Repo
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="url" className="space-y-3">
                  <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-100">
                    <strong>Assessment-Only Mode:</strong> Auditing a public URL captures DOM,
                    interaction, and screen-reader evidence without source-code modification. To
                    generate and verify code repairs, upload source code or connect an authorised
                    repository.
                  </div>
                  <div>
                    <label htmlFor="target-url-input" className="block text-xs font-medium text-slate-200">
                      Target Website URL <span className="text-rose-400">*</span>
                    </label>
                    <Input
                      id="target-url-input"
                      type="url"
                      value={targetUrl}
                      onChange={(e) => setTargetUrl(e.target.value)}
                      placeholder="https://staging.your-app.example"
                      className="mt-1.5"
                    />
                    <p className="mt-1.5 text-[11px] text-slate-400">
                      Must use <code className="font-mono text-slate-300">https://</code> or{' '}
                      <code className="font-mono text-slate-300">http://</code> and be reachable by
                      the Playwright audit worker.
                    </p>
                  </div>

                  {/* Section 2A: Multi-Page Crawl Settings */}
                  <div className="space-y-3 rounded-lg border border-slate-800 bg-[#060913]/70 p-3.5 text-xs">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium text-slate-200">Multi-Page Website Crawl</p>
                        <p className="text-[11px] text-slate-400">
                          Discovers routes via sitemap.xml and internal links while respecting robots.txt.
                        </p>
                      </div>
                      <Badge tone="neutral">{crawlMaxPages} page{crawlMaxPages > 1 ? 's' : ''}</Badge>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label htmlFor="crawl-max-pages" className="mb-1 block text-[11px] text-slate-300">
                          Max Pages (1–8)
                        </label>
                        <Select
                          value={String(crawlMaxPages)}
                          onValueChange={(v) => setCrawlMaxPages(Number(v))}
                        >
                          <SelectTrigger id="crawl-max-pages">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="1">1 page (Entry URL only)</SelectItem>
                            <SelectItem value="3">Up to 3 pages</SelectItem>
                            <SelectItem value="5">Up to 5 pages</SelectItem>
                            <SelectItem value="8">Up to 8 pages</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <label htmlFor="crawl-depth" className="mb-1 block text-[11px] text-slate-300">
                          Max Link Depth
                        </label>
                        <Select
                          value={String(crawlDepth)}
                          onValueChange={(v) => setCrawlDepth(Number(v))}
                          disabled={crawlMaxPages === 1}
                        >
                          <SelectTrigger id="crawl-depth">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="1">Depth 1</SelectItem>
                            <SelectItem value="2">Depth 2</SelectItem>
                            <SelectItem value="3">Depth 3</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-4">
                        <span className="text-[11px] text-slate-300">Respect robots.txt</span>
                        <Switch
                          checked={respectRobotsTxt}
                          onCheckedChange={setRespectRobotsTxt}
                          disabled={crawlMaxPages === 1}
                          aria-label="Respect robots.txt during multi-page crawl"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Section 2C: Scan Behind Login (Ephemeral Test Credentials) */}
                  <div className="space-y-3 rounded-lg border border-slate-800 bg-[#060913]/70 p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="font-medium text-slate-200">Scan Behind Login (Test Account)</p>
                        <p className="text-[11px] text-slate-400">
                          Authenticates an isolated browser session once. Credentials are held in memory only and never logged or stored.
                        </p>
                      </div>
                      <Switch
                        checked={enableAuthScan}
                        onCheckedChange={setEnableAuthScan}
                        aria-label="Enable authenticated login workflow"
                      />
                    </div>
                    {enableAuthScan && (
                      <div className="grid gap-3 pt-1 sm:grid-cols-2">
                        <div>
                          <label htmlFor="auth-login-url" className="mb-1 block text-[11px] text-slate-300">
                            Login Page URL (optional if same as Target URL)
                          </label>
                          <Input
                            id="auth-login-url"
                            type="url"
                            value={authLoginUrl}
                            onChange={(e) => setAuthLoginUrl(e.target.value)}
                            placeholder="https://portal.example/login"
                          />
                        </div>
                        <div>
                          <label htmlFor="auth-success-selector" className="mb-1 block text-[11px] text-slate-300">
                            Post-Login Verification Selector (optional)
                          </label>
                          <Input
                            id="auth-success-selector"
                            value={authSuccessIndicator}
                            onChange={(e) => setAuthSuccessIndicator(e.target.value)}
                            placeholder="e.g. nav[aria-label='Dashboard'], #logout-btn"
                          />
                        </div>
                        <div>
                          <label htmlFor="auth-username" className="mb-1 block text-[11px] text-slate-300">
                            Test Account Username / Email <span className="text-rose-400">*</span>
                          </label>
                          <Input
                            id="auth-username"
                            value={authUsername}
                            onChange={(e) => setAuthUsername(e.target.value)}
                            autoComplete="off"
                            placeholder="student.demo@example.edu"
                          />
                        </div>
                        <div>
                          <label htmlFor="auth-password" className="mb-1 block text-[11px] text-slate-300">
                            Test Account Password <span className="text-rose-400">*</span>
                          </label>
                          <Input
                            id="auth-password"
                            type="password"
                            value={authPassword}
                            onChange={(e) => setAuthPassword(e.target.value)}
                            autoComplete="new-password"
                            placeholder="Temporary test password"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="archive" className="space-y-3">
                  <div>
                    <label
                      htmlFor="archive-upload-input"
                      className="block text-xs font-medium text-slate-200"
                    >
                      Source Code Archive <span className="text-rose-400">*</span>
                    </label>
                    <div className="mt-1.5 rounded-xl border border-dashed border-slate-700 bg-[#060913]/80 p-6 text-center">
                      <UploadCloud
                        className="mx-auto h-7 w-7 text-indigo-300"
                        aria-hidden="true"
                      />
                      <p className="mt-2 text-xs font-medium text-slate-200">
                        Select a <code className="font-mono text-indigo-300">.zip</code>,{' '}
                        <code className="font-mono text-indigo-300">.tar.gz</code>, or{' '}
                        <code className="font-mono text-indigo-300">.tgz</code> project archive
                      </p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        Maximum archive size: {formatBytes(MAX_ARCHIVE_BYTES)}. Exclude{' '}
                        <code className="font-mono">node_modules</code> and build caches before
                        uploading.
                      </p>
                      <div className="mt-4">
                        <input
                          id="archive-upload-input"
                          type="file"
                          accept=".zip,.tar.gz,.tgz"
                          onChange={handleFileChange}
                          className="mx-auto block text-xs text-slate-300 file:mr-3 file:cursor-pointer file:rounded-lg file:border file:border-slate-700 file:bg-[#11182D] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-100 hover:file:bg-[#17203A]"
                        />
                      </div>
                      {archiveFile && (
                        <p className="mt-3 text-xs text-indigo-300">
                          Selected: <span className="font-mono">{archiveFile.name}</span> (
                          {formatBytes(archiveFile.size)})
                        </p>
                      )}
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="github" className="space-y-4">
                  {githubLoading && !githubState ? (
                    <Skeleton className="h-24 w-full" />
                  ) : !githubState?.configured ? (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">
                      GitHub App server credentials (<code>GITHUB_APP_ID</code>,{' '}
                      <code>GITHUB_CLIENT_ID</code>, <code>GITHUB_CLIENT_SECRET</code>,{' '}
                      <code>GITHUB_PRIVATE_KEY</code>) are not configured on the Express backend yet.
                      <div className="mt-2">
                        <Link to="/app/github" className="font-medium text-indigo-300 hover:underline">
                          View setup status on GitHub Connections →
                        </Link>
                      </div>
                    </div>
                  ) : !githubState.connected ? (
                    <div className="flex flex-col justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100 sm:flex-row sm:items-center">
                      <div>
                        <p className="font-semibold">
                          GitHub App status: {githubState.status ?? 'disconnected'}
                        </p>
                        <p className="mt-0.5 text-amber-200/90">
                          Connect the AccessAble GitHub App to browse accessible repositories and branches securely.
                        </p>
                      </div>
                      <Button size="sm" variant="secondary" asChild className="shrink-0">
                        <Link to="/app/github">Connect GitHub App</Link>
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
                        <span>
                          Connected as{' '}
                          <strong className="font-mono text-white">
                            {githubState.accountLogin}
                          </strong>{' '}
                          ({githubRepos.length} accessible repositories)
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => void loadGitHubConnection(1, false)}
                          >
                            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                            Refresh
                          </Button>
                          <Link to="/app/github" className="text-indigo-300 hover:underline">
                            Manage
                          </Link>
                        </div>
                      </div>

                      {githubRepos.length === 0 ? (
                        <div className="rounded-lg border border-slate-800 bg-[#060913]/80 p-3 text-xs text-slate-300">
                          No repositories are currently granted to your GitHub App installation.{' '}
                          <Link to="/app/github" className="text-indigo-300 hover:underline">
                            Update installation repository permissions →
                          </Link>
                        </div>
                      ) : (
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div>
                            <label
                              htmlFor="github-repo-select"
                              className="mb-1.5 block text-xs font-medium text-slate-200"
                            >
                              Select Repository <span className="text-rose-400">*</span>
                            </label>
                            <Select
                              value={repoSlug || 'none'}
                              onValueChange={(value) => {
                                if (value === 'none') return;
                                setRepoSlug(value);
                                const matched = githubRepos.find((r) => r.fullName === value);
                                if (matched) {
                                  setBranch(matched.defaultBranch);
                                  if (!projectName.trim()) {
                                    setProjectName(matched.name ?? matched.fullName.split('/')[1] ?? matched.fullName);
                                  }
                                }
                              }}
                            >
                              <SelectTrigger id="github-repo-select">
                                <SelectValue placeholder="Choose a connected repository" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">Select repository...</SelectItem>
                                {githubRepos.map((repo) => (
                                  <SelectItem key={repo.id} value={repo.fullName}>
                                    {repo.fullName} ({repo.private ? 'private' : 'public'})
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {githubHasMore && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="mt-1.5"
                                onClick={() => void loadGitHubConnection(githubRepoPage + 1, true)}
                              >
                                Load more repositories
                              </Button>
                            )}
                          </div>

                          <div>
                            <label
                              htmlFor="github-branch-select"
                              className="mb-1.5 block text-xs font-medium text-slate-200"
                            >
                              Target Branch <span className="text-rose-400">*</span>
                            </label>
                            {branchesLoading ? (
                              <Skeleton className="h-9 w-full" />
                            ) : githubBranches.length > 0 ? (
                              <Select value={branch} onValueChange={setBranch}>
                                <SelectTrigger id="github-branch-select">
                                  <SelectValue placeholder="Choose branch" />
                                </SelectTrigger>
                                <SelectContent>
                                  {githubBranches.map((b) => (
                                    <SelectItem key={b.name} value={b.name}>
                                      {b.name}
                                      {b.protected ? ' (protected)' : ''}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            ) : (
                              <Input
                                id="github-branch-select"
                                value={branch}
                                onChange={(e) => setBranch(e.target.value)}
                                placeholder="main"
                              />
                            )}
                            {branchesError && (
                              <p className="mt-1 text-[11px] text-rose-300">{branchesError}</p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </TabsContent>
              </Tabs>

              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
                  <span>{formError}</span>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Assessment Configuration */}
        <div className="space-y-6 lg:col-span-4">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                <CardTitle>2. Audit Configuration</CardTitle>
              </div>
              <CardDescription>
                Control conformance rules and inspection depth.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label htmlFor="wcag-target-select" className="mb-1.5 block text-xs font-medium text-slate-200">
                  WCAG Target Level
                </label>
                <Select
                  value={wcagLevel}
                  onValueChange={(v) => setWcagLevel(v as typeof wcagLevel)}
                >
                  <SelectTrigger id="wcag-target-select">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="2.1-AA">WCAG 2.1 Level AA</SelectItem>
                    <SelectItem value="2.2-AA">WCAG 2.2 Level AA (Recommended)</SelectItem>
                    <SelectItem value="2.2-AAA">WCAG 2.2 Level AAA</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {sourceType === 'url' && (
                <div>
                  <label htmlFor="viewport-preset-select" className="mb-1.5 block text-xs font-medium text-slate-200">
                    Viewport Coverage
                  </label>
                  <Select
                    value={viewportPreset}
                    onValueChange={(v) => setViewportPreset(v as typeof viewportPreset)}
                  >
                    <SelectTrigger id="viewport-preset-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="both">Desktop (1440px) + Mobile (390px)</SelectItem>
                      <SelectItem value="desktop">Desktop Only (1440px)</SelectItem>
                      <SelectItem value="mobile">Mobile Only (390px)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#060913]/70 p-3">
                <div>
                  <p className="text-xs font-medium text-slate-200">Keyboard Traversal Audit</p>
                  <p className="text-[11px] text-slate-400">Detect focus traps and tab-order gaps</p>
                </div>
                <Switch
                  checked={includeKeyboardAudit}
                  onCheckedChange={setIncludeKeyboardAudit}
                  aria-label="Enable Keyboard Traversal Audit"
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#060913]/70 p-3">
                <div>
                  <p className="text-xs font-medium text-slate-200">Screen Reader Snapshot</p>
                  <p className="text-[11px] text-slate-400">Capture computed accessibility tree</p>
                </div>
                <Switch
                  checked={includeScreenReaderSnapshot}
                  onCheckedChange={setIncludeScreenReaderSnapshot}
                  aria-label="Enable Screen Reader Snapshot"
                />
              </div>

              <Button type="submit" loading={submitting} className="w-full">
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Validate &amp; Run Assessment
              </Button>
            </CardContent>
          </Card>
        </div>
      </form>
    </PageTransition>
  );
}

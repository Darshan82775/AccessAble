import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, FolderKanban, History, PlusCircle, Search } from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { PageHeader } from '@/components/layout/PageHeader';
import {
  AssessmentOverflowMenu,
  DeleteAssessmentDialog,
  DeleteProjectDialog,
  ProjectOverflowMenu,
  RenameProjectDialog,
} from '@/components/projects/ProjectAndAssessmentMenus';
import { BackendNotice } from '@/components/ui/BackendNotice';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { isArrayEmpty, useBackendResource } from '@/hooks/useBackendResource';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useToast } from '@/hooks/useToast';
import { cn, formatRelativeTimestamp } from '@/lib/utils';
import { assessmentsService } from '@/services/assessmentsService';
import { projectsService } from '@/services/projectsService';
import { reportsService } from '@/services/verificationService';
import { useAppState } from '@/state/AppStateContext';
import type { AssessmentRecord, ProjectSummary } from '@/types/accessibility';

export function ProjectsPage() {
  useDocumentTitle('My Projects');
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const {
    activeProjectId,
    activeAssessmentId,
    setWorkspaceContext,
    bumpContextRevision,
  } = useAppState();
  const [search, setSearch] = useState('');
  const projects = useBackendResource<ProjectSummary[]>(projectsService.list, isArrayEmpty);

  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(activeProjectId);
  const [projectDetail, setProjectDetail] = useState<ProjectSummary | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [deleteProjectTarget, setDeleteProjectTarget] = useState<ProjectSummary | null>(null);
  const [renameProjectTarget, setRenameProjectTarget] = useState<ProjectSummary | null>(null);
  const [deleteAssessmentTarget, setDeleteAssessmentTarget] = useState<AssessmentRecord | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const historySectionRef = useRef<HTMLDivElement | null>(null);

  const filtered = (projects.data ?? []).filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      (p.targetUrl ?? p.repositorySlug ?? '').toLowerCase().includes(search.toLowerCase()),
  );

  useEffect(() => {
    if (selectedProjectId) return;
    if (activeProjectId) {
      setSelectedProjectId(activeProjectId);
    } else if (projects.data && projects.data.length > 0) {
      setSelectedProjectId(projects.data[0].id);
    }
  }, [activeProjectId, projects.data, selectedProjectId]);

  const loadProjectDetail = useCallback(async (projectId: string) => {
    setDetailLoading(true);
    const res = await projectsService.getById(projectId);
    setDetailLoading(false);
    if (res.ok && res.data) {
      setProjectDetail(res.data);
    } else {
      setProjectDetail(null);
    }
  }, []);

  useEffect(() => {
    if (!selectedProjectId) {
      setProjectDetail(null);
      return;
    }
    void loadProjectDetail(selectedProjectId);
  }, [selectedProjectId, loadProjectDetail]);

  const handleConfirmDeleteProject = async (project: ProjectSummary) => {
    const res = await projectsService.remove(project.id);
    if (!res.ok) {
      return {
        ok: false,
        error: res.error?.message ?? 'Permanent project deletion failed.',
      };
    }

    const remaining = (projects.data ?? []).filter((p) => p.id !== project.id);
    const nextProject = remaining[0] ?? null;

    if (selectedProjectId === project.id) {
      setSelectedProjectId(nextProject?.id ?? null);
    }
    if (activeProjectId === project.id) {
      setWorkspaceContext(nextProject?.id ?? null, nextProject?.latestAssessmentId ?? null);
    }
    bumpContextRevision();
    await projects.reload();

    pushToast({
      title: 'Project permanently deleted',
      description: `Removed "${project.name}" and ${res.data?.deletedAssessmentsCount ?? 0} associated assessment run(s).`,
      variant: 'success',
    });

    return { ok: true };
  };

  const handleConfirmRenameProject = async (project: ProjectSummary, newName: string) => {
    const res = await projectsService.rename(project.id, newName);
    if (!res.ok) {
      return {
        ok: false,
        error: res.error?.message ?? 'Project rename failed.',
      };
    }

    bumpContextRevision();
    await projects.reload();
    if (selectedProjectId === project.id) {
      await loadProjectDetail(project.id);
    }

    pushToast({
      title: 'Project renamed',
      description: `Updated project display name to "${newName}".`,
      variant: 'success',
    });

    return { ok: true };
  };

  const handleConfirmDeleteAssessment = async (assessment: AssessmentRecord) => {
    const res = await assessmentsService.remove(assessment.id);
    if (!res.ok || !res.data) {
      return {
        ok: false,
        error: res.error?.message ?? 'Permanent assessment deletion failed.',
      };
    }

    if (activeAssessmentId === assessment.id) {
      setWorkspaceContext(res.data.projectId, res.data.remainingLatestAssessmentId);
    }
    bumpContextRevision();
    await Promise.all([projects.reload(), loadProjectDetail(res.data.projectId)]);

    pushToast({
      title: 'Assessment permanently deleted',
      description: 'Removed this assessment run and its findings without affecting parent project history.',
      variant: 'success',
    });

    return { ok: true };
  };

  const historyExportTargetId =
    projectDetail?.assessments?.find((a) => a.id === activeAssessmentId)?.id ??
    projectDetail?.assessments?.[0]?.id ??
    null;

  const handleDownloadHistoryPdf = async () => {
    if (!historyExportTargetId || !projectDetail) return;
    setDownloadingPdf(true);
    try {
      const res = await reportsService.downloadReport(
        historyExportTargetId,
        'pdf',
        projectDetail.id,
      );
      if (!res.ok) {
        pushToast({
          title: 'PDF export failed',
          description: res.error?.message,
          variant: 'error',
        });
        return;
      }
      pushToast({
        title: 'PDF report downloaded',
        description: `Saved ${res.data?.filename ?? 'audit-report.pdf'}`,
        variant: 'success',
      });
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="My Projects"
        description="Manage saved web projects, inspect their latest accessibility assessment status, and review assessment history."
        actions={
          <Button size="sm" asChild>
            <Link to="/app/assessments/new">
              <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
              New Assessment
            </Link>
          </Button>
        }
      />

      {(projects.status === 'not_configured' || projects.status === 'error') && (
        <BackendNotice
          title="Projects repository not connected"
          description="Saved projects and assessment histories are stored in Supabase PostgreSQL. Connect the backend API to load and manage persisted projects."
          integrationTarget="Express (/api/v1/projects) + Supabase PostgreSQL"
          error={projects.error}
          onRetry={() => void projects.reload()}
        />
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter projects by name, URL, or repo..."
            aria-label="Filter projects"
            className="pl-9"
          />
        </div>
        <p className="text-xs text-slate-400">
          {projects.status === 'ready' ? `${filtered.length} saved project(s)` : '0 projects loaded'}
        </p>
      </div>

      {projects.status === 'loading' && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      )}

      {(projects.status === 'empty' ||
        projects.status === 'not_configured' ||
        projects.status === 'error') && (
        <EmptyState
          icon={FolderKanban}
          title="No saved projects yet"
          description="Projects are created automatically when you run an assessment against a website URL, source archive, or GitHub repository."
          actions={
            <Button size="sm" asChild>
              <Link to="/app/assessments/new">Create First Assessment</Link>
            </Button>
          }
        />
      )}

      {projects.status === 'ready' && filtered.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((project) => {
            const isSelected = selectedProjectId === project.id;
            const latestId = project.latestAssessmentId ?? null;
            const latestQuery = `?projectId=${encodeURIComponent(project.id)}${
              latestId ? `&assessmentId=${encodeURIComponent(latestId)}` : ''
            }`;

            return (
              <Card
                key={project.id}
                className={cn(
                  'flex flex-col justify-between transition-colors',
                  isSelected && 'border-indigo-500/60 bg-indigo-500/[0.04]',
                )}
              >
                <CardHeader>
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="min-w-0 flex-1 truncate">{project.name}</CardTitle>
                    <div className="flex shrink-0 items-center gap-1">
                      <Badge tone="indigo">{project.sourceType}</Badge>
                      <ProjectOverflowMenu
                        project={project}
                        onOpenProject={(p) => {
                          setWorkspaceContext(p.id, p.latestAssessmentId ?? null);
                          navigate(
                            `/app/issues?projectId=${encodeURIComponent(p.id)}${
                              p.latestAssessmentId
                                ? `&assessmentId=${encodeURIComponent(p.latestAssessmentId)}`
                                : ''
                            }`,
                          );
                        }}
                        onViewHistory={(p) => {
                          setSelectedProjectId(p.id);
                          setWorkspaceContext(p.id, p.latestAssessmentId ?? null);
                          historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                        }}
                        onRenameProject={(p) => setRenameProjectTarget(p)}
                        onDeleteProject={(p) => setDeleteProjectTarget(p)}
                      />
                    </div>
                  </div>
                  <CardDescription className="truncate font-mono text-[11px]">
                    {project.targetUrl ?? project.repositorySlug ?? 'Uploaded archive'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Latest status</span>
                    <Badge
                      tone={
                        project.latestAssessmentStatus === 'completed'
                          ? 'emerald'
                          : project.latestAssessmentStatus === 'failed'
                            ? 'rose'
                            : 'neutral'
                      }
                    >
                      {project.latestAssessmentStatus ?? 'No runs'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Assessments run</span>
                    <span className="font-mono text-slate-200">
                      {project.assessmentCount ?? 0}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Latest issues</span>
                    <span className="font-mono text-slate-200">
                      {project.latestIssueCount !== undefined ? project.latestIssueCount : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Last assessed</span>
                    <span className="text-slate-200">
                      {formatRelativeTimestamp(project.lastAssessedAt)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2 border-t border-slate-800/80 pt-3">
                    <Button variant="secondary" size="sm" className="flex-1" asChild>
                      <Link
                        to={`/app/issues${latestQuery}`}
                        onClick={() => setWorkspaceContext(project.id, latestId)}
                      >
                        Issues
                      </Link>
                    </Button>
                    <Button
                      variant={isSelected ? 'primary' : 'outline'}
                      size="sm"
                      className="flex-1"
                      onClick={() => {
                        setSelectedProjectId(project.id);
                        setWorkspaceContext(project.id, latestId);
                      }}
                    >
                      <History className="h-3.5 w-3.5" aria-hidden="true" />
                      History
                    </Button>
                    <Button variant="ghost" size="sm" asChild>
                      <Link to={`/app/assessments/new?projectId=${encodeURIComponent(project.id)}`}>
                        Re-run
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {selectedProjectId && (
        <div ref={historySectionRef}>
          <Card>
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>
                  Assessment History{projectDetail ? ` — ${projectDetail.name}` : ''}
                </CardTitle>
                <CardDescription>
                  Select any persisted assessment run to inspect findings, AI explanations, screen reader snapshots, repairs, or export professional PDF audit reports.
                </CardDescription>
              </div>
              {projectDetail && (
                <div className="flex flex-wrap gap-2">
                  {historyExportTargetId && (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={downloadingPdf}
                      onClick={() => void handleDownloadHistoryPdf()}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Download PDF Report
                    </Button>
                  )}
                  <Button size="sm" asChild>
                    <Link to={`/app/assessments/new?projectId=${encodeURIComponent(projectDetail.id)}`}>
                      <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Run New Assessment
                    </Link>
                  </Button>
                </div>
              )}
            </CardHeader>
          <CardContent>
            {detailLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : projectDetail?.assessments?.length ? (
              <ul className="divide-y divide-slate-800/80">
                {projectDetail.assessments.map((run) => {
                  const isCurrent = activeAssessmentId === run.id;
                  const query = `?projectId=${encodeURIComponent(projectDetail.id)}&assessmentId=${encodeURIComponent(run.id)}`;

                  return (
                    <li
                      key={run.id}
                      className={cn(
                        'flex flex-col justify-between gap-3 py-3 text-xs lg:flex-row lg:items-center',
                        isCurrent && 'rounded-lg bg-indigo-500/[0.06] px-3',
                      )}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            tone={
                              run.status === 'completed'
                                ? 'emerald'
                                : run.status === 'failed'
                                  ? 'rose'
                                  : 'indigo'
                            }
                          >
                            {run.status}
                          </Badge>
                          <Badge tone="neutral">{run.wcagLevel}</Badge>
                          <span className="font-mono text-[11px] text-slate-300">
                            {run.issueCount ?? 0} issues · {run.insightCount ?? 0} AI insights
                          </span>
                          <span className="text-slate-400">
                            {formatRelativeTimestamp(run.completedAt ?? run.createdAt)}
                          </span>
                          {isCurrent && <Badge tone="electric">Active</Badge>}
                        </div>
                        <p className="font-mono text-[11px] text-slate-400">
                          {run.targetLabel} · ID: {run.id.slice(0, 8)}
                        </p>
                        {run.errorMessage && (
                          <p className="text-[11px] text-rose-300">{run.errorMessage}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          variant={isCurrent ? 'primary' : 'secondary'}
                          size="sm"
                          onClick={() => setWorkspaceContext(projectDetail.id, run.id)}
                        >
                          {isCurrent ? 'Selected' : 'Select Run'}
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link
                            to={`/app/issues${query}`}
                            onClick={() => setWorkspaceContext(projectDetail.id, run.id)}
                          >
                            Issues
                          </Link>
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link
                            to={`/app/ai-insights${query}`}
                            onClick={() => setWorkspaceContext(projectDetail.id, run.id)}
                          >
                            AI Insights
                          </Link>
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link
                            to={`/app/screen-reader-lab${query}`}
                            onClick={() => setWorkspaceContext(projectDetail.id, run.id)}
                          >
                            Screen Reader
                          </Link>
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link
                            to={`/app/repairs${query}`}
                            onClick={() => setWorkspaceContext(projectDetail.id, run.id)}
                          >
                            Repairs
                          </Link>
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link
                            to={`/app/verification${query}`}
                            onClick={() => setWorkspaceContext(projectDetail.id, run.id)}
                          >
                            Verify
                          </Link>
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link
                            to={`/app/reports${query}`}
                            onClick={() => setWorkspaceContext(projectDetail.id, run.id)}
                          >
                            Report
                          </Link>
                        </Button>
                        <AssessmentOverflowMenu
                          assessment={run}
                          onOpenAssessment={(a) => {
                            setWorkspaceContext(projectDetail.id, a.id);
                          }}
                          onViewIssues={(a) => {
                            setWorkspaceContext(projectDetail.id, a.id);
                            navigate(`/app/issues?projectId=${encodeURIComponent(projectDetail.id)}&assessmentId=${encodeURIComponent(a.id)}`);
                          }}
                          onViewInsights={(a) => {
                            setWorkspaceContext(projectDetail.id, a.id);
                            navigate(`/app/ai-insights?projectId=${encodeURIComponent(projectDetail.id)}&assessmentId=${encodeURIComponent(a.id)}`);
                          }}
                          onViewReport={(a) => {
                            setWorkspaceContext(projectDetail.id, a.id);
                            navigate(`/app/reports?projectId=${encodeURIComponent(projectDetail.id)}&assessmentId=${encodeURIComponent(a.id)}`);
                          }}
                          onDeleteAssessment={(a) => setDeleteAssessmentTarget(a)}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-slate-400">
                No assessment runs recorded for this project yet.
              </p>
            )}
          </CardContent>
        </Card>
        </div>
      )}

      <DeleteProjectDialog
        project={deleteProjectTarget}
        open={Boolean(deleteProjectTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteProjectTarget(null);
        }}
        onConfirmDelete={handleConfirmDeleteProject}
      />

      <RenameProjectDialog
        project={renameProjectTarget}
        open={Boolean(renameProjectTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameProjectTarget(null);
        }}
        onConfirmRename={handleConfirmRenameProject}
      />

      <DeleteAssessmentDialog
        assessment={deleteAssessmentTarget}
        open={Boolean(deleteAssessmentTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteAssessmentTarget(null);
        }}
        onConfirmDelete={handleConfirmDeleteAssessment}
      />
    </PageTransition>
  );
}

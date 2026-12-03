import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { FolderKanban, History, PlusCircle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/Select';
import { formatRelativeTimestamp } from '@/lib/utils';
import { assessmentsService } from '@/services/assessmentsService';
import { projectsService } from '@/services/projectsService';
import { useAppState } from '@/state/AppStateContext';
import { useAuth } from '@/state/AuthContext';
import type { AssessmentRecord, ProjectSummary } from '@/types/accessibility';

const WORKFLOW_MODULES = [
  { path: '/app/issues', label: 'Issue Explorer' },
  { path: '/app/ai-insights', label: 'AI Insights' },
  { path: '/app/screen-reader-lab', label: 'Screen Reader Lab' },
  { path: '/app/repairs', label: 'Repair Workspace' },
  { path: '/app/verification', label: 'Verification Centre' },
  { path: '/app/reports', label: 'Reports & History' },
];

export function AssessmentContextBar() {
  const { pathname } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { activeProjectId, activeAssessmentId, setWorkspaceContext, contextRevision } =
    useAppState();

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [assessments, setAssessments] = useState<AssessmentRecord[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);

  const paramProjectId = searchParams.get('projectId');
  const paramAssessmentId = searchParams.get('assessmentId');

  const latestRef = useRef({
    activeProjectId,
    activeAssessmentId,
    paramProjectId,
    paramAssessmentId,
  });
  latestRef.current = {
    activeProjectId,
    activeAssessmentId,
    paramProjectId,
    paramAssessmentId,
  };

  const commitContext = useCallback(
    (projectId: string | null, assessmentId: string | null, updateUrl = true) => {
      setWorkspaceContext(projectId, assessmentId);
      if (updateUrl) {
        const next = new URLSearchParams();
        if (projectId) next.set('projectId', projectId);
        if (assessmentId) next.set('assessmentId', assessmentId);
        setSearchParams(next, { replace: true });
      }
    },
    [setSearchParams, setWorkspaceContext],
  );

  // Sync incoming URL query params into AppState once per URL param change
  useEffect(() => {
    if (!paramProjectId && !paramAssessmentId) return;
    const { activeProjectId: curProj, activeAssessmentId: curAssess } = latestRef.current;
    const nextProj = paramProjectId ?? curProj;
    const nextAssess = paramAssessmentId ?? curAssess;
    if (nextProj !== curProj || nextAssess !== curAssess) {
      setWorkspaceContext(nextProj, nextAssess);
    }
  }, [paramProjectId, paramAssessmentId, setWorkspaceContext]);

  // Ensure URL params stay hydrated when entering a page without query params
  useEffect(() => {
    if (paramProjectId || paramAssessmentId) return;
    if (!activeProjectId && !activeAssessmentId) return;
    const next = new URLSearchParams();
    if (activeProjectId) next.set('projectId', activeProjectId);
    if (activeAssessmentId) next.set('assessmentId', activeAssessmentId);
    setSearchParams(next, { replace: true });
  }, [activeProjectId, activeAssessmentId, paramProjectId, paramAssessmentId, setSearchParams]);

  // Load user's persisted projects once per signed-in user
  useEffect(() => {
    let cancelled = false;
    setLoadingProjects(true);
    void projectsService.list().then((res) => {
      if (cancelled) return;
      setLoadingProjects(false);
      if (!res.ok || !res.data) {
        setProjects([]);
        return;
      }
      setProjects(res.data);

      const {
        activeProjectId: curProj,
        paramProjectId: urlProj,
        paramAssessmentId: urlAssess,
      } = latestRef.current;
      const effectiveProj = urlProj ?? curProj;

      if (!effectiveProj && res.data.length > 0) {
        const first = res.data[0];
        commitContext(first.id, first.latestAssessmentId ?? null, true);
      } else if (effectiveProj && !res.data.some((p) => p.id === effectiveProj)) {
        const fallback = res.data[0];
        commitContext(fallback?.id ?? null, fallback?.latestAssessmentId ?? null, true);
      } else if (urlProj && !urlAssess) {
        const matched = res.data.find((p) => p.id === urlProj);
        if (matched?.latestAssessmentId) {
          commitContext(matched.id, matched.latestAssessmentId, true);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id, contextRevision, commitContext]);

  // Load assessments when active project changes
  useEffect(() => {
    if (!activeProjectId) {
      setAssessments([]);
      return;
    }
    let cancelled = false;
    void assessmentsService.list(activeProjectId).then((res) => {
      if (cancelled) return;
      if (!res.ok || !res.data) {
        setAssessments([]);
        return;
      }
      setAssessments(res.data);

      const { activeAssessmentId: curAssess, paramAssessmentId: urlAssess } = latestRef.current;
      const desiredAssess =
        urlAssess && res.data.some((a) => a.id === urlAssess) ? urlAssess : curAssess;

      if (
        res.data.length > 0 &&
        (!desiredAssess || !res.data.some((a) => a.id === desiredAssess))
      ) {
        commitContext(activeProjectId, res.data[0].id, true);
      } else if (res.data.length === 0 && curAssess) {
        commitContext(activeProjectId, null, true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, contextRevision, commitContext]);

  const selectedAssessment = assessments.find((a) => a.id === activeAssessmentId) ?? null;

  const querySuffix =
    activeProjectId || activeAssessmentId
      ? `?${new URLSearchParams({
          ...(activeProjectId ? { projectId: activeProjectId } : {}),
          ...(activeAssessmentId ? { assessmentId: activeAssessmentId } : {}),
        }).toString()}`
      : '';

  return (
    <section
      aria-label="Active project and assessment context"
      className="rounded-xl border border-slate-800/90 bg-[#0B1020]/90 p-4 space-y-3"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="grid flex-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="ctx-project-select"
              className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400"
            >
              <FolderKanban className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
              Active Project
            </label>
            <Select
              value={activeProjectId ?? 'none'}
              disabled={loadingProjects || projects.length === 0}
              onValueChange={(projectId) => {
                if (projectId === 'none') return;
                const proj = projects.find((p) => p.id === projectId);
                commitContext(projectId, proj?.latestAssessmentId ?? null, true);
              }}
            >
              <SelectTrigger id="ctx-project-select">
                <SelectValue placeholder={loadingProjects ? 'Loading projects...' : 'No projects found'} />
              </SelectTrigger>
              <SelectContent>
                {projects.length === 0 ? (
                  <SelectItem value="none">No saved projects</SelectItem>
                ) : (
                  projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} ({p.assessmentCount ?? 1} assessment{(p.assessmentCount ?? 1) === 1 ? '' : 's'})
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>

          <div>
            <label
              htmlFor="ctx-assessment-select"
              className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400"
            >
              <History className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              Selected Assessment
            </label>
            <Select
              value={activeAssessmentId ?? 'none'}
              disabled={assessments.length === 0}
              onValueChange={(assessmentId) => {
                if (assessmentId === 'none') return;
                commitContext(activeProjectId, assessmentId, true);
              }}
            >
              <SelectTrigger id="ctx-assessment-select">
                <SelectValue placeholder="No assessments for project" />
              </SelectTrigger>
              <SelectContent>
                {assessments.length === 0 ? (
                  <SelectItem value="none">No assessments available</SelectItem>
                ) : (
                  assessments.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {formatRelativeTimestamp(a.createdAt)} · {a.wcagLevel} · {a.status} ({a.issueCount ?? 0} issues)
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedAssessment && (
            <Badge
              tone={
                selectedAssessment.status === 'completed'
                  ? 'emerald'
                  : selectedAssessment.status === 'failed'
                    ? 'rose'
                    : 'indigo'
              }
            >
              {selectedAssessment.status} · {selectedAssessment.issueCount ?? 0} issues ·{' '}
              {selectedAssessment.insightCount ?? 0} AI insights
            </Badge>
          )}
          <Button variant="secondary" size="sm" asChild>
            <Link to={activeProjectId ? `/app/assessments/new?projectId=${encodeURIComponent(activeProjectId)}` : '/app/assessments/new'}>
              <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
              New Assessment
            </Link>
          </Button>
        </div>
      </div>

      {/* Cross-module contextual navigation preserving selected project & assessment */}
      <nav aria-label="Assessment modules" className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-2.5">
        {WORKFLOW_MODULES.map((mod) => {
          const isCurrent = pathname === mod.path;
          return (
            <Link
              key={mod.path}
              to={`${mod.path}${querySuffix}`}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                isCurrent
                  ? 'bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/40'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
              }`}
            >
              {mod.label}
            </Link>
          );
        })}
      </nav>
    </section>
  );
}

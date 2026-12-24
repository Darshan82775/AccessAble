import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Clock,
  FolderKanban,
  GitBranch,
  PlusCircle,
  ShieldCheck,
  TrendingUp,
  Wrench,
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
import { formatRelativeTimestamp } from '@/lib/utils';
import { fetchWorkspaceOverview } from '@/services/healthService';
import { useAppState } from '@/state/AppStateContext';
import type { WorkspaceOverviewData } from '@/types/accessibility';

function isOverviewEmpty(data: WorkspaceOverviewData): boolean {
  return (
    data.projectsCount === 0 &&
    data.assessmentsCount === 0 &&
    data.recentAssessments.length === 0 &&
    data.recentActivity.length === 0
  );
}

export function OverviewPage() {
  useDocumentTitle('Overview');
  const overview = useBackendResource(fetchWorkspaceOverview, isOverviewEmpty);
  const { setWorkspaceContext } = useAppState();

  const metrics = [
    {
      label: 'Tracked Projects',
      value: overview.data ? String(overview.data.projectsCount) : '—',
      helper: overview.data ? 'Saved in Supabase' : 'Requires database connection',
      icon: FolderKanban,
    },
    {
      label: 'Assessments Run',
      value: overview.data ? String(overview.data.assessmentsCount) : '—',
      helper: overview.data ? 'Playwright + axe-core' : 'No live assessment telemetry',
      icon: Activity,
    },
    {
      label: 'Pending Repair Approvals',
      value: overview.data ? String(overview.data.pendingRepairApprovals) : '—',
      helper: overview.data ? 'Awaiting developer review' : 'Requires repair queue API',
      icon: Wrench,
    },
    {
      label: 'Verified Repairs',
      value: overview.data ? String(overview.data.verifiedRepairsCount) : '—',
      helper: overview.data ? 'Passed verification suite' : 'Only counted after test pass',
      icon: ShieldCheck,
    },
  ];

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="Workspace Overview"
        description="Monitor project accessibility posture, pending developer repair approvals, verification outcomes, and recent system activity."
        badge={
          <Badge tone={overview.status === 'ready' ? 'emerald' : 'amber'}>
            {overview.status === 'ready' ? 'Live Telemetry' : 'Awaiting Backend Data'}
          </Badge>
        }
        actions={
          <>
            <Button variant="secondary" size="sm" asChild>
              <Link to="/app/projects">
                <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                View Projects
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link to="/app/assessments/new">
                <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                New Assessment
              </Link>
            </Button>
          </>
        }
      />

      {/* Welcome Banner */}
      <Card className="border-indigo-500/25 bg-gradient-to-r from-indigo-500/10 via-[#0B1020] to-sky-500/10">
        <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
              AccessAble Engineering Workspace
            </p>
            <h2 className="mt-1 text-base font-semibold text-white">
              Understand Accessibility. Repair with Confidence.
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300">
              All metrics on this overview reflect persistent database state only. No synthetic
              accessibility scores or simulated scan counts are ever displayed.
            </p>
          </div>
          <Button variant="secondary" size="sm" asChild className="shrink-0">
            <Link to="/app/assessments/new">
              Configure Assessment
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </CardContent>
      </Card>

      {(overview.status === 'not_configured' || overview.status === 'error') && (
        <BackendNotice
          title="Workspace telemetry unavailable"
          description="Live counts for projects, assessments, pending repair approvals, and improvement trends will populate once the Node.js + Express API and Supabase PostgreSQL database are connected."
          integrationTarget="Express API (/api/v1/overview) + Supabase PostgreSQL"
          error={overview.error}
          onRetry={() => void overview.reload()}
        />
      )}

      {/* Telemetry Metric Grid */}
      <section aria-label="Workspace summary metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <Card key={metric.label}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-xs font-medium text-slate-400">
                  {metric.label}
                </CardTitle>
                <Icon className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              </CardHeader>
              <CardContent>
                {overview.status === 'loading' ? (
                  <Skeleton className="h-8 w-20" />
                ) : (
                  <p className="text-2xl font-semibold tracking-tight text-white">
                    {metric.value}
                  </p>
                )}
                <p className="mt-1 text-[11px] text-slate-400">{metric.helper}</p>
              </CardContent>
            </Card>
          );
        })}
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Recent Assessments + Trends */}
        <div className="space-y-6 lg:col-span-8">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Accessibility Improvement Trends</CardTitle>
                  <CardDescription>
                    Historical resolution velocity derived strictly from verified scan comparisons.
                  </CardDescription>
                </div>
                <TrendingUp className="h-4 w-4 text-sky-400" aria-hidden="true" />
              </div>
            </CardHeader>
            <CardContent>
              {overview.status === 'loading' ? (
                <Skeleton className="h-40 w-full" />
              ) : overview.data?.trends && overview.data.trends.length > 0 ? (
                <div className="space-y-3">
                  {overview.data.trends.slice(-8).map((point) => {
                    const maxVal = Math.max(
                      1,
                      ...overview.data!.trends!.map((t) => t.issueCount),
                    );
                    const pct = Math.max(6, Math.round((point.issueCount / maxVal) * 100));
                    return (
                      <div key={point.assessmentId} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <Link
                            to={`/app/issues?projectId=${encodeURIComponent(point.projectId)}&assessmentId=${encodeURIComponent(point.assessmentId)}`}
                            onClick={() => setWorkspaceContext(point.projectId, point.assessmentId)}
                            className="truncate font-medium text-slate-200 hover:text-indigo-300"
                          >
                            {point.projectName} · {point.targetLabel}
                          </Link>
                          <span className="shrink-0 font-mono text-[11px] text-slate-400">
                            {point.issueCount} total ({point.criticalCount} critical) ·{' '}
                            {formatRelativeTimestamp(point.date)}
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-900">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <EmptyState
                  icon={TrendingUp}
                  title="No trend data available yet"
                  description="Trends appear after completed assessments exist in Supabase."
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Recent Assessments</CardTitle>
              <CardDescription>
                Latest URL, source archive, and repository accessibility audits.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {overview.status === 'loading' ? (
                <div className="space-y-2.5">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : overview.data?.recentAssessments.length ? (
                <ul className="divide-y divide-slate-800/80">
                  {overview.data.recentAssessments.map((item) => {
                    const contextQuery = `?projectId=${encodeURIComponent(item.projectId)}&assessmentId=${encodeURIComponent(item.id)}`;
                    return (
                      <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                        <div className="min-w-0 flex-1">
                          <Link
                            to={`/app/issues${contextQuery}`}
                            onClick={() => setWorkspaceContext(item.projectId, item.id)}
                            className="font-semibold text-slate-100 hover:text-indigo-300 hover:underline"
                          >
                            {item.projectName}
                          </Link>
                          <p className="truncate text-slate-400">{item.targetLabel}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge tone="indigo">{item.wcagLevel}</Badge>
                          <Badge tone={item.status === 'completed' ? 'emerald' : item.status === 'failed' ? 'rose' : 'neutral'}>
                            {item.status}
                          </Badge>
                          <Button variant="ghost" size="sm" asChild>
                            <Link
                              to={`/app/issues${contextQuery}`}
                              onClick={() => setWorkspaceContext(item.projectId, item.id)}
                            >
                              Open
                            </Link>
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <EmptyState
                  icon={Clock}
                  title="No recent assessments"
                  description="Start an assessment from a live URL, uploaded project archive, or GitHub repository once the backend worker is connected."
                  actions={
                    <Button size="sm" asChild>
                      <Link to="/app/assessments/new">Start Assessment</Link>
                    </Button>
                  }
                />
              )}
            </CardContent>
          </Card>
        </div>

        {/* Quick Actions + System Activity */}
        <div className="space-y-6 lg:col-span-4">
          <Card>
            <CardHeader>
              <CardTitle>Quick Actions</CardTitle>
              <CardDescription>Jump directly to key developer workflows.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Button variant="secondary" className="w-full justify-start" asChild>
                <Link to="/app/assessments/new">
                  <PlusCircle className="h-4 w-4 text-indigo-300" aria-hidden="true" />
                  Launch New Assessment
                </Link>
              </Button>
              <Button variant="secondary" className="w-full justify-start" asChild>
                <Link to="/app/repairs">
                  <Wrench className="h-4 w-4 text-violet-300" aria-hidden="true" />
                  Review Repair Queue
                </Link>
              </Button>
              <Button variant="secondary" className="w-full justify-start" asChild>
                <Link to="/app/verification">
                  <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                  Open Verification Centre
                </Link>
              </Button>
              <Button variant="secondary" className="w-full justify-start" asChild>
                <Link to="/app/github">
                  <GitBranch className="h-4 w-4 text-sky-300" aria-hidden="true" />
                  Check GitHub Connections
                </Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>System Activity</CardTitle>
              <CardDescription>Audit trail of scans, repair approvals, and PR events.</CardDescription>
            </CardHeader>
            <CardContent>
              {overview.status === 'loading' ? (
                <Skeleton className="h-32 w-full" />
              ) : overview.data?.recentActivity.length ? (
                <ul className="space-y-3">
                  {overview.data.recentActivity.map((event) => (
                    <li key={event.id} className="border-l-2 border-indigo-500/40 pl-3 text-xs">
                      <p className="text-slate-200">{event.summary}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {event.actor} · {formatRelativeTimestamp(event.timestamp)}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-lg border border-slate-800/80 bg-[#060913]/70 p-4 text-xs text-slate-400">
                  No recorded system activity events in this workspace yet.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </PageTransition>
  );
}

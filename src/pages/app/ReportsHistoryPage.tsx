import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, FileBarChart2, FileText, GitCompare, History } from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { AssessmentContextBar } from '@/components/layout/AssessmentContextBar';
import { PageHeader } from '@/components/layout/PageHeader';
import {
  AssessmentOverflowMenu,
  DeleteAssessmentDialog,
} from '@/components/projects/ProjectAndAssessmentMenus';
import { BackendNotice } from '@/components/ui/BackendNotice';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { isArrayEmpty, useBackendResource } from '@/hooks/useBackendResource';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useToast } from '@/hooks/useToast';
import { cn, formatRelativeTimestamp } from '@/lib/utils';
import { assessmentsService } from '@/services/assessmentsService';
import { repairsService } from '@/services/repairsService';
import { reportsService, verificationService } from '@/services/verificationService';
import { useAppState } from '@/state/AppStateContext';
import type {
  AssessmentComparison,
  AssessmentRecord,
  RepairProposal,
  VerificationRun,
} from '@/types/accessibility';

export function ReportsHistoryPage() {
  useDocumentTitle('Reports & History');
  const navigate = useNavigate();
  const {
    activeProjectId,
    activeAssessmentId,
    setWorkspaceContext,
    bumpContextRevision,
  } = useAppState();
  const { pushToast } = useToast();
  const [baselineId, setBaselineId] = useState<string>('none');
  const [currentId, setCurrentId] = useState<string>('none');
  const [comparison, setComparison] = useState<AssessmentComparison | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'pdf' | 'json' | 'csv' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AssessmentRecord | null>(null);

  const assessFetcher = useCallback(async () => {
    if (!activeProjectId) {
      return { ok: true as const, data: [] as AssessmentRecord[] };
    }
    return assessmentsService.list(activeProjectId);
  }, [activeProjectId]);
  const assessments = useBackendResource<AssessmentRecord[]>(assessFetcher, isArrayEmpty);

  const repairsFetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: [] as RepairProposal[] };
    }
    return repairsService.list(activeAssessmentId);
  }, [activeAssessmentId]);
  const proposals = useBackendResource<RepairProposal[]>(repairsFetcher, isArrayEmpty);

  const verificationsFetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: [] as VerificationRun[] };
    }
    return verificationService.listRuns(activeAssessmentId);
  }, [activeAssessmentId]);
  const verifications = useBackendResource<VerificationRun[]>(verificationsFetcher, isArrayEmpty);

  useEffect(() => {
    const validIds = new Set((assessments.data ?? []).map((a) => a.id));
    if (baselineId !== 'none' && !validIds.has(baselineId)) {
      setBaselineId('none');
    }
    if (currentId !== 'none' && !validIds.has(currentId)) {
      setCurrentId(activeAssessmentId && validIds.has(activeAssessmentId) ? activeAssessmentId : 'none');
    } else if (currentId === 'none' && activeAssessmentId && validIds.has(activeAssessmentId)) {
      setCurrentId(activeAssessmentId);
    }
  }, [activeAssessmentId, assessments.data, baselineId, currentId]);

  useEffect(() => {
    if (baselineId === 'none' || currentId === 'none' || baselineId === currentId) {
      setComparison(null);
      return;
    }
    let cancelled = false;
    void reportsService.compareAssessments(baselineId, currentId).then((res) => {
      if (!cancelled && res.ok && res.data) {
        setComparison(res.data);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [baselineId, currentId]);

  const exportTargetId =
    activeAssessmentId ??
    (currentId !== 'none' ? currentId : assessments.data?.[0]?.id ?? null);

  const handleExport = async (
    format: 'pdf' | 'json' | 'csv',
    explicitAssessmentId?: string,
  ) => {
    const targetId = explicitAssessmentId ?? exportTargetId;
    if (!targetId) {
      pushToast({
        title: `Cannot export ${format.toUpperCase()} report`,
        description: 'Run or select an assessment connected to the Express backend first.',
        variant: 'warning',
      });
      return;
    }

    setExportingFormat(format);
    try {
      const res = await reportsService.downloadReport(
        targetId,
        format,
        activeProjectId ?? undefined,
      );
      if (!res.ok) {
        pushToast({
          title: 'Export failed',
          description: res.error?.message,
          variant: 'error',
        });
        return;
      }

      pushToast({
        title: 'Report downloaded',
        description: `Saved ${res.data?.filename ?? `report.${format}`}`,
        variant: 'success',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleConfirmDeleteAssessment = async (assessment: AssessmentRecord) => {
    const res = await assessmentsService.remove(assessment.id);
    if (!res.ok || !res.data) {
      return {
        ok: false,
        error: res.error?.message ?? 'Permanent assessment deletion failed.',
      };
    }

    if (baselineId === assessment.id) setBaselineId('none');
    if (currentId === assessment.id) {
      setCurrentId(res.data.remainingLatestAssessmentId ?? 'none');
    }
    if (activeAssessmentId === assessment.id) {
      setWorkspaceContext(res.data.projectId, res.data.remainingLatestAssessmentId);
    }

    bumpContextRevision();
    await Promise.all([assessments.reload(), proposals.reload(), verifications.reload()]);

    pushToast({
      title: 'Assessment permanently deleted',
      description: 'Removed this assessment run without affecting other project runs.',
      variant: 'success',
    });

    return { ok: true };
  };

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="Reports & History"
        description="Compare historical assessments, audit resolved vs persistent vs newly introduced issues, review repair decisions, and export professional PDF, JSON, or CSV reports."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              loading={exportingFormat === 'pdf'}
              disabled={!exportTargetId}
              onClick={() => void handleExport('pdf')}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              Export PDF Report
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={exportingFormat === 'json'}
              disabled={!exportTargetId}
              onClick={() => void handleExport('json')}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export JSON
            </Button>
            <Button
              variant="outline"
              size="sm"
              loading={exportingFormat === 'csv'}
              disabled={!exportTargetId}
              onClick={() => void handleExport('csv')}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export CSV
            </Button>
          </div>
        }
      />

      <AssessmentContextBar />

      {(assessments.status === 'not_configured' || assessments.status === 'error') && (
        <BackendNotice
          title="Assessment history & report service not connected"
          description="Historical scan comparisons, repair decision audit logs, and exportable reports are generated from Supabase PostgreSQL records."
          integrationTarget="Express (/api/v1/reports & /api/v1/assessments) + Supabase PostgreSQL"
          error={assessments.error}
          onRetry={() => void assessments.reload()}
        />
      )}

      {/* Scan Comparison Controls */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-indigo-400" aria-hidden="true" />
            <CardTitle>Previous Scan Comparison</CardTitle>
          </div>
          <CardDescription>
            Select two completed assessments to compute resolved, persistent, and newly introduced
            accessibility issues.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="baseline-scan-select" className="mb-1.5 block text-xs font-medium text-slate-300">
                Baseline Assessment
              </label>
              <Select
                value={baselineId}
                onValueChange={setBaselineId}
                disabled={!assessments.data?.length}
              >
                <SelectTrigger id="baseline-scan-select">
                  <SelectValue placeholder="No assessments available" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No baseline selected</SelectItem>
                  {assessments.data?.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.projectName} ({formatRelativeTimestamp(a.createdAt)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label htmlFor="current-scan-select" className="mb-1.5 block text-xs font-medium text-slate-300">
                Comparison Assessment
              </label>
              <Select
                value={currentId}
                onValueChange={setCurrentId}
                disabled={!assessments.data?.length}
              >
                <SelectTrigger id="current-scan-select">
                  <SelectValue placeholder="No assessments available" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No comparison selected</SelectItem>
                  {assessments.data?.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.projectName} ({formatRelativeTimestamp(a.createdAt)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {[
              {
                title: 'Resolved Issues',
                count: comparison ? String(comparison.resolvedIssues.length) : '—',
                tone: 'emerald' as const,
                note: 'Closed since baseline scan',
              },
              {
                title: 'Persistent Issues',
                count: comparison ? String(comparison.persistentIssues.length) : '—',
                tone: 'amber' as const,
                note: 'Present across both scans',
              },
              {
                title: 'Newly Introduced',
                count: comparison ? String(comparison.newlyIntroducedIssues.length) : '—',
                tone: 'rose' as const,
                note: 'Detected only in latest scan',
              },
            ].map((bucket) => (
              <div
                key={bucket.title}
                className="rounded-xl border border-slate-800 bg-[#060913]/80 p-4"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-100">{bucket.title}</p>
                  <Badge tone={bucket.tone}>{bucket.count}</Badge>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-400">{bucket.note}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Assessment History & Decision Summaries */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <History className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              Assessment History
            </CardTitle>
            <CardDescription>Chronological record of executed accessibility scans.</CardDescription>
          </CardHeader>
          <CardContent>
            {assessments.status === 'loading' ? (
              <Skeleton className="h-32 w-full" />
            ) : assessments.data?.length ? (
              <ul className="divide-y divide-slate-800 text-xs">
                {assessments.data.map((a) => {
                  const isActive = activeAssessmentId === a.id;
                  const query = `?projectId=${encodeURIComponent(a.projectId)}&assessmentId=${encodeURIComponent(a.id)}`;
                  return (
                    <li
                      key={a.id}
                      className={cn(
                        'flex flex-col justify-between gap-2 py-2.5 sm:flex-row sm:items-center',
                        isActive && 'rounded-lg bg-indigo-500/[0.06] px-2.5',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-100">{a.projectName}</span>
                          <Badge tone="indigo">{a.wcagLevel}</Badge>
                          <Badge
                            tone={
                              a.status === 'completed'
                                ? 'emerald'
                                : a.status === 'failed'
                                  ? 'rose'
                                  : 'neutral'
                            }
                          >
                            {a.status}
                          </Badge>
                          {isActive && <Badge tone="electric">Active</Badge>}
                        </div>
                        <p className="mt-0.5 truncate text-slate-400">
                          {a.targetLabel} · {a.issueCount ?? 0} issues · {a.insightCount ?? 0} insights ·{' '}
                          {formatRelativeTimestamp(a.completedAt ?? a.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant={isActive ? 'primary' : 'secondary'}
                          size="sm"
                          onClick={() => setWorkspaceContext(a.projectId, a.id)}
                        >
                          {isActive ? 'Active' : 'Select'}
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link
                            to={`/app/issues${query}`}
                            onClick={() => setWorkspaceContext(a.projectId, a.id)}
                          >
                            Issues
                          </Link>
                        </Button>
                        <AssessmentOverflowMenu
                          assessment={a}
                          onOpenAssessment={(item) => setWorkspaceContext(item.projectId, item.id)}
                          onViewIssues={(item) => {
                            setWorkspaceContext(item.projectId, item.id);
                            navigate(
                              `/app/issues?projectId=${encodeURIComponent(item.projectId)}&assessmentId=${encodeURIComponent(item.id)}`,
                            );
                          }}
                          onViewInsights={(item) => {
                            setWorkspaceContext(item.projectId, item.id);
                            navigate(
                              `/app/ai-insights?projectId=${encodeURIComponent(item.projectId)}&assessmentId=${encodeURIComponent(item.id)}`,
                            );
                          }}
                          onViewReport={(item) => {
                            setWorkspaceContext(item.projectId, item.id);
                            void handleExport('pdf', item.id);
                          }}
                          onDeleteAssessment={(item) => setDeleteTarget(item)}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState
                icon={FileBarChart2}
                title={activeProjectId ? 'No assessments recorded for this project' : 'No project selected'}
                description={
                  activeProjectId
                    ? 'Completed scans for this project will appear here for comparison and export.'
                    : 'Select a project from the bar above to review its assessment history and export reports.'
                }
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Repair Decision &amp; Verification Summaries</CardTitle>
            <CardDescription>
              Persisted audit log of repair decisions and verification outcomes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {proposals.data?.length || verifications.data?.length ? (
              <div className="space-y-4 text-xs">
                {proposals.data?.length ? (
                  <ul className="divide-y divide-slate-800">
                    {proposals.data.slice(0, 6).map((p) => (
                      <li key={p.id} className="flex items-center justify-between py-2">
                        <span className="font-mono text-slate-200">{p.filePath}</span>
                        <Badge tone="indigo">{p.lifecycleStatus}</Badge>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {verifications.data?.length ? (
                  <ul className="divide-y divide-slate-800 border-t border-slate-800 pt-2">
                    {verifications.data.slice(0, 4).map((v) => (
                      <li key={v.id} className="flex items-center justify-between py-2">
                        <span className="text-slate-300">
                          Verification {formatRelativeTimestamp(v.startedAt)}
                        </span>
                        <Badge tone={v.outcome === 'fixed_and_verified' ? 'emerald' : 'amber'}>
                          {v.outcome}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : (
              <EmptyState
                icon={History}
                title="No decision history recorded"
                description="Approved and rejected repair proposals along with linked Playwright verification summaries will appear here."
              />
            )}
          </CardContent>
        </Card>
      </div>

      <DeleteAssessmentDialog
        assessment={deleteTarget}
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        onConfirmDelete={handleConfirmDeleteAssessment}
      />
    </PageTransition>
  );
}

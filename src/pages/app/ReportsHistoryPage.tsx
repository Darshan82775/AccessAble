import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, FileBarChart2, FileText, GitCompare, History } from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { ScanCoverageCard } from '@/components/ScanCoverageCard';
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
import { Input } from '@/components/ui/Input';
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
  ResearchEvaluationMetrics,
  ScanScheduleRecord,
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

  const activeDetailFetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: null as AssessmentRecord | null };
    }
    return assessmentsService.getById(activeAssessmentId);
  }, [activeAssessmentId]);
  const activeDetail = useBackendResource<AssessmentRecord | null>(
    activeDetailFetcher,
    (d) => !d,
  );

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

  const evalFetcher = useCallback(async () => reportsService.getResearchEvaluation(), []);
  const evaluationResource = useBackendResource<ResearchEvaluationMetrics>(evalFetcher);

  const schedulesFetcher = useCallback(async () => assessmentsService.listSchedules(), []);
  const schedulesResource = useBackendResource<ScanScheduleRecord[]>(
    schedulesFetcher,
    isArrayEmpty,
  );
  const [schedProjectName, setSchedProjectName] = useState('');
  const [schedTargetUrl, setSchedTargetUrl] = useState('');
  const [schedFrequency, setSchedFrequency] = useState<'daily' | 'weekly'>('weekly');
  const [schedAlertEmail, setSchedAlertEmail] = useState('');
  const [creatingSchedule, setCreatingSchedule] = useState(false);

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

      {activeDetail.data?.scanCoverage && (
        <ScanCoverageCard
          coverage={activeDetail.data.scanCoverage}
          frameworkDetected={activeDetail.data.frameworkDetected}
          issueCount={activeDetail.data.issueCount ?? 0}
        />
      )}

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

      {/* Section 5: Research Evaluation & Before-After Comparison Metrics */}
      {evaluationResource.data && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Research Evaluation &amp; Comparison Framework</CardTitle>
                <CardDescription>
                  {evaluationResource.data.dataSourceNote}
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const blob = new Blob([JSON.stringify(evaluationResource.data, null, 2)], {
                    type: 'application/json',
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `accessable-research-evaluation-${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export Evaluation Metrics
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] text-slate-400">Issues (Unique / Raw)</p>
                <p className="mt-1 text-base font-semibold text-slate-100">
                  {evaluationResource.data.counts.issuesNormalizedUnique} /{' '}
                  {evaluationResource.data.counts.issuesRawStored}
                </p>
                <p className="text-[10px] text-emerald-300">
                  -{evaluationResource.data.counts.duplicateIssuesMergedPct}% duplicate noise
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] text-slate-400">AI Insights Deduplication</p>
                <p className="mt-1 text-base font-semibold text-slate-100">
                  {evaluationResource.data.counts.aiInsightsUniqueSignatures} unique
                </p>
                <p className="text-[10px] text-indigo-300">
                  -{evaluationResource.data.counts.duplicateInsightsReducedPct}% duplicate insights
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] text-slate-400">Repair Acceptance Rate</p>
                <p className="mt-1 text-base font-semibold text-slate-100">
                  {evaluationResource.data.counts.repairAcceptanceRatePct !== null
                    ? `${evaluationResource.data.counts.repairAcceptanceRatePct}%`
                    : 'No decisions yet'}
                </p>
                <p className="text-[10px] text-slate-400">
                  {evaluationResource.data.counts.repairDecisionsApproved} approved ·{' '}
                  {evaluationResource.data.counts.repairDecisionsRejected} rejected
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] text-slate-400">Verification Success / Regressions</p>
                <p className="mt-1 text-base font-semibold text-slate-100">
                  {evaluationResource.data.counts.verificationSuccessRatePct !== null
                    ? `${evaluationResource.data.counts.verificationSuccessRatePct}%`
                    : 'Not run'}
                </p>
                <p className="text-[10px] text-slate-400">
                  {evaluationResource.data.counts.regressionsIntroducedCount} regression(s) · FP:{' '}
                  {evaluationResource.data.counts.falsePositiveRatePct !== null
                    ? `${evaluationResource.data.counts.falsePositiveRatePct}%`
                    : 'Unlabeled'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] text-slate-400">Scan Coverage &amp; Speed</p>
                <p className="mt-1 text-base font-semibold text-slate-100">
                  {evaluationResource.data.counts.pagesScannedTotal} page(s)
                </p>
                <p className="text-[10px] text-slate-400">
                  Avg time:{' '}
                  {evaluationResource.data.counts.avgAssessmentDurationMs !== null
                    ? `${(evaluationResource.data.counts.avgAssessmentDurationMs / 1000).toFixed(1)}s`
                    : 'N/A'}{' '}
                  · SR nodes avg:{' '}
                  {evaluationResource.data.counts.screenReaderAvgTreeNodes ?? 'N/A'}
                </p>
              </div>
            </div>

            {evaluationResource.data.beforeAfterComparisons.length > 0 && (
              <div>
                <p className="mb-2 font-semibold text-slate-200">
                  Before-and-After Project Remediation Comparison
                </p>
                <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/50 px-3">
                  {evaluationResource.data.beforeAfterComparisons.map((cmp) => (
                    <li key={cmp.projectId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span className="font-medium text-slate-100">{cmp.projectName}</span>
                      <span className="text-slate-300">
                        Baseline: <strong>{cmp.baselineIssuesCount}</strong> → Latest:{' '}
                        <strong>{cmp.latestIssuesCount}</strong> ({cmp.resolvedCount} resolved,{' '}
                        <span className="text-emerald-300">{cmp.netReductionPct}% delta</span>)
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Manual Monitoring Presets (Manual Trigger Only — no automatic background cron / email delivery) */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Manual Monitoring Presets</CardTitle>
              <CardDescription>
                Save reusable monitoring targets and trigger accessibility runs on demand.
              </CardDescription>
            </div>
            <Badge tone="amber">Manual Trigger Only · No Auto-Cron or Email Alerts</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
            <strong>Execution Notice:</strong> Frequency labels (&quot;Daily&quot; / &quot;Weekly&quot;) record your intended review cadence only. Render Free instances sleep between requests, so automatic background scheduling and email alerts are not operational — use <strong>Run Now</strong> to queue an immediate assessment.
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Input
              value={schedProjectName}
              onChange={(e) => setSchedProjectName(e.target.value)}
              placeholder="Project Name"
              aria-label="Monitoring preset project name"
            />
            <Input
              value={schedTargetUrl}
              onChange={(e) => setSchedTargetUrl(e.target.value)}
              placeholder="https://example.org"
              aria-label="Monitoring preset target URL"
            />
            <Select
              value={schedFrequency}
              onValueChange={(v) => setSchedFrequency(v as 'daily' | 'weekly')}
            >
              <SelectTrigger aria-label="Intended cadence label (manual trigger)">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="daily">Daily cadence label (manual trigger)</SelectItem>
                <SelectItem value="weekly">Weekly cadence label (manual trigger)</SelectItem>
              </SelectContent>
            </Select>
            <Input
              value={schedAlertEmail}
              onChange={(e) => setSchedAlertEmail(e.target.value)}
              placeholder="Notification email note (inactive)"
              aria-label="Notification email preference note (inactive)"
            />
            <Button
              size="sm"
              loading={creatingSchedule}
              disabled={!schedProjectName.trim() || !schedTargetUrl.trim()}
              onClick={async () => {
                setCreatingSchedule(true);
                try {
                  const res = await assessmentsService.createSchedule({
                    projectName: schedProjectName.trim(),
                    targetUrl: schedTargetUrl.trim(),
                    wcagLevel: '2.2-AA',
                    frequency: schedFrequency,
                    alertEmail: schedAlertEmail.trim() || undefined,
                  });
                  if (!res.ok) {
                    pushToast({
                      title: 'Preset save failed',
                      description: res.error?.message,
                      variant: 'error',
                    });
                    return;
                  }
                  setSchedProjectName('');
                  setSchedTargetUrl('');
                  setSchedAlertEmail('');
                  pushToast({ title: 'Manual monitoring preset saved', variant: 'success' });
                  await schedulesResource.reload();
                } finally {
                  setCreatingSchedule(false);
                }
              }}
            >
              Save Monitoring Preset
            </Button>
          </div>

          {schedulesResource.data && schedulesResource.data.length > 0 && (
            <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/50 px-3">
              {schedulesResource.data.map((sched) => (
                <li key={sched.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <p className="font-semibold text-slate-100">
                      {sched.projectName}{' '}
                      <Badge tone="indigo" className="ml-1">
                        {sched.frequency} (manual trigger)
                      </Badge>
                    </p>
                    <p className="font-mono text-[11px] text-slate-400">
                      {sched.targetUrl}
                      {sched.alertEmail ? ` · Email note: ${sched.alertEmail} (not sent automatically)` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={async () => {
                        const res = await assessmentsService.triggerSchedule(sched.id);
                        if (res.ok && res.data) {
                          pushToast({
                            title: 'Manual preset scan queued',
                            description: res.data.alertNote,
                            variant: 'success',
                          });
                          await assessments.reload();
                        }
                      }}
                    >
                      Run Now
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={async () => {
                        await assessmentsService.deleteSchedule(sched.id);
                        await schedulesResource.reload();
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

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

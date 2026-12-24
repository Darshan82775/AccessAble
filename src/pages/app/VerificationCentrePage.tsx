import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Hammer,
  Keyboard,
  Play,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Workflow,
} from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { AssessmentContextBar } from '@/components/layout/AssessmentContextBar';
import { PageHeader } from '@/components/layout/PageHeader';
import { BackendNotice } from '@/components/ui/BackendNotice';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { isArrayEmpty, useBackendResource } from '@/hooks/useBackendResource';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useToast } from '@/hooks/useToast';
import { fetchProtectedAssetBlobUrl } from '@/services/apiClient';
import { repairsService } from '@/services/repairsService';
import { verificationService } from '@/services/verificationService';
import { useAppState } from '@/state/AppStateContext';
import type { VerificationOutcome, VerificationRun, VerificationStatus } from '@/types/accessibility';

const VERIFICATION_SUITES = [
  {
    key: 'project_build',
    title: '1. Isolated Project Build',
    description: 'Rebuilds the patched source project inside an isolated environment.',
    icon: Hammer,
  },
  {
    key: 'axe_core',
    title: '2. Accessibility Re-Audit (axe-core)',
    description: 'Re-runs WCAG rules to confirm targeted violations no longer trigger.',
    icon: ScanLine,
  },
  {
    key: 'interaction_contracts',
    title: '3. Interaction Contract Replay',
    description: 'Replays behavioral focus, state-transition, and Escape/keyboard contracts.',
    icon: Workflow,
  },
  {
    key: 'keyboard_navigation',
    title: '4. Keyboard Interaction Verification',
    description: 'Tests Tab order, focus visibility, and Enter/Space activation.',
    icon: Keyboard,
  },
  {
    key: 'semantic_screen_reader',
    title: '5. Screen-Reader Semantic Checks',
    description: 'Verifies computed accessible name, ARIA role, state transitions, and live regions.',
    icon: Terminal,
  },
  {
    key: 'functional_regression',
    title: '6. Functional Regression Tests',
    description: 'Confirms interactive workflows and DOM behaviors remain intact after repair.',
    icon: ShieldAlert,
  },
] as const;

const OUTCOME_LABELS: Record<VerificationOutcome, string> = {
  fixed_and_verified: 'Fixed and verified',
  partially_fixed: 'Partially fixed',
  unresolved: 'Unresolved',
  verification_failed: 'Verification failed',
  regression_detected: 'Regression detected',
  inconclusive: 'Inconclusive',
};

function statusTone(status: VerificationStatus) {
  if (status === 'passed') return 'emerald' as const;
  if (status === 'failed' || status === 'blocked') return 'rose' as const;
  if (status === 'inconclusive') return 'amber' as const;
  if (status === 'running') return 'indigo' as const;
  return 'neutral' as const;
}

export function VerificationCentrePage() {
  useDocumentTitle('Verification Centre');
  const { activeAssessmentId } = useAppState();
  const { pushToast } = useToast();
  const [runningSuite, setRunningSuite] = useState(false);

  const fetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: [] as VerificationRun[] };
    }
    return verificationService.listRuns(activeAssessmentId);
  }, [activeAssessmentId]);
  const runs = useBackendResource<VerificationRun[]>(fetcher, isArrayEmpty);

  const latestRun = runs.data?.[0] ?? null;

  const handleTriggerVerification = async () => {
    if (!activeAssessmentId) {
      pushToast({
        title: 'No assessment selected',
        description: 'Select a project and assessment from the bar above first.',
        variant: 'info',
      });
      return;
    }
    setRunningSuite(true);
    try {
      const proposalsRes = await repairsService.list(activeAssessmentId);
      if (!proposalsRes.ok) {
        pushToast({
          title: 'Verification run unavailable',
          description: proposalsRes.error?.message,
          variant: 'warning',
        });
        return;
      }

      const approved = (proposalsRes.data ?? []).find(
        (p) => p.lifecycleStatus === 'APPROVED' || p.lifecycleStatus === 'APPLIED',
      );
      if (!approved) {
        pushToast({
          title: 'No approved repair ready',
          description: 'Approve a repair proposal in Repair Workspace before running verification.',
          variant: 'info',
        });
        return;
      }

      const res = await verificationService.triggerRun(approved.assessmentId, approved.id);
      if (!res.ok) {
        pushToast({
          title: 'Verification failed',
          description: res.error?.message,
          variant: 'error',
        });
        return;
      }
      pushToast({
        title: 'Verification finished',
        description: `Outcome: ${OUTCOME_LABELS[res.data!.outcome]}`,
        variant: res.data?.outcome === 'fixed_and_verified' ? 'success' : 'warning',
      });
      await runs.reload();
    } finally {
      setRunningSuite(false);
    }
  };

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="Verification Centre"
        description="Execute multi-layer build, axe-core, interaction contract, semantic, and regression checks after repair approval. Passing badges require executed test passes."
        badge={
          <Badge tone={latestRun ? statusTone(latestRun.overallStatus) : 'neutral'}>
            {latestRun ? OUTCOME_LABELS[latestRun.outcome] : 'No Verification Executed'}
          </Badge>
        }
        actions={
          <Button size="sm" loading={runningSuite} onClick={() => void handleTriggerVerification()}>
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Run Verification Suite
          </Button>
        }
      />

      <AssessmentContextBar />

      {(runs.status === 'not_configured' || runs.status === 'error') && (
        <BackendNotice
          title="Verification runner not connected"
          description="Verification suites execute inside the Playwright + isolated build worker. Passing results are never emitted unless actual build and test checks pass."
          integrationTarget="Express (/api/v1/verification-runs) + Playwright + axe-core + Isolated Build"
          error={runs.error}
          onRetry={() => void runs.reload()}
        />
      )}

      {/* Multi-Layer Verification Suite Cards */}
      <section aria-label="Verification suites" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {VERIFICATION_SUITES.map((suite) => {
          const Icon = suite.icon;
          const check = latestRun?.checks.find((c) => c.suite === suite.key);
          const status: VerificationStatus = check?.status ?? 'not_run';

          return (
            <Card key={suite.key}>
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div>
                    <CardTitle>{suite.title}</CardTitle>
                    <CardDescription className="mt-1">{suite.description}</CardDescription>
                  </div>
                </div>
                <Badge tone={statusTone(status)}>
                  {status === 'not_run' ? 'Not Run' : status}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {runs.status === 'loading' ? (
                  <Skeleton className="h-12 w-full" />
                ) : check ? (
                  <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
                    {check.evidenceSummary && (
                      <p className="text-slate-200">{check.evidenceSummary}</p>
                    )}
                    {check.failureDetails && (
                      <p className="font-mono text-rose-300">{check.failureDetails}</p>
                    )}
                  </div>
                ) : (
                  <p className="text-slate-400">
                    Remains &quot;Not Run&quot; until executed by the verification runner.
                  </p>
                )}
              </CardContent>
            </Card>
          );
        })}
      </section>

      {/* Before / After Comparison & Evidence */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-indigo-400" aria-hidden="true" />
            <CardTitle>Before / After Verification Evidence</CardTitle>
          </div>
          <CardDescription>
            Side-by-side baseline vs post-repair assertions, contract replays, and regression logs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {latestRun ? (
            <div className="space-y-3">
              {latestRun.checks.map((c) => (
                <div
                  key={c.id}
                  className="grid gap-3 rounded-xl border border-slate-800 bg-[#060913]/80 p-4 md:grid-cols-2"
                >
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Before Repair
                    </p>
                    <p className="mt-1 text-xs text-slate-300">
                      {c.beforeSummary ?? 'Baseline captured prior to patch.'}
                    </p>
                    {c.beforeScreenshot?.apiPath && (
                      <VerificationStageScreenshot
                        apiPath={c.beforeScreenshot.apiPath}
                        alt="Pre-repair rendered baseline screenshot"
                      />
                    )}
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      After Repair
                    </p>
                    <p className="mt-1 text-xs text-slate-300">
                      {c.afterSummary ?? 'Post-patch run output.'}
                    </p>
                    {c.afterScreenshot?.apiPath && (
                      <VerificationStageScreenshot
                        apiPath={c.afterScreenshot.apiPath}
                        alt="Post-repair verification screenshot"
                      />
                    )}
                  </div>
                  {c.screenshotUnavailableReason && (
                    <p className="md:col-span-2 text-[11px] text-amber-300/90">
                      <strong>Comparison Screenshot Status:</strong> {c.screenshotUnavailableReason}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={ShieldCheck}
              title={activeAssessmentId ? 'No verification runs recorded for this assessment' : 'No assessment selected'}
              description={
                activeAssessmentId
                  ? 'Approve a repair proposal in Repair Workspace and click "Run Verification Suite" to inspect real before/after evidence.'
                  : 'Select a project and assessment from the bar above to view or trigger verification runs.'
              }
            />
          )}
        </CardContent>
      </Card>
    </PageTransition>
  );
}

function VerificationStageScreenshot({ apiPath, alt }: { apiPath: string; alt: string }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let url: string | null = null;
    void fetchProtectedAssetBlobUrl(apiPath).then((res) => {
      if (!active) {
        if (res) URL.revokeObjectURL(res);
        return;
      }
      url = res;
      setBlobUrl(res);
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [apiPath]);

  if (!blobUrl) return null;
  return (
    <img
      src={blobUrl}
      alt={alt}
      className="mt-2 max-h-44 w-full rounded-lg border border-slate-800 object-contain"
    />
  );
}

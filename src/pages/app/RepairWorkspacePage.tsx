import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  Columns2,
  Copy,
  ExternalLink,
  FileCheck2,
  GitBranch,
  GitCommitHorizontal,
  History,
  Play,
  RotateCcw,
  Rows2,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { AssessmentContextBar } from '@/components/layout/AssessmentContextBar';
import { PageHeader } from '@/components/layout/PageHeader';
import { BackendNotice } from '@/components/ui/BackendNotice';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { CodeDiffViewer } from '@/components/ui/CodeDiffViewer';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { Textarea } from '@/components/ui/Input';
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
import { formatRelativeTimestamp } from '@/lib/utils';
import { assessmentsService } from '@/services/assessmentsService';
import { issuesService } from '@/services/issuesService';
import { repairsService } from '@/services/repairsService';
import { verificationService } from '@/services/verificationService';
import { useAppState } from '@/state/AppStateContext';
import type {
  AccessibilityIssue,
  AssessmentRecord,
  RepairLifecycleStatus,
  RepairProposal,
  VerificationRun,
} from '@/types/accessibility';

const LIFECYCLE_STEPS: Array<{ status: RepairLifecycleStatus; label: string }> = [
  { status: 'PENDING', label: 'PENDING' },
  { status: 'APPROVED', label: 'APPROVED' },
  { status: 'APPLIED', label: 'APPLIED' },
  { status: 'VERIFICATION_PASSED', label: 'VERIFICATION PASSED' },
];

function proposalStatusTone(status: RepairLifecycleStatus) {
  if (status === 'VERIFICATION_PASSED' || status === 'APPROVED') return 'emerald' as const;
  if (status === 'REJECTED' || status === 'VERIFICATION_FAILED') return 'rose' as const;
  if (status === 'REVISION_REQUESTED') return 'amber' as const;
  return 'indigo' as const;
}

export function RepairWorkspacePage() {
  useDocumentTitle('Repair Workspace');
  const navigate = useNavigate();
  const { activeProjectId, activeAssessmentId } = useAppState();
  const { pushToast } = useToast();

  const [diffMode, setDiffMode] = useState<'split' | 'unified'>('split');
  const [selectedId, setSelectedId] = useState<string>('');
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [revisionDialogOpen, setRevisionDialogOpen] = useState(false);
  const [decisionNote, setDecisionNote] = useState('');
  const [mutating, setMutating] = useState(false);
  const [requestingIssueId, setRequestingIssueId] = useState<string | null>(null);

  const fetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: [] as RepairProposal[] };
    }
    return repairsService.list(activeAssessmentId);
  }, [activeAssessmentId]);
  const proposals = useBackendResource<RepairProposal[]>(fetcher, isArrayEmpty);

  const issuesFetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: [] as AccessibilityIssue[] };
    }
    return issuesService.list({ assessmentId: activeAssessmentId });
  }, [activeAssessmentId]);
  const assessmentIssues = useBackendResource<AccessibilityIssue[]>(issuesFetcher, isArrayEmpty);

  const assessmentDetailFetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: null as AssessmentRecord | null };
    }
    return assessmentsService.getById(activeAssessmentId);
  }, [activeAssessmentId]);
  const activeAssessmentDetail = useBackendResource<AssessmentRecord | null>(
    assessmentDetailFetcher,
    (d) => !d,
  );

  const verificationsFetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: [] as VerificationRun[] };
    }
    return verificationService.listRuns(activeAssessmentId);
  }, [activeAssessmentId]);
  const verificationRuns = useBackendResource<VerificationRun[]>(
    verificationsFetcher,
    isArrayEmpty,
  );

  const selectedProposal = useMemo(() => {
    const items = proposals.data ?? [];
    if (items.length === 0) return null;
    return items.find((p) => p.id === selectedId) ?? items[0];
  }, [proposals.data, selectedId]);

  const handleRequestRepair = async (issueId: string) => {
    setRequestingIssueId(issueId);
    try {
      if (activeAssessmentDetail.data?.sourceType === 'url') {
        const res = await repairsService.suggestFix({ issueId });
        if (!res.ok) {
          pushToast({
            title: 'Suggested fix unavailable',
            description: res.error?.message,
            variant: 'warning',
          });
          return;
        }
        pushToast({
          title: 'Advisory suggested fix ready',
          description: 'Copyable snippet saved for manual application (URL-only mode).',
          variant: 'success',
        });
        await assessmentIssues.reload();
        return;
      }

      const res = await repairsService.requestProposal({ issueId });
      if (!res.ok) {
        pushToast({
          title: 'Repair proposal unavailable',
          description: res.error?.message,
          variant: 'warning',
        });
        return;
      }
      pushToast({
        title: 'Repair proposal generated',
        description: 'Review the proposed diff and safety notes below before approving.',
        variant: 'success',
      });
      await proposals.reload();
      if (res.data?.id) {
        setSelectedId(res.data.id);
      }
    } finally {
      setRequestingIssueId(null);
    }
  };

  const handleApprove = async () => {
    if (!selectedProposal) return;
    setMutating(true);
    try {
      const res = await repairsService.approve(selectedProposal.id);
      if (!res.ok) {
        pushToast({
          title: 'Approval not recorded',
          description: res.error?.message,
          variant: 'error',
        });
        return;
      }
      pushToast({
        title: 'Repair approved',
        description: 'Patch queued for isolated branch application and verification.',
        variant: 'success',
      });
      await proposals.reload();
    } finally {
      setMutating(false);
    }
  };

  const handleRejectConfirm = async () => {
    if (!selectedProposal || !decisionNote.trim()) return;
    setMutating(true);
    try {
      const res = await repairsService.reject(selectedProposal.id, decisionNote.trim());
      if (!res.ok) {
        pushToast({
          title: 'Rejection not recorded',
          description: res.error?.message,
          variant: 'error',
        });
        return;
      }
      setRejectDialogOpen(false);
      setDecisionNote('');
      pushToast({
        title: 'Repair rejected',
        description:
          'Your original source code remains unchanged. This accessibility issue is still unresolved.',
        variant: 'info',
      });
      await proposals.reload();
    } finally {
      setMutating(false);
    }
  };

  const handleRevisionConfirm = async () => {
    if (!selectedProposal || !decisionNote.trim()) return;
    setMutating(true);
    try {
      const res = await repairsService.requestRevision(selectedProposal.id, decisionNote.trim());
      if (!res.ok) {
        pushToast({
          title: 'Revision request failed',
          description: res.error?.message,
          variant: 'error',
        });
        return;
      }
      setRevisionDialogOpen(false);
      setDecisionNote('');
      pushToast({
        title: 'Revision requested',
        description: 'Previous proposal preserved. New diff requested from repair generator.',
        variant: 'info',
      });
      await proposals.reload();
    } finally {
      setMutating(false);
    }
  };

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="Repair Workspace"
        description="Inspect AI-proposed source diffs, side effects, and verification plans. Every code modification requires explicit developer approval."
        badge={<Badge tone="violet">Human-in-the-Loop Gate</Badge>}
        actions={
          <div className="inline-flex rounded-lg border border-slate-800 bg-[#0B1020] p-0.5">
            <button
              type="button"
              onClick={() => setDiffMode('split')}
              aria-pressed={diffMode === 'split'}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                diffMode === 'split' ? 'bg-[#17203A] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
              Split Diff
            </button>
            <button
              type="button"
              onClick={() => setDiffMode('unified')}
              aria-pressed={diffMode === 'unified'}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                diffMode === 'unified' ? 'bg-[#17203A] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Rows2 className="h-3.5 w-3.5" aria-hidden="true" />
              Unified
            </button>
          </div>
        }
      />

      <AssessmentContextBar />

      {(proposals.status === 'not_configured' || proposals.status === 'error') && (
        <BackendNotice
          title="Repair queue service not connected"
          description="AI repair proposals, diff persistence, and immutable developer approval/rejection audit logs are managed by the Express API, Supabase PostgreSQL, and server-side Gemini service."
          integrationTarget="Express (/api/v1/repairs) + Gemini API + Supabase PostgreSQL"
          error={proposals.error}
          onRetry={() => void proposals.reload()}
        />
      )}

      {/* Repair Lifecycle & Issue Selector Bar */}
      <Card>
        <CardContent className="flex flex-col justify-between gap-4 p-4 lg:flex-row lg:items-center">
          <div className="w-full max-w-sm">
            <label htmlFor="repair-issue-selector" className="mb-1.5 block text-xs font-medium text-slate-300">
              Select Proposal / Issue
            </label>
            <Select
              value={selectedProposal?.id ?? 'none'}
              onValueChange={setSelectedId}
              disabled={!proposals.data?.length}
            >
              <SelectTrigger id="repair-issue-selector">
                <SelectValue placeholder="No repair proposals available" />
              </SelectTrigger>
              <SelectContent>
                {proposals.data?.length ? (
                  proposals.data.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.issueTitle ? `${p.issueTitle} (${p.lifecycleStatus})` : `${p.filePath} (${p.lifecycleStatus})`}
                    </SelectItem>
                  ))
                ) : (
                  <SelectItem value="none">No repair proposals loaded</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>

          <div aria-label="Repair lifecycle stages" className="flex flex-wrap items-center gap-2">
            <GitCommitHorizontal className="h-4 w-4 text-indigo-400" aria-hidden="true" />
            {LIFECYCLE_STEPS.map((step, index) => {
              const active = selectedProposal?.lifecycleStatus === step.status;
              return (
                <div key={step.status} className="flex items-center gap-2">
                  <Badge tone={active ? 'indigo' : 'neutral'}>{step.label}</Badge>
                  {index < LIFECYCLE_STEPS.length - 1 && (
                    <span className="text-slate-600" aria-hidden="true">
                      →
                    </span>
                  )}
                </div>
              );
            })}
            {selectedProposal?.lifecycleStatus === 'REJECTED' && (
              <Badge tone="rose">REJECTED</Badge>
            )}
            {selectedProposal?.lifecycleStatus === 'REVISION_REQUESTED' && (
              <Badge tone="amber">REVISION REQUESTED</Badge>
            )}
            {selectedProposal?.lifecycleStatus === 'VERIFICATION_FAILED' && (
              <Badge tone="rose">VERIFICATION FAILED</Badge>
            )}
          </div>
        </CardContent>
      </Card>

      {proposals.status === 'loading' ? (
        <Skeleton className="h-80 w-full" />
      ) : selectedProposal ? (
        <div className="space-y-6">
          {selectedProposal.lifecycleStatus === 'REJECTED' && (
            <div
              role="status"
              className="flex flex-col justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-100 sm:flex-row sm:items-center"
            >
              <div className="space-y-1">
                <p>
                  <strong>Repair rejected.</strong> Your original source code remains unchanged.
                  This accessibility issue is still unresolved. You can request an alternative
                  proposal or leave the issue open.
                </p>
                {selectedProposal.rejectionReason && (
                  <p className="text-rose-200/90">
                    Recorded reason: {selectedProposal.rejectionReason}
                  </p>
                )}
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={mutating}
                onClick={async () => {
                  setMutating(true);
                  try {
                    const res = await repairsService.requestProposal({
                      issueId: selectedProposal.issueId,
                      parentProposalId: selectedProposal.id,
                      guidance: selectedProposal.rejectionReason
                        ? `Previous proposal rejected: ${selectedProposal.rejectionReason}. Propose an alternative implementation.`
                        : 'Propose an alternative accessible implementation.',
                    });
                    if (!res.ok) {
                      pushToast({
                        title: 'Alternative proposal failed',
                        description: res.error?.message,
                        variant: 'warning',
                      });
                      return;
                    }
                    pushToast({
                      title: 'Alternative proposal generated',
                      description: 'Review the new candidate diff below.',
                      variant: 'success',
                    });
                    await proposals.reload();
                  } finally {
                    setMutating(false);
                  }
                }}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Request Alternative Proposal
              </Button>
            </div>
          )}

          <CodeDiffViewer
            filePath={selectedProposal.filePath}
            originalSource={selectedProposal.originalSource}
            proposedSource={selectedProposal.proposedSource}
            mode={diffMode}
          />

          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-violet-300" aria-hidden="true" />
                    Explanation &amp; Improvement
                  </CardTitle>
                  {selectedProposal.aiConfidence !== undefined && (
                    <Badge tone="violet">
                      Confidence: {Math.round(selectedProposal.aiConfidence * 100)}%
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs leading-relaxed text-slate-300">
                <p>{selectedProposal.aiExplanation}</p>
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-3 text-emerald-100">
                  <strong>Expected improvement:</strong> {selectedProposal.expectedImprovement}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-300" aria-hidden="true" />
                  Potential Side Effects
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="list-disc space-y-1.5 pl-4 text-xs text-slate-300">
                  {selectedProposal.potentialSideEffects.map((effect) => (
                    <li key={effect}>{effect}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileCheck2 className="h-4 w-4 text-sky-300" aria-hidden="true" />
                  Verification Plan
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="list-disc space-y-1.5 pl-4 text-xs text-slate-300">
                  {selectedProposal.verificationPlan.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
              <p className="text-xs text-slate-400">
                Approving applies changes only to an isolated working copy or dedicated branch,
                followed by build and verification execution.
              </p>
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  variant="danger"
                  size="sm"
                  disabled={mutating}
                  onClick={() => setRejectDialogOpen(true)}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Reject Repair
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={mutating}
                  onClick={() => setRevisionDialogOpen(true)}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Request Revision
                </Button>
                <Button
                  variant="success"
                  size="sm"
                  loading={mutating}
                  onClick={() => void handleApprove()}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Approve Repair
                </Button>
                {selectedProposal.assessmentSourceType === 'github' &&
                  ['VERIFICATION_PASSED', 'APPLIED'].includes(
                    selectedProposal.lifecycleStatus,
                  ) && (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={mutating}
                      onClick={async () => {
                        setMutating(true);
                        try {
                          const res = await repairsService.applyToBranch(selectedProposal.id);
                          if (!res.ok || !res.data) {
                            pushToast({
                              title: 'Branch apply failed',
                              description: res.error?.message,
                              variant: 'error',
                            });
                            return;
                          }
                          pushToast({
                            title: 'Verified repair applied to branch',
                            description: `Committed patch safely to working branch "${res.data.branchName}".`,
                            variant: 'success',
                          });
                          await proposals.reload();
                        } finally {
                          setMutating(false);
                        }
                      }}
                    >
                      <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                      {selectedProposal.branchName ? 'Update Working Branch' : 'Apply to Branch'}
                    </Button>
                  )}
                {['APPROVED', 'APPLIED', 'VERIFICATION_FAILED'].includes(
                  selectedProposal.lifecycleStatus,
                ) && (
                  <Button
                    size="sm"
                    loading={mutating}
                    onClick={async () => {
                      setMutating(true);
                      try {
                        const res = await verificationService.triggerRun(
                          selectedProposal.assessmentId,
                          selectedProposal.id,
                        );
                        if (!res.ok) {
                          pushToast({
                            title: 'Verification failed to start',
                            description: res.error?.message,
                            variant: 'error',
                          });
                          return;
                        }
                        pushToast({
                          title: 'Verification completed',
                          description: `Outcome: ${res.data?.outcome ?? 'recorded'}`,
                          variant: res.data?.outcome === 'fixed_and_verified' ? 'success' : 'warning',
                        });
                        await Promise.all([proposals.reload(), verificationRuns.reload()]);
                      } finally {
                        setMutating(false);
                      }
                    }}
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Apply in Isolation &amp; Verify
                  </Button>
                )}
                {selectedProposal.assessmentSourceType === 'github' &&
                  selectedProposal.lifecycleStatus === 'VERIFICATION_PASSED' &&
                  !selectedProposal.prUrl && (
                    <Button
                      size="sm"
                      loading={mutating}
                      onClick={async () => {
                        setMutating(true);
                        try {
                          const res = await repairsService.createPullRequest(selectedProposal.id);
                          if (!res.ok || !res.data) {
                            pushToast({
                              title: 'Pull Request creation failed',
                              description: res.error?.message,
                              variant: 'error',
                            });
                            return;
                          }
                          pushToast({
                            title: `Pull Request #${res.data.prNumber} created`,
                            description: `Opened from branch ${res.data.branchName}.`,
                            variant: 'success',
                          });
                          await proposals.reload();
                        } finally {
                          setMutating(false);
                        }
                      }}
                    >
                      <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                      Create Pull Request
                    </Button>
                  )}
                {selectedProposal.prUrl && (
                  <Button variant="secondary" size="sm" asChild>
                    <a href={selectedProposal.prUrl} target="_blank" rel="noreferrer">
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      View PR #{selectedProposal.prNumber ?? ''}
                    </a>
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Verification Evidence & Before/After Delta */}
          {(() => {
            const matchedRun = (verificationRuns.data ?? []).find(
              (r) => r.repairProposalId === selectedProposal.id,
            );
            if (!matchedRun) return null;
            return (
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <FileCheck2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                      Before-and-After Verification Evidence
                    </CardTitle>
                    <Badge
                      tone={
                        matchedRun.outcome === 'fixed_and_verified'
                          ? 'emerald'
                          : matchedRun.outcome === 'partially_fixed'
                            ? 'amber'
                            : 'rose'
                      }
                    >
                      {matchedRun.outcome.replace(/_/g, ' ')}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {matchedRun.checks.map((chk) => (
                    <div
                      key={chk.id}
                      className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100">{chk.name}</span>
                        <Badge
                          tone={
                            chk.status === 'passed'
                              ? 'emerald'
                              : chk.status === 'failed'
                                ? 'rose'
                                : 'neutral'
                          }
                        >
                          {chk.status}
                        </Badge>
                      </div>
                      {chk.beforeSummary && (
                        <p className="mt-1 text-slate-400">
                          <span className="font-medium text-rose-300">Before:</span>{' '}
                          {chk.beforeSummary}
                        </p>
                      )}
                      {chk.afterSummary && (
                        <p className="mt-0.5 text-slate-300">
                          <span className="font-medium text-emerald-300">After:</span>{' '}
                          {chk.afterSummary}
                        </p>
                      )}
                      {chk.evidenceSummary && (
                        <p className="mt-0.5 text-slate-400">{chk.evidenceSummary}</p>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            );
          })()}

          {/* Preserved Proposal History */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <History className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                Preserved Proposal History
              </CardTitle>
              <CardDescription>
                Historical proposals and decisions are never overwritten.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-slate-800 text-xs">
                {(proposals.data ?? []).map((p) => (
                  <li key={p.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="font-mono text-slate-200">{p.filePath}</p>
                      <p className="text-[11px] text-slate-400">
                        {formatRelativeTimestamp(p.createdAt)}
                      </p>
                    </div>
                    <Badge tone={proposalStatusTone(p.lifecycleStatus)}>{p.lifecycleStatus}</Badge>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="space-y-6">
          <EmptyState
            icon={Wrench}
            title={activeAssessmentId ? 'No repair proposals queued for this assessment' : 'No assessment selected'}
            description={
              activeAssessmentId
                ? 'Generate an AI repair proposal from one of the detected assessment issues below (or via Issue Explorer) to inspect diffs and approve/reject changes.'
                : 'Select a project and assessment from the bar above to inspect repair proposals or request new fixes.'
            }
          />

          {activeAssessmentId && (assessmentIssues.data?.length ?? 0) > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>
                  {activeAssessmentDetail.data?.sourceType === 'url'
                    ? 'Suggested Fixes for Live URL Findings (Advisory Only)'
                    : 'Generate Repair Proposal from Detected Issues'}
                </CardTitle>
                <CardDescription>
                  {activeAssessmentDetail.data?.sourceType === 'url'
                    ? 'URL-only assessments cannot apply repository patches directly. Generate copyable HTML/JSX code suggestions and manual application steps below.'
                    : 'Select an accessibility finding from the active assessment to synthesize a patch diff for review.'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="divide-y divide-slate-800/80 text-xs">
                  {(assessmentIssues.data ?? []).map((issue) => (
                    <li key={issue.id} className="space-y-3 py-3">
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={issue.severity === 'critical' ? 'rose' : 'amber'}>
                              {issue.severity}
                            </Badge>
                            <Badge tone="indigo">WCAG {issue.wcagCriterion}</Badge>
                            <span className="font-semibold text-slate-100">{issue.title}</span>
                          </div>
                          <p className="truncate font-mono text-[11px] text-slate-400">
                            {issue.selector}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          loading={requestingIssueId === issue.id}
                          onClick={() => void handleRequestRepair(issue.id)}
                        >
                          <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                          {activeAssessmentDetail.data?.sourceType === 'url'
                            ? issue.evidence?.suggestedFix
                              ? 'Regenerate Suggested Fix'
                              : 'Generate Suggested Fix'
                            : 'Request Repair'}
                        </Button>
                      </div>

                      {issue.evidence?.suggestedFix && (
                        <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                          <div className="flex items-center justify-between gap-2">
                            <Badge tone="amber">Advisory Suggested Fix (Not Verified)</Badge>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                void navigator.clipboard.writeText(
                                  issue.evidence?.suggestedFix?.suggestedCode ?? '',
                                );
                                pushToast({ title: 'Suggested code copied', variant: 'info' });
                              }}
                            >
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              Copy Code
                            </Button>
                          </div>
                          <p className="text-slate-200">{issue.evidence.suggestedFix.summary}</p>
                          <pre className="overflow-x-auto rounded bg-[#0B1020] p-2.5 font-mono text-[11px] text-emerald-200">
                            {issue.evidence.suggestedFix.suggestedCode}
                          </pre>
                          <ol className="list-decimal space-y-0.5 pl-4 text-[11px] text-slate-300">
                            {issue.evidence.suggestedFix.manualSteps.map((st, idx) => (
                              <li key={idx}>{st}</li>
                            ))}
                          </ol>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {activeAssessmentId && !selectedProposal && (
            <div className="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  navigate(
                    activeProjectId && activeAssessmentId
                      ? `/app/issues?projectId=${encodeURIComponent(activeProjectId)}&assessmentId=${encodeURIComponent(activeAssessmentId)}`
                      : '/app/issues',
                  )
                }
              >
                Back to Issue Explorer
              </Button>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>AI Explanation &amp; Impact</CardTitle>
                <CardDescription>
                  Explains why the barrier affects assistive technology users and the expected WCAG
                  delta.
                </CardDescription>
              </CardHeader>
              <CardContent className="text-xs text-slate-400">
                Awaiting repair proposal payload.
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Potential Side Effects</CardTitle>
                <CardDescription>
                  Highlights layout, CSS specificity, keyboard shortcut, or state handler risks.
                </CardDescription>
              </CardHeader>
              <CardContent className="text-xs text-slate-400">
                Awaiting repair proposal payload.
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Developer Decision Policy</CardTitle>
                <CardDescription>
                  Rejecting preserves original source code, stores the decision, and keeps the issue
                  unresolved.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Button variant="success" size="sm" disabled>
                  Approve Repair
                </Button>
                <Button variant="danger" size="sm" disabled>
                  Reject Repair
                </Button>
                <Button variant="secondary" size="sm" disabled>
                  Request Revision
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Reject Dialog */}
      <Dialog open={rejectDialogOpen} onOpenChange={setRejectDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject Repair Proposal</DialogTitle>
            <DialogDescription>
              Your original source code will remain unchanged and this accessibility issue will
              stay unresolved. You can request an alternative proposal afterward.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div>
              <label htmlFor="reject-reason-input" className="mb-1.5 block text-xs font-medium text-slate-200">
                Rejection Reason <span className="text-rose-400">*</span>
              </label>
              <Textarea
                id="reject-reason-input"
                rows={3}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="Explain why this proposed patch should not be applied..."
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setRejectDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                loading={mutating}
                disabled={!decisionNote.trim()}
                onClick={() => void handleRejectConfirm()}
              >
                Confirm Rejection
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Request Revision Dialog */}
      <Dialog open={revisionDialogOpen} onOpenChange={setRevisionDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request Repair Revision</DialogTitle>
            <DialogDescription>
              Preserves the current proposal and sends your feedback to Gemini to synthesize a new
              diff for review.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div>
              <label htmlFor="revision-guidance-input" className="mb-1.5 block text-xs font-medium text-slate-200">
                Revision Guidance <span className="text-rose-400">*</span>
              </label>
              <Textarea
                id="revision-guidance-input"
                rows={3}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="e.g. Use the existing IconButton primitive instead of adding raw ARIA attributes..."
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setRevisionDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                loading={mutating}
                disabled={!decisionNote.trim()}
                onClick={() => void handleRevisionConfirm()}
              >
                Submit Revision Request
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </PageTransition>
  );
}

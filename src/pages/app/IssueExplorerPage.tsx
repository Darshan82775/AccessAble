import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  ListChecks,
  Search,
  ShieldAlert,
  Sparkles,
  Workflow,
  Wrench,
  XCircle,
} from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { AssessmentContextBar } from '@/components/layout/AssessmentContextBar';
import { PageHeader } from '@/components/layout/PageHeader';
import { BackendNotice } from '@/components/ui/BackendNotice';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs';
import { WCAG_REFERENCE_CRITERIA } from '@/config/wcag';
import { isArrayEmpty, useBackendResource } from '@/hooks/useBackendResource';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useToast } from '@/hooks/useToast';
import { cn } from '@/lib/utils';
import { issuesService } from '@/services/issuesService';
import { repairsService } from '@/services/repairsService';
import { useAppState } from '@/state/AppStateContext';
import type {
  AccessibilityIssue,
  InteractionTestRun,
  IssueCategory,
  IssueSeverity,
} from '@/types/accessibility';

export function IssueExplorerPage() {
  useDocumentTitle('Issue Explorer');
  const navigate = useNavigate();
  const { activeProjectId, activeAssessmentId } = useAppState();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<'findings' | 'contracts'>('findings');
  const [severity, setSeverity] = useState<IssueSeverity | 'all'>('all');
  const [wcagCriterion, setWcagCriterion] = useState<string>('all');
  const [category, setCategory] = useState<IssueCategory | 'all'>('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'severity' | 'criterion' | 'detectedAt'>('severity');
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [requestingRepair, setRequestingRepair] = useState(false);

  const fetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: [] as AccessibilityIssue[] };
    }
    return issuesService.list({
      assessmentId: activeAssessmentId,
      severity,
      wcagCriterion,
      category,
      search,
      sortBy,
    });
  }, [activeAssessmentId, severity, wcagCriterion, category, search, sortBy]);

  const issuesResource = useBackendResource<AccessibilityIssue[]>(fetcher, isArrayEmpty);

  const contractRunsFetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: [] as InteractionTestRun[] };
    }
    return issuesService.listInteractionRuns(activeAssessmentId);
  }, [activeAssessmentId]);

  const contractRuns = useBackendResource<InteractionTestRun[]>(
    contractRunsFetcher,
    isArrayEmpty,
  );

  const selectedIssue = useMemo(() => {
    const list = issuesResource.data ?? [];
    if (list.length === 0) return null;
    return list.find((i) => i.id === selectedIssueId) ?? list[0];
  }, [issuesResource.data, selectedIssueId]);

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="Issue Explorer"
        description="Inspect prioritised accessibility barriers, DOM and source evidence, executable interaction contract runs, human impact, and resolution status."
      />

      <AssessmentContextBar />

      {(issuesResource.status === 'not_configured' || issuesResource.status === 'error') && (
        <BackendNotice
          title="Issue store not connected"
          description="Accessibility issues populated by axe-core, Playwright, and executable interaction contracts are stored in Supabase and queried via the Express API."
          integrationTarget="Express (/api/v1/issues) + axe-core + Playwright"
          error={issuesResource.error}
          onRetry={() => void issuesResource.reload()}
        />
      )}

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'findings' | 'contracts')}>
        <TabsList>
          <TabsTrigger value="findings">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            Accessibility Findings ({issuesResource.data?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="contracts">
            <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
            Interaction Contracts ({contractRuns.data?.length ?? 0})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="findings" className="space-y-6">
          {/* Filter & Sort Controls */}
          <Card>
            <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
              <div className="relative lg:col-span-2">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search selector, title, or DOM evidence..."
                  aria-label="Search accessibility issues"
                  className="pl-9"
                />
              </div>

              <Select value={severity} onValueChange={(v) => setSeverity(v as typeof severity)}>
                <SelectTrigger aria-label="Filter by severity">
                  <SelectValue placeholder="Severity" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Severities</SelectItem>
                  <SelectItem value="critical">Critical</SelectItem>
                  <SelectItem value="serious">Serious</SelectItem>
                  <SelectItem value="moderate">Moderate</SelectItem>
                  <SelectItem value="minor">Minor</SelectItem>
                </SelectContent>
              </Select>

              <Select value={wcagCriterion} onValueChange={setWcagCriterion}>
                <SelectTrigger aria-label="Filter by WCAG criterion">
                  <SelectValue placeholder="WCAG Criterion" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All WCAG Criteria</SelectItem>
                  {WCAG_REFERENCE_CRITERIA.map((c) => (
                    <SelectItem key={c.code} value={c.code}>
                      {c.code} — {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="grid grid-cols-2 gap-2">
                <Select value={category} onValueChange={(v) => setCategory(v as typeof category)}>
                  <SelectTrigger aria-label="Filter by category">
                    <SelectValue placeholder="Category" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Categories</SelectItem>
                    <SelectItem value="semantics">Semantics</SelectItem>
                    <SelectItem value="keyboard">Keyboard</SelectItem>
                    <SelectItem value="contrast">Contrast</SelectItem>
                    <SelectItem value="forms">Forms</SelectItem>
                    <SelectItem value="aria">ARIA</SelectItem>
                    <SelectItem value="media">Media</SelectItem>
                    <SelectItem value="structure">Structure</SelectItem>
                  </SelectContent>
                </Select>

                <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
                  <SelectTrigger aria-label="Sort issues">
                    <SelectValue placeholder="Sort" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="severity">Sort: Priority / Severity</SelectItem>
                    <SelectItem value="criterion">Sort: WCAG</SelectItem>
                    <SelectItem value="detectedAt">Sort: Recent</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          {/* Master-Detail Explorer */}
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <Card className="h-full">
                <CardHeader>
                  <CardTitle>Prioritised Findings Queue</CardTitle>
                  <CardDescription>
                    Ranked by severity, user impact, critical-task blocking, frequency, and confidence.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {issuesResource.status === 'loading' ? (
                    <div className="space-y-2.5">
                      <Skeleton className="h-16 w-full" />
                      <Skeleton className="h-16 w-full" />
                      <Skeleton className="h-16 w-full" />
                    </div>
                  ) : issuesResource.status === 'ready' && issuesResource.data?.length ? (
                    <ul className="space-y-2">
                      {issuesResource.data.map((issue) => (
                        <li key={issue.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedIssueId(issue.id)}
                            className={cn(
                              'w-full rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-indigo-400',
                              selectedIssue?.id === issue.id
                                ? 'border-indigo-500/50 bg-[#17203A]'
                                : 'border-slate-800 bg-[#060913]/60 hover:border-slate-700',
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <Badge tone={issue.severity === 'critical' ? 'rose' : 'amber'}>
                                  {issue.severity}
                                </Badge>
                                {issue.origin === 'interaction_contract' && (
                                  <Badge tone="violet">Contract</Badge>
                                )}
                                {issue.blocksCriticalTask && (
                                  <Badge tone="rose">Blocks Key Task</Badge>
                                )}
                              </div>
                              <span className="font-mono text-[11px] text-slate-400">
                                WCAG {issue.wcagCriterion}
                              </span>
                            </div>
                            <p className="mt-2 text-xs font-semibold text-slate-100">{issue.title}</p>
                            <p className="mt-1 truncate font-mono text-[11px] text-slate-400">
                              {issue.selector}
                            </p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <EmptyState
                      icon={AlertTriangle}
                      title={activeAssessmentId ? 'No matching WCAG issues found' : 'No assessment selected'}
                      description={
                        activeAssessmentId
                          ? 'This assessment produced 0 rule violations for the current filters. Try clearing filters or running against a page with barriers.'
                          : 'Select a project and assessment from the selector bar above or launch a new assessment.'
                      }
                    />
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="lg:col-span-7">
              <Card className="h-full">
                <CardHeader className="flex flex-row items-start justify-between gap-3">
                  <div>
                    <CardTitle>Issue Details, Prioritisation &amp; Evidence</CardTitle>
                    <CardDescription>
                      Affected element selector, source location, priority rationale, and human impact.
                    </CardDescription>
                  </div>
                  {selectedIssue && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={explaining}
                        onClick={async () => {
                          setExplaining(true);
                          try {
                            const res = await issuesService.explainIssue(selectedIssue.id);
                            if (!res.ok) {
                              pushToast({
                                title: 'AI explanation unavailable',
                                description: res.error?.message,
                                variant: 'warning',
                              });
                              return;
                            }
                            pushToast({
                              title: 'AI insight generated',
                              description: 'Saved to AI Insights for review.',
                              variant: 'success',
                            });
                          } finally {
                            setExplaining(false);
                          }
                        }}
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        Explain with Gemini
                      </Button>
                      <Button
                        size="sm"
                        loading={requestingRepair}
                        onClick={async () => {
                          setRequestingRepair(true);
                          try {
                            const res = await repairsService.requestProposal({
                              issueId: selectedIssue.id,
                            });
                            if (!res.ok) {
                              pushToast({
                                title: 'Repair proposal unavailable',
                                description: res.error?.message,
                                variant: 'warning',
                              });
                              return;
                            }
                            pushToast({
                              title: 'Repair proposal ready',
                              description: 'Review the proposed diff in Repair Workspace.',
                              variant: 'success',
                            });
                            const repairQuery = activeProjectId && activeAssessmentId
                              ? `?projectId=${encodeURIComponent(activeProjectId)}&assessmentId=${encodeURIComponent(activeAssessmentId)}`
                              : '';
                            navigate(`/app/repairs${repairQuery}`);
                          } finally {
                            setRequestingRepair(false);
                          }
                        }}
                      >
                        <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                        Request Repair
                      </Button>
                    </div>
                  )}
                </CardHeader>
                <CardContent>
                  {selectedIssue ? (
                    <div className="space-y-5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="rose">{selectedIssue.severity}</Badge>
                        <Badge tone="indigo">
                          WCAG {selectedIssue.wcagCriterion} ({selectedIssue.wcagLevel})
                        </Badge>
                        <Badge tone="neutral">{selectedIssue.resolutionStatus}</Badge>
                        {selectedIssue.priorityScore !== undefined && (
                          <Badge tone="electric">Priority Score: {selectedIssue.priorityScore}</Badge>
                        )}
                      </div>

                      <div>
                        <h3 className="text-base font-semibold text-white">{selectedIssue.title}</h3>
                        <p className="mt-2 text-xs leading-relaxed text-slate-300">
                          {selectedIssue.humanImpactSummary}
                        </p>
                      </div>

                      <div className="rounded-xl border border-slate-800 bg-[#060913]/80 p-4">
                        <p className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                          <ListChecks className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                          Why This Issue Received Its Priority
                        </p>
                        <div className="mt-2 grid gap-2 text-[11px] text-slate-300 sm:grid-cols-3">
                          <div>
                            Task blocking:{' '}
                            <span className="font-semibold text-white">
                              {selectedIssue.blocksCriticalTask ? 'Yes' : 'No'}
                            </span>
                          </div>
                          <div>
                            Occurrences:{' '}
                            <span className="font-semibold text-white">
                              {selectedIssue.frequencyCount ?? 1}
                            </span>
                          </div>
                          <div>
                            Finding confidence:{' '}
                            <span className="font-semibold text-white">
                              {selectedIssue.findingConfidence !== undefined
                                ? `${Math.round(selectedIssue.findingConfidence * 100)}%`
                                : 'Deterministic'}
                            </span>
                          </div>
                        </div>
                        {selectedIssue.priorityRationale?.length ? (
                          <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-400">
                            {selectedIssue.priorityRationale.map((r) => (
                              <li key={r}>{r}</li>
                            ))}
                          </ul>
                        ) : null}
                      </div>

                      <div className="rounded-xl border border-slate-800 bg-[#060913] p-4">
                        <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-300">
                          <span className="flex items-center gap-2">
                            <Code2 className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                            Affected Element &amp; DOM Evidence
                          </span>
                          {selectedIssue.filePath && (
                            <span className="font-mono text-[11px] text-slate-400">
                              {selectedIssue.filePath}
                              {selectedIssue.lineNumber ? `:${selectedIssue.lineNumber}` : ''}
                            </span>
                          )}
                        </div>
                        <p className="mt-2 font-mono text-[11px] text-sky-300">
                          {selectedIssue.selector}
                        </p>
                        <pre className="mt-2 overflow-x-auto rounded-lg bg-[#0B1020] p-3 font-mono text-xs text-slate-200">
                          {selectedIssue.domSnippet}
                        </pre>
                      </div>
                    </div>
                  ) : (
                    <EmptyState
                      icon={ShieldAlert}
                      title="Issue details panel ready"
                      description="Select an issue from a completed assessment to inspect its DOM snippet, source location, priority rationale, human barrier explanation, and resolution status."
                    />
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="contracts">
          {contractRuns.status === 'loading' ? (
            <Skeleton className="h-52 w-full" />
          ) : contractRuns.data?.length ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {contractRuns.data.map((run) => (
                <Card key={run.id}>
                  <CardHeader>
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle>{run.contract?.name ?? 'Interaction Contract'}</CardTitle>
                      <Badge
                        tone={
                          run.status === 'pass'
                            ? 'emerald'
                            : run.status === 'fail'
                              ? 'rose'
                              : 'amber'
                        }
                      >
                        {run.status}
                      </Badge>
                    </div>
                    <CardDescription>{run.observedBehavior}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    {run.contract && (
                      <div className="space-y-1 rounded-lg border border-slate-800 bg-[#060913]/80 p-3 text-[11px] text-slate-300">
                        <p>
                          <strong>Initial state:</strong> {run.contract.initialState}
                        </p>
                        <p>
                          <strong>Action:</strong> {run.contract.userAction}
                        </p>
                        <p>
                          <strong>Expected focus:</strong> {run.contract.expectedFocus}
                        </p>
                        <p>
                          <strong>Expected feedback:</strong> {run.contract.expectedFeedback}
                        </p>
                      </div>
                    )}

                    {run.evidence?.steps?.length ? (
                      <ul className="space-y-1.5">
                        {run.evidence.steps.map((s) => (
                          <li
                            key={s.step}
                            className="flex items-start gap-2 rounded border border-slate-800/80 px-2.5 py-1.5"
                          >
                            {s.passed ? (
                              <CheckCircle2
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400"
                                aria-hidden="true"
                              />
                            ) : (
                              <XCircle
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400"
                                aria-hidden="true"
                              />
                            )}
                            <div>
                              <p className="font-medium text-slate-200">{s.step}</p>
                              <p className="text-[11px] text-slate-400">{s.detail}</p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={Workflow}
              title="No interaction contract runs recorded yet"
              description="Run an assessment on a target URL or project archive to execute Playwright modal, dropdown, disclosure, dynamic status, and form validation contracts."
            />
          )}
        </TabsContent>
      </Tabs>
    </PageTransition>
  );
}

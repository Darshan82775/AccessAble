import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Copy,
  ListChecks,
  Search,
  ShieldAlert,
  Sparkles,
  Workflow,
  Wrench,
  XCircle,
} from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { ScanCoverageCard } from '@/components/ScanCoverageCard';
import {
  getVisionFilterCss,
  VISION_MODE_OPTIONS,
  type VisionSimulationMode,
} from '@/components/VisionSimulatorFilters';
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
import { assessmentsService } from '@/services/assessmentsService';
import { fetchProtectedAssetBlobUrl } from '@/services/apiClient';
import { issuesService } from '@/services/issuesService';
import { repairsService } from '@/services/repairsService';
import { useAppState } from '@/state/AppStateContext';
import type {
  AccessibilityIssue,
  AssessmentRecord,
  HumanAccessibilityFeedback,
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
  const [discoveringControls, setDiscoveringControls] = useState(false);
  const [discoveredControls, setDiscoveredControls] = useState<
    Array<{
      selector: string;
      tag: string;
      role: string;
      accessibleName: string;
      componentTypeGuess: InteractionTestRun['contract'] extends { componentType: infer C } ? C : string;
    }>
  >([]);
  const [customContractName, setCustomContractName] = useState('Interactive Menu / Control Test');
  const [customComponentType, setCustomComponentType] = useState<
    'modal_dialog' | 'dropdown_menu' | 'dynamic_form' | 'expandable_section' | 'interactive_button' | 'navigation_menu' | 'dynamic_status_message'
  >('interactive_button');
  const [customSelector, setCustomSelector] = useState('');
  const [customAction, setCustomAction] = useState<'keyboard_activate' | 'click' | 'escape'>(
    'keyboard_activate',
  );
  const [customExpectedBehavior, setCustomExpectedBehavior] = useState(
    'Control receives keyboard focus cleanly and activates expected UI/ARIA state change',
  );
  const [customTargetSelector, setCustomTargetSelector] = useState('');
  const [runningCustomContract, setRunningCustomContract] = useState(false);

  // Sections 3 & 4 research capabilities state
  const [explainLanguage, setExplainLanguage] = useState<'en' | 'kn' | 'hi'>('en');
  const [visionMode, setVisionMode] = useState<VisionSimulationMode>('normal');
  const [altTextDraft, setAltTextDraft] = useState('');
  const [suggestingAltText, setSuggestingAltText] = useState(false);
  const [contrastFgInput, setContrastFgInput] = useState('#64748B');
  const [contrastBgInput, setContrastBgInput] = useState('#FFFFFF');
  const [suggestingContrast, setSuggestingContrast] = useState(false);
  const [journeyName, setJourneyName] = useState('Keyboard Examination-Fee / Checkout Journey');
  const [journeyStepsText, setJourneyStepsText] = useState(
    'Open action trigger | button | keyboard_activate | Focus moves to main content',
  );
  const [runningJourney, setRunningJourney] = useState(false);
  const [feedbackAtGroup, setFeedbackAtGroup] = useState('Screen Reader (NVDA/JAWS/VoiceOver)');
  const [feedbackOutcome, setFeedbackOutcome] = useState<
    'completed_easily' | 'completed_with_difficulty' | 'blocked'
  >('completed_with_difficulty');
  const [feedbackSeverity, setFeedbackSeverity] = useState<IssueSeverity>('serious');
  const [feedbackPageStep, setFeedbackPageStep] = useState('/');
  const [feedbackNotes, setFeedbackNotes] = useState('');
  const [feedbackConsent, setFeedbackConsent] = useState(false);
  const [submittingFeedback, setSubmittingFeedback] = useState(false);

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

  const feedbackFetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: [] as HumanAccessibilityFeedback[] };
    }
    return issuesService.listHumanFeedback(activeAssessmentId);
  }, [activeAssessmentId]);

  const humanFeedbackResource = useBackendResource<HumanAccessibilityFeedback[]>(
    feedbackFetcher,
    isArrayEmpty,
  );

  const assessmentDetailFetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: null as AssessmentRecord | null };
    }
    return assessmentsService.getById(activeAssessmentId) as ReturnType<
      typeof assessmentsService.getById
    > &
      Promise<{ data?: AssessmentRecord | null }>;
  }, [activeAssessmentId]);

  const activeAssessmentResource = useBackendResource<AssessmentRecord | null>(
    assessmentDetailFetcher,
    (d) => !d,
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

      {activeAssessmentResource.data?.scanCoverage && (
        <ScanCoverageCard
          coverage={activeAssessmentResource.data.scanCoverage}
          frameworkDetected={activeAssessmentResource.data.frameworkDetected}
          issueCount={activeAssessmentResource.data.issueCount ?? issuesResource.data?.length ?? 0}
        />
      )}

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
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        value={explainLanguage}
                        onValueChange={(v) => setExplainLanguage(v as 'en' | 'kn' | 'hi')}
                      >
                        <SelectTrigger aria-label="Explanation language" className="h-8 w-36 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="en">English (AI)</SelectItem>
                          <SelectItem value="kn">ಕನ್ನಡ (Kannada)</SelectItem>
                          <SelectItem value="hi">हिन्दी (Hindi)</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={explaining}
                        onClick={async () => {
                          setExplaining(true);
                          try {
                            const res = await issuesService.explainIssue(
                              selectedIssue.id,
                              explainLanguage,
                            );
                            if (!res.ok) {
                              pushToast({
                                title: 'AI explanation unavailable',
                                description: res.error?.message,
                                variant: 'warning',
                              });
                              return;
                            }
                            pushToast({
                              title: `AI insight generated (${explainLanguage.toUpperCase()})`,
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
                            const isUrlOnly =
                              activeAssessmentResource.data?.sourceType === 'url';
                            if (isUrlOnly) {
                              const res = await repairsService.suggestFix({
                                issueId: selectedIssue.id,
                              });
                              if (!res.ok || !res.data) {
                                pushToast({
                                  title: 'Suggested fix unavailable',
                                  description: res.error?.message,
                                  variant: 'warning',
                                });
                                return;
                              }
                              pushToast({
                                title: 'Advisory suggested fix ready',
                                description:
                                  'Review the copyable snippet and manual instructions below. Source repo write access is unavailable for URL-only scans.',
                                variant: 'success',
                              });
                              await issuesResource.reload();
                              return;
                            }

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
                            const repairQuery =
                              activeProjectId && activeAssessmentId
                                ? `?projectId=${encodeURIComponent(activeProjectId)}&assessmentId=${encodeURIComponent(activeAssessmentId)}`
                                : '';
                            navigate(`/app/repairs${repairQuery}`);
                          } finally {
                            setRequestingRepair(false);
                          }
                        }}
                      >
                        <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                        {activeAssessmentResource.data?.sourceType === 'url'
                          ? 'Generate Suggested Fix'
                          : 'Request Repair'}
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

                      <ScreenshotEvidenceBlock
                        evidence={selectedIssue.evidence}
                        selector={selectedIssue.selector}
                        visionMode={visionMode}
                        onVisionModeChange={setVisionMode}
                      />

                      {/* Section 4A: Standards Cross-Walk Reference (WCAG vs GIGW 3.0 & IS 17802) */}
                      {selectedIssue.standardsMapping && (
                        <div className="space-y-2 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-4 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone="indigo">WCAG &amp; Indian Standards Reference</Badge>
                            <span className="font-mono text-[11px] text-slate-300">
                              WCAG {selectedIssue.standardsMapping.wcagCriterion}
                            </span>
                            {selectedIssue.standardsMapping.isExactClauseVerified === false && (
                              <Badge tone="amber">General Reference (Unverified Clause)</Badge>
                            )}
                          </div>
                          <p className="text-slate-200">
                            <strong>{selectedIssue.standardsMapping.gigw3Clause}:</strong>{' '}
                            {selectedIssue.standardsMapping.gigw3Section}
                          </p>
                          <p className="text-slate-300">
                            <strong>{selectedIssue.standardsMapping.is17802Clause}</strong> —{' '}
                            {selectedIssue.standardsMapping.is17802Standard}
                          </p>
                          <p className="text-[11px] text-amber-300/90">
                            {selectedIssue.standardsMapping.mappingBasis}
                          </p>
                        </div>
                      )}

                      {/* Section 3.4: AI Alt-Text Suggestion + Human Approval */}
                      {(selectedIssue.category === 'media' ||
                        selectedIssue.ruleId?.includes('image-alt')) && (
                        <div className="space-y-2.5 rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Badge tone="electric">AI Alt-Text Proposal (Human Approval Required)</Badge>
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={suggestingAltText}
                              onClick={async () => {
                                setSuggestingAltText(true);
                                try {
                                  const res = await issuesService.suggestAltText(selectedIssue.id);
                                  if (!res.ok || !res.data) {
                                    pushToast({
                                      title: 'Alt-text suggestion failed',
                                      description: res.error?.message,
                                      variant: 'warning',
                                    });
                                    return;
                                  }
                                  setAltTextDraft(res.data.suggestedAltText);
                                  await issuesResource.reload();
                                } finally {
                                  setSuggestingAltText(false);
                                }
                              }}
                            >
                              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                              Suggest Alt-Text
                            </Button>
                          </div>
                          {selectedIssue.evidence?.altTextProposal && (
                            <div className="space-y-2">
                              <p className="text-slate-300">
                                {selectedIssue.evidence.altTextProposal.rationale}
                              </p>
                              <div className="flex gap-2">
                                <Input
                                  value={
                                    altTextDraft ||
                                    selectedIssue.evidence.altTextProposal.suggestedAltText
                                  }
                                  onChange={(e) => setAltTextDraft(e.target.value)}
                                  aria-label="Edit or approve alt text"
                                />
                                <Button
                                  variant="success"
                                  size="sm"
                                  onClick={async () => {
                                    const textToApprove =
                                      altTextDraft ||
                                      selectedIssue.evidence?.altTextProposal?.suggestedAltText ||
                                      '';
                                    const res = await issuesService.approveAltText(
                                      selectedIssue.id,
                                      textToApprove,
                                    );
                                    if (res.ok) {
                                      pushToast({
                                        title: 'Alt-text approved and recorded',
                                        variant: 'success',
                                      });
                                      await issuesResource.reload();
                                    }
                                  }}
                                >
                                  Approve Alt-Text
                                </Button>
                              </div>
                            </div>
                          )}
                          {selectedIssue.evidence?.approvedAltText && (
                            <p className="text-[11px] text-emerald-300">
                              Human-Approved Alt Text:{' '}
                              <code>&quot;{selectedIssue.evidence.approvedAltText.approvedAltText}&quot;</code>
                            </p>
                          )}
                        </div>
                      )}

                      {/* Section 3.5: Contrast Correction Suggestion + Human Approval */}
                      {(selectedIssue.category === 'contrast' ||
                        selectedIssue.ruleId?.includes('contrast')) && (
                        <div className="space-y-2.5 rounded-xl border border-violet-500/30 bg-violet-500/5 p-4 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Badge tone="violet">WCAG Contrast Correction (Human Approval Required)</Badge>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-3">
                            <Input
                              value={contrastFgInput}
                              onChange={(e) => setContrastFgInput(e.target.value)}
                              aria-label="Foreground hex color"
                              placeholder="#64748B"
                            />
                            <Input
                              value={contrastBgInput}
                              onChange={(e) => setContrastBgInput(e.target.value)}
                              aria-label="Background hex color"
                              placeholder="#FFFFFF"
                            />
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={suggestingContrast}
                              onClick={async () => {
                                setSuggestingContrast(true);
                                try {
                                  const res = await issuesService.suggestContrastFix(
                                    selectedIssue.id,
                                    {
                                      foregroundColor: contrastFgInput,
                                      backgroundColor: contrastBgInput,
                                      minRatio: 4.5,
                                    },
                                  );
                                  if (res.ok) await issuesResource.reload();
                                } finally {
                                  setSuggestingContrast(false);
                                }
                              }}
                            >
                              Compute Compliant Pair
                            </Button>
                          </div>
                          {selectedIssue.evidence?.contrastSuggestion && (
                            <div className="space-y-2 rounded bg-[#0B1020] p-3">
                              <p className="text-slate-200">
                                Current: {selectedIssue.evidence.contrastSuggestion.currentForegroundHex} ({selectedIssue.evidence.contrastSuggestion.currentRatio}:1) → Suggested:{' '}
                                <strong>{selectedIssue.evidence.contrastSuggestion.suggestedForegroundHex}</strong> on {selectedIssue.evidence.contrastSuggestion.suggestedBackgroundHex} (<strong>{selectedIssue.evidence.contrastSuggestion.suggestedRatio}:1</strong>)
                              </p>
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className="rounded px-3 py-1 font-mono text-xs"
                                  style={{
                                    color: selectedIssue.evidence.contrastSuggestion.suggestedForegroundHex,
                                    backgroundColor:
                                      selectedIssue.evidence.contrastSuggestion.suggestedBackgroundHex,
                                  }}
                                >
                                  Compliant Sample Aa
                                </span>
                                <Button
                                  variant="success"
                                  size="sm"
                                  onClick={async () => {
                                    const s = selectedIssue.evidence?.contrastSuggestion;
                                    if (!s) return;
                                    const res = await issuesService.approveContrastFix(
                                      selectedIssue.id,
                                      {
                                        foregroundHex: s.suggestedForegroundHex,
                                        backgroundHex: s.suggestedBackgroundHex,
                                        ratio: s.suggestedRatio,
                                      },
                                    );
                                    if (res.ok) {
                                      pushToast({
                                        title: 'Contrast pair approved',
                                        variant: 'success',
                                      });
                                      await issuesResource.reload();
                                    }
                                  }}
                                >
                                  Approve Contrast Fix
                                </Button>
                              </div>
                            </div>
                          )}
                          {selectedIssue.evidence?.approvedContrastFix && (
                            <p className="text-[11px] text-emerald-300">
                              Human-Approved Palette: {selectedIssue.evidence.approvedContrastFix.foregroundHex} on {selectedIssue.evidence.approvedContrastFix.backgroundHex} ({selectedIssue.evidence.approvedContrastFix.ratio}:1)
                            </p>
                          )}
                        </div>
                      )}

                      {selectedIssue.evidence?.affectedElements &&
                        selectedIssue.evidence.affectedElements.length > 1 && (
                          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs">
                            <p className="font-medium text-slate-200">
                              Merged Affected Elements ({selectedIssue.evidence.affectedElements.length})
                            </p>
                            <ul className="mt-2 max-h-40 space-y-1.5 overflow-y-auto font-mono text-[11px] text-slate-400">
                              {selectedIssue.evidence.affectedElements.map((el, idx) => (
                                <li key={idx} className="rounded bg-[#0B1020] px-2.5 py-1.5">
                                  <span className="text-sky-300">{el.selector}</span>
                                  {el.filePath && (
                                    <span className="ml-2 text-slate-500">
                                      ({el.filePath}
                                      {el.lineNumber ? `:${el.lineNumber}` : ''})
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                      {selectedIssue.evidence?.suggestedFix && (
                        <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Badge tone="amber">Advisory Suggested Fix (URL-Only)</Badge>
                              <span className="text-[11px] text-slate-400">
                                Not automatically applied or verified in repository
                              </span>
                            </div>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                void navigator.clipboard.writeText(
                                  selectedIssue.evidence?.suggestedFix?.suggestedCode ?? '',
                                );
                                pushToast({
                                  title: 'Suggested code copied',
                                  variant: 'info',
                                });
                              }}
                            >
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              Copy Code
                            </Button>
                          </div>
                          <p className="text-slate-200">
                            {selectedIssue.evidence.suggestedFix.summary}
                          </p>
                          <pre className="overflow-x-auto rounded-lg bg-[#0B1020] p-3 font-mono text-xs text-emerald-200">
                            {selectedIssue.evidence.suggestedFix.suggestedCode}
                          </pre>
                          <div>
                            <p className="font-semibold text-slate-200">
                              Manual Application Instructions
                            </p>
                            <ol className="mt-1 list-decimal space-y-1 pl-4 text-slate-300">
                              {selectedIssue.evidence.suggestedFix.manualSteps.map((step, idx) => (
                                <li key={idx}>{step}</li>
                              ))}
                            </ol>
                          </div>
                        </div>
                      )}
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

        <TabsContent value="contracts" className="space-y-6">
          {activeAssessmentId && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm">User-Directed Playwright Interaction Tester</CardTitle>
                    <CardDescription className="text-xs">
                      Discover interactive controls on the rendered target or enter any CSS selector,
                      define expected keyboard/state behaviour, and execute real Playwright checks.
                    </CardDescription>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={discoveringControls}
                    onClick={async () => {
                      setDiscoveringControls(true);
                      try {
                        const res = await issuesService.discoverInteractiveElements(activeAssessmentId);
                        if (!res.ok || !res.data) {
                          pushToast({
                            title: 'Element discovery unavailable',
                            description: res.error?.message,
                            variant: 'warning',
                          });
                          return;
                        }
                        setDiscoveredControls(res.data.elements);
                        pushToast({
                          title: `Discovered ${res.data.elements.length} visible controls`,
                          description: 'Click any control chip below to prefill its selector.',
                          variant: 'info',
                        });
                      } finally {
                        setDiscoveringControls(false);
                      }
                    }}
                  >
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                    Discover Controls on Page
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                {discoveredControls.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-slate-300">
                      Detected Interactive Elements (click to select):
                    </p>
                    <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                      {discoveredControls.map((ctrl) => (
                        <button
                          key={ctrl.selector}
                          type="button"
                          onClick={() => {
                            setCustomSelector(ctrl.selector);
                            setCustomContractName(
                              `${ctrl.role}: ${ctrl.accessibleName}`.slice(0, 60),
                            );
                            if (
                              ctrl.componentTypeGuess === 'modal_dialog' ||
                              ctrl.componentTypeGuess === 'dropdown_menu' ||
                              ctrl.componentTypeGuess === 'dynamic_form' ||
                              ctrl.componentTypeGuess === 'expandable_section' ||
                              ctrl.componentTypeGuess === 'interactive_button' ||
                              ctrl.componentTypeGuess === 'navigation_menu' ||
                              ctrl.componentTypeGuess === 'dynamic_status_message'
                            ) {
                              setCustomComponentType(ctrl.componentTypeGuess);
                            }
                          }}
                          className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-left text-[11px] text-slate-200 hover:border-indigo-400 hover:bg-indigo-500/10"
                        >
                          <span className="font-semibold text-indigo-300">{ctrl.role}</span>{' '}
                          <span>{ctrl.accessibleName}</span>{' '}
                          <span className="font-mono text-[10px] text-slate-400">
                            ({ctrl.selector})
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label htmlFor="interact-name" className="mb-1 block text-[11px] text-slate-300">
                      Test Name
                    </label>
                    <Input
                      id="interact-name"
                      value={customContractName}
                      onChange={(e) => setCustomContractName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="interact-selector" className="mb-1 block text-[11px] text-slate-300">
                      Target CSS Selector
                    </label>
                    <Input
                      id="interact-selector"
                      value={customSelector}
                      onChange={(e) => setCustomSelector(e.target.value)}
                      placeholder='e.g. button[aria-label="Open Menu"]'
                    />
                  </div>
                  <div>
                    <label htmlFor="interact-type" className="mb-1 block text-[11px] text-slate-300">
                      Component Type
                    </label>
                    <Select
                      value={customComponentType}
                      onValueChange={(v) => setCustomComponentType(v as typeof customComponentType)}
                    >
                      <SelectTrigger id="interact-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="interactive_button">Interactive Button</SelectItem>
                        <SelectItem value="dropdown_menu">Dropdown / Select Menu</SelectItem>
                        <SelectItem value="modal_dialog">Modal / Dialog</SelectItem>
                        <SelectItem value="expandable_section">Expandable / Accordion</SelectItem>
                        <SelectItem value="dynamic_form">Dynamic Form / Input</SelectItem>
                        <SelectItem value="navigation_menu">Navigation Menu / Link</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <label htmlFor="interact-action" className="mb-1 block text-[11px] text-slate-300">
                      Interaction Action
                    </label>
                    <Select
                      value={customAction}
                      onValueChange={(v) => setCustomAction(v as typeof customAction)}
                    >
                      <SelectTrigger id="interact-action">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="keyboard_activate">Focus + Enter / Space</SelectItem>
                        <SelectItem value="click">Pointer Click</SelectItem>
                        <SelectItem value="escape">Escape Key Dismiss</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="interact-expected" className="mb-1 block text-[11px] text-slate-300">
                      Expected Interaction Behaviour
                    </label>
                    <Input
                      id="interact-expected"
                      value={customExpectedBehavior}
                      onChange={(e) => setCustomExpectedBehavior(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="interact-target-sel" className="mb-1 block text-[11px] text-slate-300">
                      Optional Revealed Element Selector
                    </label>
                    <Input
                      id="interact-target-sel"
                      value={customTargetSelector}
                      onChange={(e) => setCustomTargetSelector(e.target.value)}
                      placeholder='e.g. [role="dialog"], #nav-drawer'
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button
                    size="sm"
                    loading={runningCustomContract}
                    disabled={!customSelector.trim() || !customExpectedBehavior.trim()}
                    onClick={async () => {
                      setRunningCustomContract(true);
                      try {
                        const res = await issuesService.runInteractionTest(activeAssessmentId, {
                          name: customContractName.trim() || 'User-Directed Interaction Test',
                          componentType: customComponentType,
                          selector: customSelector.trim(),
                          action: customAction,
                          expectedBehavior: customExpectedBehavior.trim(),
                          expectedTargetSelector: customTargetSelector.trim() || undefined,
                        });
                        if (!res.ok || !res.data) {
                          pushToast({
                            title: 'Interaction test failed to execute',
                            description: res.error?.message,
                            variant: 'warning',
                          });
                          return;
                        }
                        pushToast({
                          title: `Interaction Test: ${res.data.status.toUpperCase()}`,
                          description: res.data.observedBehavior,
                          variant:
                            res.data.status === 'pass'
                              ? 'success'
                              : res.data.status === 'fail'
                                ? 'error'
                                : 'info',
                        });
                        await contractRuns.reload();
                      } finally {
                        setRunningCustomContract(false);
                      }
                    }}
                  >
                    <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
                    Run Live Playwright Test
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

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

          {/* Section 4C & 4D: User-Journey Accessibility Testing + Consent-Gated Human Feedback */}
          {activeAssessmentId && (
            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Multi-Step User-Journey Accessibility Test</CardTitle>
                  <CardDescription className="text-xs">
                    Define critical keyboard journeys (one step per line:{' '}
                    <code>Description | Selector | Action | Expected</code>) and run live Playwright checks.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <Input
                    value={journeyName}
                    onChange={(e) => setJourneyName(e.target.value)}
                    aria-label="User journey name"
                  />
                  <textarea
                    rows={4}
                    value={journeyStepsText}
                    onChange={(e) => setJourneyStepsText(e.target.value)}
                    aria-label="User journey steps"
                    className="w-full rounded-lg border border-slate-800 bg-[#0B1020] p-2.5 font-mono text-[11px] text-slate-200"
                  />
                  <p className="text-[11px] text-amber-300/90">
                    Disclaimer: Automated keyboard journeys do not represent lived experience by real users with disabilities.
                  </p>
                  <Button
                    size="sm"
                    loading={runningJourney}
                    onClick={async () => {
                      const steps = journeyStepsText
                        .split('\n')
                        .map((line) => line.trim())
                        .filter(Boolean)
                        .map((line) => {
                          const [stepDescription, selector, actionRaw, expectedBehavior, expectedSelector] =
                            line.split('|').map((s) => s.trim());
                          const action = (
                            actionRaw === 'click' ||
                            actionRaw === 'type' ||
                            actionRaw === 'press_escape'
                              ? actionRaw
                              : 'keyboard_activate'
                          ) as 'keyboard_activate' | 'click' | 'type' | 'press_escape';
                          return {
                            stepDescription: stepDescription || 'Execute step',
                            selector: selector || 'a, button',
                            action,
                            expectedBehavior: expectedBehavior || 'Focus and state update cleanly',
                            expectedSelector: expectedSelector || undefined,
                          };
                        });
                      if (steps.length === 0) return;
                      setRunningJourney(true);
                      try {
                        const res = await issuesService.runUserJourney(activeAssessmentId, {
                          journeyName: journeyName.trim() || 'Keyboard User Journey',
                          steps,
                        });
                        if (!res.ok || !res.data) {
                          pushToast({
                            title: 'User journey test failed',
                            description: res.error?.message,
                            variant: 'warning',
                          });
                          return;
                        }
                        pushToast({
                          title: `User Journey: ${res.data.status.toUpperCase()}`,
                          description: res.data.observedBehavior,
                          variant: res.data.status === 'pass' ? 'success' : 'warning',
                        });
                        await contractRuns.reload();
                      } finally {
                        setRunningJourney(false);
                      }
                    }}
                  >
                    Run User Journey in Playwright
                  </Button>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Human Disability Feedback (Consent-Gated, No PII)</CardTitle>
                  <CardDescription className="text-xs">
                    Record anonymized usability feedback from persons with disabilities alongside automated scan evidence.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Select value={feedbackAtGroup} onValueChange={setFeedbackAtGroup}>
                      <SelectTrigger aria-label="Assistive technology group">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Screen Reader (NVDA/JAWS/VoiceOver)">
                          Screen Reader (NVDA/JAWS/VoiceOver)
                        </SelectItem>
                        <SelectItem value="Keyboard-Only / Switch Device">
                          Keyboard-Only / Switch Device
                        </SelectItem>
                        <SelectItem value="Low Vision / Magnifier">Low Vision / Magnifier</SelectItem>
                        <SelectItem value="Cognitive / Neurodivergent">
                          Cognitive / Neurodivergent
                        </SelectItem>
                        <SelectItem value="Motor Impairment / Voice Input">
                          Motor Impairment / Voice Input
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={feedbackOutcome}
                      onValueChange={(v) => setFeedbackOutcome(v as typeof feedbackOutcome)}
                    >
                      <SelectTrigger aria-label="Task outcome">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="completed_easily">Completed Easily</SelectItem>
                        <SelectItem value="completed_with_difficulty">
                          Completed with Difficulty
                        </SelectItem>
                        <SelectItem value="blocked">Task Blocked</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input
                      value={feedbackPageStep}
                      onChange={(e) => setFeedbackPageStep(e.target.value)}
                      placeholder="Page or workflow step (e.g. /checkout)"
                      aria-label="Page or workflow step"
                    />
                    <Select
                      value={feedbackSeverity}
                      onValueChange={(v) => setFeedbackSeverity(v as IssueSeverity)}
                    >
                      <SelectTrigger aria-label="Perceived barrier severity">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="critical">Critical Barrier</SelectItem>
                        <SelectItem value="serious">Serious Barrier</SelectItem>
                        <SelectItem value="moderate">Moderate Barrier</SelectItem>
                        <SelectItem value="minor">Minor Friction</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <textarea
                    rows={2}
                    value={feedbackNotes}
                    onChange={(e) => setFeedbackNotes(e.target.value)}
                    placeholder="Describe barrier experienced (do not enter names, emails, or PII)..."
                    aria-label="Participant feedback notes"
                    className="w-full rounded-lg border border-slate-800 bg-[#0B1020] p-2.5 text-xs text-slate-200"
                  />
                  <label className="flex items-start gap-2 text-[11px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={feedbackConsent}
                      onChange={(e) => setFeedbackConsent(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 accent-indigo-500"
                    />
                    <span>
                      I confirm informed participant consent has been obtained and no personally identifying information (PII) is included.
                    </span>
                  </label>
                  <Button
                    size="sm"
                    loading={submittingFeedback}
                    disabled={!feedbackConsent || feedbackNotes.trim().length < 5}
                    onClick={async () => {
                      setSubmittingFeedback(true);
                      try {
                        const res = await issuesService.submitHumanFeedback(activeAssessmentId, {
                          consentConfirmed: true,
                          assistiveTechGroup: feedbackAtGroup,
                          taskOutcome: feedbackOutcome,
                          barrierSeverity: feedbackSeverity,
                          pageOrStep: feedbackPageStep.trim() || '/',
                          feedbackNotes: feedbackNotes.trim(),
                        });
                        if (!res.ok) {
                          pushToast({
                            title: 'Feedback submission failed',
                            description: res.error?.message,
                            variant: 'error',
                          });
                          return;
                        }
                        setFeedbackNotes('');
                        setFeedbackConsent(false);
                        pushToast({ title: 'Human usability feedback saved', variant: 'success' });
                        await humanFeedbackResource.reload();
                      } finally {
                        setSubmittingFeedback(false);
                      }
                    }}
                  >
                    Record Anonymized Feedback
                  </Button>

                  {humanFeedbackResource.data && humanFeedbackResource.data.length > 0 && (
                    <ul className="divide-y divide-slate-800 pt-2">
                      {humanFeedbackResource.data.slice(0, 5).map((fb) => (
                        <li key={fb.id} className="py-2 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-200">
                              {fb.assistiveTechGroup}
                            </span>
                            <Badge
                              tone={
                                fb.taskOutcome === 'blocked'
                                  ? 'rose'
                                  : fb.taskOutcome === 'completed_with_difficulty'
                                    ? 'amber'
                                    : 'emerald'
                              }
                            >
                              {fb.taskOutcome.replace(/_/g, ' ')}
                            </Badge>
                          </div>
                          <p className="mt-0.5 text-slate-300">{fb.feedbackNotes}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </PageTransition>
  );
}

function ScreenshotEvidenceBlock({
  evidence,
  selector,
  visionMode,
  onVisionModeChange,
}: {
  evidence: AccessibilityIssue['evidence'];
  selector: string;
  visionMode: VisionSimulationMode;
  onVisionModeChange: (mode: VisionSimulationMode) => void;
}) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const apiPath = evidence?.screenshot?.apiPath;
  const legacyDataUrl =
    typeof evidence?.screenshotDataUrl === 'string' &&
    evidence.screenshotDataUrl.startsWith('data:image/jpeg;base64,')
      ? evidence.screenshotDataUrl
      : null;

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    if (!apiPath) {
      setResolvedUrl(legacyDataUrl);
      return;
    }
    setResolvedUrl(null);
    void fetchProtectedAssetBlobUrl(apiPath).then((url) => {
      if (!active) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      objectUrl = url;
      setResolvedUrl(url ?? legacyDataUrl);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [apiPath, legacyDataUrl]);

  if (!resolvedUrl) {
    if (evidence?.screenshotReason) {
      return (
        <div className="rounded-xl border border-slate-800 bg-[#060913]/60 px-3 py-2 text-[11px] text-slate-400">
          <strong className="text-slate-300">Screenshot Evidence:</strong> {evidence.screenshotReason}
        </div>
      );
    }
    return null;
  }

  return (
    <div className="space-y-3 rounded-xl border border-rose-500/30 bg-[#060913]/80 p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium text-rose-200">
              Highlighted Element Screenshot Evidence
            </p>
            {evidence?.screenshot?.stage && (
              <Badge tone="neutral">{evidence.screenshot.stage.replace(/_/g, ' ')}</Badge>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Captured by Playwright; simulate colour-blindness or low-vision impact below.
          </p>
        </div>
        <Select
          value={visionMode}
          onValueChange={(v) => onVisionModeChange(v as VisionSimulationMode)}
        >
          <SelectTrigger aria-label="Vision simulation filter" className="h-8 w-52 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VISION_MODE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <img
        src={resolvedUrl}
        alt={`Highlighted accessibility violation for ${selector}`}
        style={{ filter: getVisionFilterCss(visionMode) }}
        className="max-h-72 w-full rounded-lg border border-slate-800 object-contain transition-all"
      />
    </div>
  );
}

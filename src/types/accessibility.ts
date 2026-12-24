export type AssessmentSourceType = 'url' | 'archive' | 'github';

export type AssessmentStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'inconclusive';

export type IssueSeverity = 'critical' | 'serious' | 'moderate' | 'minor';

export type IssueCategory =
  | 'semantics'
  | 'keyboard'
  | 'contrast'
  | 'forms'
  | 'aria'
  | 'media'
  | 'structure';

export type IssueResolutionStatus =
  | 'open'
  | 'repair_proposed'
  | 'repair_approved'
  | 'repair_rejected'
  | 'verified_resolved';

export type RepairLifecycleStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'REVISION_REQUESTED'
  | 'APPLIED'
  | 'VERIFICATION_PASSED'
  | 'VERIFICATION_FAILED';

export type VerificationStatus =
  | 'not_run'
  | 'running'
  | 'passed'
  | 'failed'
  | 'inconclusive'
  | 'blocked';

export type VerificationOutcome =
  | 'fixed_and_verified'
  | 'partially_fixed'
  | 'unresolved'
  | 'verification_failed'
  | 'regression_detected'
  | 'inconclusive';

export type FindingOrigin =
  | 'deterministic_axe'
  | 'deterministic_playwright'
  | 'interaction_contract'
  | 'ai_hypothesis';

export interface ProjectSummary {
  id: string;
  name: string;
  sourceType: AssessmentSourceType;
  targetUrl?: string;
  repositorySlug?: string;
  defaultBranch?: string;
  framework?: string;
  assessmentCount?: number;
  latestAssessmentId?: string;
  latestAssessmentStatus?: AssessmentStatus;
  latestIssueCount?: number;
  lastAssessedAt?: string;
  createdAt: string;
  updatedAt: string;
  assessments?: AssessmentRecord[];
}

export interface AffectedElementEvidence {
  selector: string;
  domSnippet: string;
  pageUrl?: string | null;
  filePath?: string | null;
  lineNumber?: number | null;
  failureSummary?: string;
}

export interface SuggestedFixGuidance {
  summary: string;
  language: string;
  originalSnippet: string;
  suggestedCode: string;
  manualSteps: string[];
  caveats: string[];
  modelName?: string;
  generatedAt: string;
  isAdvisoryOnly: true;
}

export interface ScanCoverageTelemetry {
  repositorySlug?: string;
  branch?: string;
  archiveLabel?: string;
  filesDiscovered: number;
  filesScanned: number;
  filesSkippedCount: number;
  filesSkipped: Array<{ path: string; reason: string }>;
  scannedFiles: string[];
  pagesDiscovered: number;
  pagesScanned: number;
  rulesExecuted: string[];
  elementsInspected: number;
  completionStatus: 'complete' | 'partial_static_source' | 'no_issues_found';
  limitations: string[];
  pagesSkipped?: Array<{ url: string; reason: string }>;
  failedPages?: Array<{ url: string; error: string }>;
  pageResults?: Array<{
    url: string;
    pageTitle: string;
    issuesCount: number;
    elementsInspected: number;
  }>;
  modeCapabilities?: Array<{
    capability: string;
    status: 'executed' | 'partial' | 'unsupported' | 'not_run' | 'advisory_only';
    detail: string;
  }>;
}

export interface KeyboardInteractionRecord {
  tabSequence: Array<{
    step: number;
    selector: string;
    tag: string;
    role: string;
    name: string;
    focusVisible: boolean;
    visibleBox: boolean;
    trapped: boolean;
  }>;
  shiftTabVerified: boolean;
  keyboardTrapsDetected: number;
  hiddenFocusableCount: number;
  missingFocusIndicatorCount: number;
  escapeTested: boolean;
  escapeRestoredFocus: boolean;
}

export interface AssessmentRecord {
  id: string;
  projectId: string;
  projectName: string;
  projectReused?: boolean;
  sourceType: AssessmentSourceType;
  targetLabel: string;
  repositorySlug?: string;
  branch?: string;
  commitSha?: string;
  wcagLevel: '2.1-AA' | '2.2-AA' | '2.2-AAA';
  status: AssessmentStatus;
  frameworkDetected?: string;
  issueCount?: number;
  insightCount?: number;
  errorMessage?: string;
  createdAt: string;
  completedAt?: string;
  axeVersion?: string;
  playwrightVersion?: string;
  issueCountBySeverity?: Record<IssueSeverity, number>;
  scanCoverage?: ScanCoverageTelemetry;
  keyboardAudit?: KeyboardInteractionRecord;
  keyboardAuditStatus?: 'completed' | 'partial' | 'unsupported_source_only' | 'not_run';
}

export interface IndianStandardsMapping {
  wcagCriterion: string;
  gigw3Clause: string;
  gigw3Section: string;
  is17802Clause: string;
  is17802Standard: string;
  mappingBasis: string;
  isExactClauseVerified?: boolean;
  verificationStatusLabel?: string;
}

export interface AccessibilityIssue {
  id: string;
  assessmentId: string;
  projectId: string;
  ruleId?: string;
  title: string;
  severity: IssueSeverity;
  priorityScore?: number;
  priorityRationale?: string[];
  blocksCriticalTask?: boolean;
  frequencyCount?: number;
  findingConfidence?: number;
  category: IssueCategory;
  wcagCriterion: string;
  wcagLevel: 'A' | 'AA' | 'AAA';
  origin: FindingOrigin;
  resolutionStatus: IssueResolutionStatus;
  selector: string;
  domSnippet: string;
  pageUrl?: string;
  filePath?: string;
  lineNumber?: number;
  humanImpactSummary: string;
  affectedUserGroups: string[];
  standardsMapping?: IndianStandardsMapping;
  detectedAt: string;
  evidence?: {
    affectedElements?: AffectedElementEvidence[];
    mergedCount?: number;
    normalizedKey?: string;
    suggestedFix?: SuggestedFixGuidance;
    screenshot?: {
      storagePath: string;
      apiPath: string;
      filename: string;
      assessmentId: string;
      stage:
        | 'original_assessment'
        | 'issue_highlighted'
        | 'pre_repair_baseline'
        | 'post_repair_verification';
      byteSize: number;
      mimeType: 'image/jpeg';
      pageUrl?: string;
      selector?: string;
      capturedAt: string;
    };
    screenshotReason?: string;
    screenshotDataUrl?: string;
    altTextProposal?: {
      suggestedAltText: string;
      isDecorativeCandidate: boolean;
      rationale: string;
      caveats: string[];
      modelName?: string;
    };
    approvedAltText?: {
      approvedAltText: string;
      approvedAt: string;
    };
    contrastSuggestion?: {
      currentForegroundHex: string;
      currentBackgroundHex: string;
      currentRatio: number;
      suggestedForegroundHex: string;
      suggestedBackgroundHex: string;
      suggestedRatio: number;
      targetStandard: string;
      cssSnippet: string;
    };
    approvedContrastFix?: {
      foregroundHex: string;
      backgroundHex: string;
      ratio: number;
      approvedAt: string;
    };
    [key: string]: unknown;
  };
}

export interface InteractionContract {
  id: string;
  componentType:
    | 'modal_dialog'
    | 'dropdown_menu'
    | 'dynamic_form'
    | 'expandable_section'
    | 'interactive_button'
    | 'navigation_menu'
    | 'dynamic_status_message';
  name: string;
  initialState: string;
  userAction: string;
  expectedTransition: string;
  expectedFocus: string;
  expectedFeedback: string;
}

export interface InteractionTestRun {
  id: string;
  assessmentId: string;
  contractId: string;
  issueId?: string;
  status: 'pass' | 'fail' | 'inconclusive';
  observedBehavior: string;
  evidence?: {
    selector?: string;
    steps: Array<{ step: string; passed: boolean; detail: string }>;
  };
  executedAt: string;
  contract?: InteractionContract;
}

export interface AIInsightRecord {
  id: string;
  issueId: string;
  assessmentId: string;
  projectId?: string;
  ruleId?: string;
  issueTitle?: string;
  issueSeverity?: IssueSeverity;
  wcagCriterion?: string;
  selector?: string;
  modelName: string;
  confidenceScore: number; // 0 to 1, always presented as heuristic AI estimate
  isDeterministicFinding: false;
  barrierExplanation: string;
  affectedUserNeeds?: string[];
  recommendedApproach: string;
  caveats: string[];
  generatedAt: string;
  mergedOccurrenceCount?: number;
  affectedSelectors?: string[];
  supportingEvidenceRefs?: Array<Record<string, unknown>>;
}

export interface ScreenReaderNode {
  id: string;
  role: string;
  accessibleName: string | null;
  description: string | null;
  states: Record<string, string | boolean>;
  headingLevel?: number;
  landmarkType?: string;
  liveRegion?: 'off' | 'polite' | 'assertive';
  focusable: boolean;
  tabIndex?: number;
  selector: string;
  children: ScreenReaderNode[];
}

export interface ScreenReaderSnapshot {
  assessmentId: string;
  status?: 'ready' | 'pending' | 'disabled' | 'failed';
  assessmentStatus?: AssessmentStatus;
  includeScreenReaderSnapshot?: boolean;
  legacyEmptyTree?: boolean;
  capturedAt: string | null;
  pageUrl: string;
  errorMessage?: string | null;
  tree: ScreenReaderNode[];
  landmarks: Array<{ role: string; label: string | null; selector: string }>;
  headings: Array<{ level: number; text: string; selector: string }>;
  focusOrder: Array<{ order: number; role: string; name: string | null; selector: string }>;
  liveRegions: Array<{ mode: 'polite' | 'assertive'; selector: string; currentText: string }>;
}

export interface RepairDecisionRecord {
  id: string;
  proposalId: string;
  decision: 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
  reasonOrGuidance: string;
  createdAt: string;
}

export interface RepairProposal {
  id: string;
  issueId: string;
  assessmentId: string;
  assessmentSourceType?: AssessmentSourceType;
  repositorySlug?: string;
  baseBranch?: string;
  issueTitle?: string;
  issueSeverity?: IssueSeverity;
  wcagCriterion?: string;
  selector?: string;
  parentProposalId?: string;
  filePath: string;
  language: string;
  lifecycleStatus: RepairLifecycleStatus;
  branchName?: string;
  prNumber?: number;
  prUrl?: string;
  prStatus?: 'none' | 'draft' | 'open' | 'merged' | 'closed';
  originalSource: string;
  proposedSource: string;
  aiExplanation: string;
  expectedImprovement: string;
  potentialSideEffects: string[];
  verificationPlan: string[];
  aiConfidence?: number;
  rejectionReason?: string;
  revisionPrompt?: string;
  decidedBy?: string;
  decidedAt?: string;
  createdAt: string;
}

export interface VerificationCheckResult {
  id: string;
  suite:
    | 'project_build'
    | 'axe_core'
    | 'keyboard_navigation'
    | 'interaction_contracts'
    | 'semantic_screen_reader'
    | 'functional_regression';
  name: string;
  status: VerificationStatus;
  executedAt?: string;
  durationMs?: number;
  evidenceSummary?: string;
  failureDetails?: string;
  beforeSummary?: string;
  afterSummary?: string;
  beforeScreenshot?: {
    storagePath: string;
    apiPath: string;
    filename: string;
    assessmentId: string;
    stage: string;
  };
  afterScreenshot?: {
    storagePath: string;
    apiPath: string;
    filename: string;
    assessmentId: string;
    stage: string;
  };
  screenshotUnavailableReason?: string;
}

export interface VerificationRun {
  id: string;
  assessmentId: string;
  repairProposalId?: string;
  buildStatus: VerificationStatus;
  outcome: VerificationOutcome;
  overallStatus: VerificationStatus;
  startedAt: string;
  completedAt?: string;
  checks: VerificationCheckResult[];
}

export interface AssessmentComparison {
  baselineAssessmentId: string;
  currentAssessmentId: string;
  resolvedIssues: AccessibilityIssue[];
  persistentIssues: AccessibilityIssue[];
  newlyIntroducedIssues: AccessibilityIssue[];
}

export interface GitHubBranchSummary {
  name: string;
  protected: boolean;
  commitSha: string;
}

export interface GitHubRepositoryItem {
  id: string;
  fullName: string;
  name?: string;
  owner?: string;
  defaultBranch: string;
  private: boolean;
  permissions?: { pull?: boolean; push?: boolean; admin?: boolean };
  updatedAt?: string;
  lastSyncedAt?: string;
  openPullRequestUrl?: string;
  prStatus?: 'none' | 'draft' | 'open' | 'merged' | 'closed';
}

export interface GitHubConnectionState {
  configured?: boolean;
  connected: boolean;
  status?: 'active' | 'suspended' | 'revoked' | 'disconnected' | 'not_configured';
  installationId?: string;
  accountLogin?: string;
  accountType?: 'User' | 'Organization';
  repositorySelection?: 'all' | 'selected';
  permissions?: Record<string, string>;
  callbackUrl?: string;
  setupUrl?: string;
  manageRepositoriesUrl?: string;
  repositories: GitHubRepositoryItem[];
  totalCount?: number;
  page?: number;
  perPage?: number;
  hasMore?: boolean;
}

export interface ActivityEvent {
  id: string;
  type: 'assessment' | 'repair_decision' | 'verification' | 'github' | 'auth';
  summary: string;
  actor: string;
  timestamp: string;
}

export interface WorkspaceOverviewData {
  projectsCount: number;
  assessmentsCount: number;
  pendingRepairApprovals: number;
  verifiedRepairsCount: number;
  recentAssessments: AssessmentRecord[];
  recentActivity: ActivityEvent[];
  trends?: Array<{
    assessmentId: string;
    projectId: string;
    projectName: string;
    targetLabel: string;
    date: string;
    issueCount: number;
    criticalCount: number;
    seriousCount: number;
  }>;
}

export interface ResearchEvaluationMetrics {
  generatedAt: string;
  dataSourceNote: string;
  counts: {
    projectsCount: number;
    assessmentsTotal: number;
    assessmentsCompleted: number;
    issuesRawStored: number;
    issuesNormalizedUnique: number;
    duplicateIssuesMergedPct: number;
    aiInsightsStored: number;
    aiInsightsUniqueSignatures: number;
    duplicateInsightsReducedPct: number;
    repairProposalsTotal: number;
    repairDecisionsApproved: number;
    repairDecisionsRejected: number;
    repairAcceptanceRatePct: number | null;
    verificationRunsTotal: number;
    verificationPassedCount: number;
    verificationSuccessRatePct: number | null;
    regressionsIntroducedCount: number;
    falsePositiveCount: number;
    falsePositiveRatePct: number | null;
    keyboardFailuresDetected: number;
    screenReaderAvgTreeNodes: number | null;
    pagesScannedTotal: number;
    avgAssessmentDurationMs: number | null;
  };
  beforeAfterComparisons: Array<{
    projectId: string;
    projectName: string;
    baselineAssessmentId: string;
    latestAssessmentId: string;
    baselineIssuesCount: number;
    latestIssuesCount: number;
    resolvedCount: number;
    netReductionPct: number;
  }>;
}

export interface HumanAccessibilityFeedback {
  id: string;
  assistiveTechGroup: string;
  taskOutcome: 'completed_easily' | 'completed_with_difficulty' | 'blocked';
  barrierSeverity: IssueSeverity;
  pageOrStep: string;
  feedbackNotes: string;
  consentConfirmed: boolean;
  piiStored: boolean;
  createdAt: string;
}

export interface ScanScheduleRecord {
  id: string;
  eventId: string;
  projectId: string;
  projectName: string;
  targetUrl: string;
  wcagLevel: '2.1-AA' | '2.2-AA' | '2.2-AAA';
  frequency: 'daily' | 'weekly';
  alertEmail?: string;
  lastRunAt?: string;
  executionMode?: 'manual_trigger_only';
  automaticSchedulingActive?: boolean;
  emailAlertsOperational?: boolean;
  createdAt: string;
}

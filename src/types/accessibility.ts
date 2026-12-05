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

export type VerificationStatus = 'not_run' | 'running' | 'passed' | 'failed';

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
  detectedAt: string;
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
}

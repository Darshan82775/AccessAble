import { apiRequest } from './apiClient';
import type { ApiResponse } from '@/types/api';
import type {
  AccessibilityIssue,
  AIInsightRecord,
  HumanAccessibilityFeedback,
  InteractionContract,
  InteractionTestRun,
  IssueCategory,
  IssueSeverity,
} from '@/types/accessibility';

export interface IssueQueryParams {
  assessmentId?: string;
  severity?: IssueSeverity | 'all';
  wcagCriterion?: string;
  category?: IssueCategory | 'all';
  search?: string;
  sortBy?: 'severity' | 'criterion' | 'detectedAt';
}

export const issuesService = {
  list(params: IssueQueryParams = {}): Promise<ApiResponse<AccessibilityIssue[]>> {
    const searchParams = new URLSearchParams();
    if (params.assessmentId) searchParams.set('assessmentId', params.assessmentId);
    if (params.severity && params.severity !== 'all') searchParams.set('severity', params.severity);
    if (params.wcagCriterion && params.wcagCriterion !== 'all') {
      searchParams.set('wcagCriterion', params.wcagCriterion);
    }
    if (params.category && params.category !== 'all') searchParams.set('category', params.category);
    if (params.search?.trim()) searchParams.set('search', params.search.trim());
    if (params.sortBy) searchParams.set('sortBy', params.sortBy);
    const qs = searchParams.toString();
    return apiRequest<AccessibilityIssue[]>(`/api/v1/issues${qs ? `?${qs}` : ''}`);
  },

  listAIInsights(assessmentId?: string): Promise<ApiResponse<AIInsightRecord[]>> {
    const qs = assessmentId ? `?assessmentId=${encodeURIComponent(assessmentId)}` : '';
    return apiRequest<AIInsightRecord[]>(`/api/v1/insights${qs}`);
  },

  explainIssue(
    issueId: string,
    language: 'en' | 'kn' | 'hi' = 'en',
  ): Promise<ApiResponse<AIInsightRecord>> {
    return apiRequest<AIInsightRecord>(`/api/v1/issues/${encodeURIComponent(issueId)}/explain`, {
      method: 'POST',
      body: { language },
    });
  },

  suggestAltText(issueId: string, guidance?: string) {
    return apiRequest<{
      suggestedAltText: string;
      isDecorativeCandidate: boolean;
      rationale: string;
      caveats: string[];
    }>(`/api/v1/issues/${encodeURIComponent(issueId)}/alt-text`, {
      method: 'POST',
      body: guidance ? { guidance } : {},
    });
  },

  approveAltText(issueId: string, approvedAltText: string) {
    return apiRequest<{ approvedAltText: string; approvedAt: string }>(
      `/api/v1/issues/${encodeURIComponent(issueId)}/alt-text/approve`,
      { method: 'POST', body: { approvedAltText } },
    );
  },

  suggestContrastFix(
    issueId: string,
    payload: { foregroundColor?: string; backgroundColor?: string; minRatio?: number } = {},
  ) {
    return apiRequest<{
      currentForegroundHex: string;
      currentBackgroundHex: string;
      currentRatio: number;
      suggestedForegroundHex: string;
      suggestedBackgroundHex: string;
      suggestedRatio: number;
      targetStandard: string;
      cssSnippet: string;
    }>(`/api/v1/issues/${encodeURIComponent(issueId)}/contrast-fix`, {
      method: 'POST',
      body: payload,
    });
  },

  approveContrastFix(
    issueId: string,
    payload: { foregroundHex: string; backgroundHex: string; ratio: number },
  ) {
    return apiRequest(`/api/v1/issues/${encodeURIComponent(issueId)}/contrast-fix/approve`, {
      method: 'POST',
      body: payload,
    });
  },

  runUserJourney(
    assessmentId: string,
    payload: {
      journeyName: string;
      steps: Array<{
        stepDescription: string;
        selector: string;
        action: 'keyboard_activate' | 'click' | 'type' | 'press_escape';
        inputText?: string;
        expectedBehavior: string;
        expectedSelector?: string;
      }>;
    },
  ) {
    return apiRequest<{
      id: string;
      journeyName: string;
      status: 'pass' | 'fail' | 'inconclusive';
      observedBehavior: string;
      stepResults: Array<{
        stepNumber: number;
        stepDescription: string;
        expectedBehavior: string;
        actualBehavior: string;
        accessibilityBarriers: string[];
        status: 'pass' | 'fail' | 'inconclusive';
      }>;
      disclaimer: string;
    }>(`/api/v1/assessments/${encodeURIComponent(assessmentId)}/user-journeys`, {
      method: 'POST',
      body: payload,
    });
  },

  listHumanFeedback(assessmentId: string): Promise<ApiResponse<HumanAccessibilityFeedback[]>> {
    return apiRequest<HumanAccessibilityFeedback[]>(
      `/api/v1/assessments/${encodeURIComponent(assessmentId)}/human-feedback`,
    );
  },

  submitHumanFeedback(
    assessmentId: string,
    payload: {
      consentConfirmed: true;
      assistiveTechGroup: string;
      taskOutcome: 'completed_easily' | 'completed_with_difficulty' | 'blocked';
      barrierSeverity: IssueSeverity;
      pageOrStep: string;
      feedbackNotes: string;
    },
  ): Promise<ApiResponse<HumanAccessibilityFeedback>> {
    return apiRequest<HumanAccessibilityFeedback>(
      `/api/v1/assessments/${encodeURIComponent(assessmentId)}/human-feedback`,
      { method: 'POST', body: payload },
    );
  },

  listInteractionContracts(): Promise<ApiResponse<InteractionContract[]>> {
    return apiRequest<InteractionContract[]>('/api/v1/interaction-contracts');
  },

  listInteractionRuns(assessmentId: string): Promise<ApiResponse<InteractionTestRun[]>> {
    return apiRequest<InteractionTestRun[]>(
      `/api/v1/assessments/${encodeURIComponent(assessmentId)}/interaction-runs`,
    );
  },

  discoverInteractiveElements(assessmentId: string): Promise<
    ApiResponse<{
      pageUrl: string;
      elements: Array<{
        selector: string;
        tag: string;
        role: string;
        accessibleName: string;
        componentTypeGuess: InteractionContract['componentType'];
        visible: boolean;
      }>;
    }>
  > {
    return apiRequest(
      `/api/v1/assessments/${encodeURIComponent(assessmentId)}/interactive-elements`,
      { method: 'POST' },
    );
  },

  runInteractionTest(
    assessmentId: string,
    payload: {
      name: string;
      componentType: InteractionContract['componentType'];
      selector: string;
      action: 'keyboard_activate' | 'click' | 'escape';
      expectedBehavior: string;
      expectedTargetSelector?: string;
    },
  ): Promise<ApiResponse<InteractionTestRun>> {
    return apiRequest<InteractionTestRun>(
      `/api/v1/assessments/${encodeURIComponent(assessmentId)}/interaction-tests`,
      { method: 'POST', body: payload },
    );
  },
};

import { apiRequest } from './apiClient';
import type { ApiResponse } from '@/types/api';
import type {
  AccessibilityIssue,
  AIInsightRecord,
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

  explainIssue(issueId: string): Promise<ApiResponse<AIInsightRecord>> {
    return apiRequest<AIInsightRecord>(`/api/v1/issues/${encodeURIComponent(issueId)}/explain`, {
      method: 'POST',
    });
  },

  listInteractionContracts(): Promise<ApiResponse<InteractionContract[]>> {
    return apiRequest<InteractionContract[]>('/api/v1/interaction-contracts');
  },

  listInteractionRuns(assessmentId: string): Promise<ApiResponse<InteractionTestRun[]>> {
    return apiRequest<InteractionTestRun[]>(
      `/api/v1/assessments/${encodeURIComponent(assessmentId)}/interaction-runs`,
    );
  },
};

import { apiRequest } from './apiClient';
import type { ApiResponse } from '@/types/api';
import type { RepairProposal, ScreenReaderSnapshot } from '@/types/accessibility';

export const screenReaderService = {
  getSnapshot(assessmentId: string): Promise<ApiResponse<ScreenReaderSnapshot>> {
    return apiRequest<ScreenReaderSnapshot>(
      `/api/v1/assessments/${encodeURIComponent(assessmentId)}/screen-reader-snapshot`,
    );
  },
};

export const repairsService = {
  list(assessmentId?: string): Promise<ApiResponse<RepairProposal[]>> {
    const qs = assessmentId ? `?assessmentId=${encodeURIComponent(assessmentId)}` : '';
    return apiRequest<RepairProposal[]>(`/api/v1/repairs${qs}`);
  },

  requestProposal(payload: {
    issueId: string;
    parentProposalId?: string;
    guidance?: string;
  }): Promise<ApiResponse<RepairProposal>> {
    return apiRequest<RepairProposal>('/api/v1/repairs/request', {
      method: 'POST',
      body: payload,
    });
  },

  approve(proposalId: string): Promise<ApiResponse<RepairProposal>> {
    return apiRequest<RepairProposal>(
      `/api/v1/repairs/${encodeURIComponent(proposalId)}/approve`,
      { method: 'POST' },
    );
  },

  reject(proposalId: string, reason: string): Promise<ApiResponse<RepairProposal>> {
    return apiRequest<RepairProposal>(
      `/api/v1/repairs/${encodeURIComponent(proposalId)}/reject`,
      { method: 'POST', body: { reason } },
    );
  },

  requestRevision(proposalId: string, guidance: string): Promise<ApiResponse<RepairProposal>> {
    return apiRequest<RepairProposal>(
      `/api/v1/repairs/${encodeURIComponent(proposalId)}/request-revision`,
      { method: 'POST', body: { guidance } },
    );
  },

  createPullRequest(proposalId: string): Promise<
    ApiResponse<{
      branchName: string;
      prNumber: number;
      prUrl: string;
      prStatus: string;
    }>
  > {
    return apiRequest(
      `/api/v1/repairs/${encodeURIComponent(proposalId)}/pull-request`,
      { method: 'POST' },
    );
  },
};

import { apiRequest } from './apiClient';
import type { ApiResponse } from '@/types/api';
import type { AssessmentRecord, AssessmentSourceType } from '@/types/accessibility';

export interface CreateUrlAssessmentPayload {
  sourceType: 'url';
  projectId?: string;
  projectName: string;
  targetUrl: string;
  wcagLevel: '2.1-AA' | '2.2-AA' | '2.2-AAA';
  includeKeyboardAudit: boolean;
  includeScreenReaderSnapshot: boolean;
  viewportPreset: 'desktop' | 'mobile' | 'both';
}

export interface CreateGitHubAssessmentPayload {
  sourceType: 'github';
  projectId?: string;
  projectName: string;
  repositorySlug: string;
  branch: string;
  wcagLevel: '2.1-AA' | '2.2-AA' | '2.2-AAA';
  includeKeyboardAudit: boolean;
  includeScreenReaderSnapshot: boolean;
}

export type CreateAssessmentPayload =
  | CreateUrlAssessmentPayload
  | CreateGitHubAssessmentPayload;

export interface AssessmentDeletionResult {
  deletedAssessmentId: string;
  projectId: string;
  remainingLatestAssessmentId: string | null;
  deletedStorageObjects: number;
}

export const assessmentsService = {
  list(projectId?: string): Promise<ApiResponse<AssessmentRecord[]>> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return apiRequest<AssessmentRecord[]>(`/api/v1/assessments${query}`);
  },

  getById(assessmentId: string): Promise<ApiResponse<AssessmentRecord & { errorMessage?: string }>> {
    return apiRequest<AssessmentRecord & { errorMessage?: string }>(
      `/api/v1/assessments/${encodeURIComponent(assessmentId)}`,
    );
  },

  create(payload: CreateAssessmentPayload): Promise<ApiResponse<AssessmentRecord>> {
    return apiRequest<AssessmentRecord>('/api/v1/assessments', {
      method: 'POST',
      body: payload,
    });
  },

  createFromArchive(
    file: File,
    config: {
      projectId?: string;
      projectName: string;
      wcagLevel: '2.1-AA' | '2.2-AA' | '2.2-AAA';
      sourceType: Extract<AssessmentSourceType, 'archive'>;
      includeKeyboardAudit?: boolean;
      includeScreenReaderSnapshot?: boolean;
    },
  ): Promise<ApiResponse<AssessmentRecord>> {
    const formData = new FormData();
    formData.append('archive', file);
    if (config.projectId) formData.append('projectId', config.projectId);
    formData.append('projectName', config.projectName);
    formData.append('wcagLevel', config.wcagLevel);
    formData.append('sourceType', config.sourceType);
    if (config.includeKeyboardAudit !== undefined) {
      formData.append('includeKeyboardAudit', String(config.includeKeyboardAudit));
    }
    if (config.includeScreenReaderSnapshot !== undefined) {
      formData.append('includeScreenReaderSnapshot', String(config.includeScreenReaderSnapshot));
    }
    return apiRequest<AssessmentRecord>('/api/v1/assessments/upload', {
      method: 'POST',
      body: formData,
    });
  },

  remove(assessmentId: string): Promise<ApiResponse<AssessmentDeletionResult>> {
    return apiRequest<AssessmentDeletionResult>(
      `/api/v1/assessments/${encodeURIComponent(assessmentId)}`,
      {
        method: 'DELETE',
      },
    );
  },
};

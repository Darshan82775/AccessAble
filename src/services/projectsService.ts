import { apiRequest } from './apiClient';
import type { ApiResponse } from '@/types/api';
import type { ProjectSummary } from '@/types/accessibility';

export interface ProjectDeletionResult {
  deletedProjectId: string;
  deletedAssessmentsCount: number;
  deletedStorageObjects: number;
}

export const projectsService = {
  list(): Promise<ApiResponse<ProjectSummary[]>> {
    return apiRequest<ProjectSummary[]>('/api/v1/projects');
  },

  getById(projectId: string): Promise<ApiResponse<ProjectSummary>> {
    return apiRequest<ProjectSummary>(`/api/v1/projects/${encodeURIComponent(projectId)}`);
  },

  rename(
    projectId: string,
    name: string,
  ): Promise<ApiResponse<{ id: string; name: string; updatedAt: string }>> {
    return apiRequest<{ id: string; name: string; updatedAt: string }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}`,
      {
        method: 'PATCH',
        body: { name },
      },
    );
  },

  remove(projectId: string): Promise<ApiResponse<ProjectDeletionResult>> {
    return apiRequest<ProjectDeletionResult>(
      `/api/v1/projects/${encodeURIComponent(projectId)}`,
      {
        method: 'DELETE',
      },
    );
  },
};

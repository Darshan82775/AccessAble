import { apiRequest } from './apiClient';
import { isBackendConfigured } from '@/config/env';
import type { ApiResponse, BackendHealthStatus } from '@/types/api';
import type { WorkspaceOverviewData } from '@/types/accessibility';

export async function fetchBackendHealth(): Promise<BackendHealthStatus> {
  if (!isBackendConfigured()) {
    return {
      apiGateway: 'not_configured',
      supabaseDatabase: 'not_configured',
      supabaseAuth: 'not_configured',
      supabaseStorage: 'not_configured',
      playwrightWorker: 'not_configured',
      geminiService: 'not_configured',
      githubApp: 'not_configured',
    };
  }

  const res = await apiRequest<BackendHealthStatus>('/health');
  if (!res.ok || !res.data) {
    return {
      apiGateway: 'unreachable',
      supabaseDatabase: 'unreachable',
      supabaseAuth: 'unreachable',
      supabaseStorage: 'unreachable',
      playwrightWorker: 'unreachable',
      geminiService: 'unreachable',
      githubApp: 'unreachable',
    };
  }

  return res.data;
}

export async function fetchWorkspaceOverview(): Promise<ApiResponse<WorkspaceOverviewData>> {
  return apiRequest<WorkspaceOverviewData>('/api/v1/overview');
}

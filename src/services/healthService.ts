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

  const res = await apiRequest<BackendHealthStatus>('/health', { skipAuth: true });
  if (!res.ok || !res.data || typeof res.data.apiGateway !== 'string') {
    const gatewayDetail = res.error
      ? [res.error.message, res.error.details].filter(Boolean).join(' — ')
      : 'Malformed health check response from backend gateway.';
    return {
      apiGateway: 'unreachable',
      supabaseDatabase: 'not_configured',
      supabaseAuth: 'not_configured',
      supabaseStorage: 'not_configured',
      playwrightWorker: 'not_configured',
      geminiService: 'not_configured',
      githubApp: 'not_configured',
      diagnostics: {
        apiGateway: gatewayDetail,
      },
    };
  }

  return res.data;
}

export async function fetchWorkspaceOverview(): Promise<ApiResponse<WorkspaceOverviewData>> {
  return apiRequest<WorkspaceOverviewData>('/api/v1/overview');
}

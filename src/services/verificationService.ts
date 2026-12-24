import { envConfig, isBackendConfigured } from '@/config/env';
import { getSupabaseClient } from '@/lib/supabaseClient';
import { apiRequest } from './apiClient';
import type { ApiResponse } from '@/types/api';
import type {
  AssessmentComparison,
  GitHubConnectionState,
  ResearchEvaluationMetrics,
  VerificationRun,
} from '@/types/accessibility';

export const verificationService = {
  listRuns(assessmentId?: string): Promise<ApiResponse<VerificationRun[]>> {
    const qs = assessmentId ? `?assessmentId=${encodeURIComponent(assessmentId)}` : '';
    return apiRequest<VerificationRun[]>(`/api/v1/verification-runs${qs}`);
  },

  triggerRun(assessmentId: string, repairProposalId: string): Promise<ApiResponse<VerificationRun>> {
    return apiRequest<VerificationRun>('/api/v1/verification-runs', {
      method: 'POST',
      body: { assessmentId, repairProposalId },
    });
  },
};

export const reportsService = {
  compareAssessments(
    baselineId: string,
    currentId: string,
  ): Promise<ApiResponse<AssessmentComparison>> {
    return apiRequest<AssessmentComparison>(
      `/api/v1/reports/compare?baseline=${encodeURIComponent(baselineId)}&current=${encodeURIComponent(currentId)}`,
    );
  },

  exportReportUrl(
    assessmentId: string,
    format: 'pdf' | 'json' | 'csv',
    projectId?: string,
  ): string {
    const base = envConfig.apiBaseUrl.replace(/\/+$/, '');
    const params = new URLSearchParams({ format });
    if (projectId) params.set('projectId', projectId);
    return `${base}/api/v1/reports/${encodeURIComponent(assessmentId)}/export?${params.toString()}`;
  },

  async downloadReport(
    assessmentId: string,
    format: 'pdf' | 'json' | 'csv',
    projectId?: string,
  ): Promise<ApiResponse<{ filename: string }>> {
    if (!isBackendConfigured()) {
      return {
        ok: false,
        error: {
          code: 'BACKEND_NOT_CONFIGURED',
          message: 'Backend API is not configured yet.',
        },
      };
    }

    const headers = new Headers();
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        headers.set('Authorization', `Bearer ${data.session.access_token}`);
      }
    }

    const response = await fetch(this.exportReportUrl(assessmentId, format, projectId), {
      headers,
    });
    if (!response.ok) {
      const errBody = (await response.json().catch(() => null)) as {
        message?: string;
        code?: string;
      } | null;
      return {
        ok: false,
        error: {
          code: response.status === 401 ? 'UNAUTHORIZED' : 'SERVER_ERROR',
          message: errBody?.message ?? `Report export failed (HTTP ${response.status}).`,
        },
      };
    }

    const blob = await response.blob();
    const filename =
      format === 'pdf'
        ? `accessable-audit-report-${assessmentId}.pdf`
        : `accessable-report-${assessmentId}.${format}`;
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);

    return { ok: true, data: { filename } };
  },

  getResearchEvaluation(): Promise<ApiResponse<ResearchEvaluationMetrics>> {
    return apiRequest<ResearchEvaluationMetrics>('/api/v1/reports/evaluation');
  },
};

export const githubService = {
  getConnectionState(page = 1, perPage = 20): Promise<ApiResponse<GitHubConnectionState>> {
    return apiRequest<GitHubConnectionState>(
      `/api/v1/integrations/github?page=${page}&per_page=${perPage}`,
    );
  },

  getOAuthAuthorizeUrl(options?: {
    intent?: 'connect' | 'install' | 'manage';
    installationId?: string;
  }): Promise<ApiResponse<{ authorizeUrl: string; callbackUrl?: string; setupUrl?: string; flowType?: string }>> {
    const params = new URLSearchParams();
    if (options?.intent) params.set('intent', options.intent);
    if (options?.installationId) params.set('installation_id', options.installationId);
    const qs = params.toString();
    return apiRequest<{ authorizeUrl: string; callbackUrl?: string; setupUrl?: string; flowType?: string }>(
      `/api/v1/integrations/github/authorize${qs ? `?${qs}` : ''}`,
    );
  },

  syncConnection(): Promise<
    ApiResponse<{
      connected: boolean;
      status: string;
      installationId?: string;
      accountLogin?: string;
      repositorySelection?: 'all' | 'selected';
    }>
  > {
    return apiRequest('/api/v1/integrations/github/sync', { method: 'POST' });
  },

  listRepositories(
    page = 1,
    perPage = 20,
  ): Promise<
    ApiResponse<{
      repositories: GitHubConnectionState['repositories'];
      totalCount: number;
      page: number;
      perPage: number;
      hasMore: boolean;
    }>
  > {
    return apiRequest(
      `/api/v1/integrations/github/repositories?page=${page}&per_page=${perPage}`,
    );
  },

  listBranches(
    owner: string,
    repo: string,
    page = 1,
    perPage = 30,
  ): Promise<
    ApiResponse<{
      branches: Array<{ name: string; protected: boolean; commitSha: string }>;
      hasMore: boolean;
    }>
  > {
    return apiRequest(
      `/api/v1/integrations/github/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(
        repo,
      )}/branches?page=${page}&per_page=${perPage}`,
    );
  },

  disconnect(): Promise<ApiResponse<{ connected: boolean; status: string }>> {
    return apiRequest('/api/v1/integrations/github/disconnect', { method: 'POST' });
  },
};

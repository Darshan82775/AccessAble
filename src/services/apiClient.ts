import { envConfig, isBackendConfigured } from '@/config/env';
import { getSupabaseClient } from '@/lib/supabaseClient';
import type { ApiErrorPayload, ApiResponse } from '@/types/api';

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  accessToken?: string;
  skipAuth?: boolean;
}

function normalizeError(
  code: ApiErrorPayload['code'],
  message: string,
  details?: string,
  status?: number,
): ApiErrorPayload {
  return { code, message, details, status };
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiResponse<T>> {
  if (!isBackendConfigured()) {
    return {
      ok: false,
      error: normalizeError(
        'BACKEND_NOT_CONFIGURED',
        'AccessAble backend API is not configured yet.',
        'Set VITE_API_BASE_URL to connect to the Node.js + Express backend.',
      ),
    };
  }

  const baseUrl = envConfig.apiBaseUrl.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;

  const headers = new Headers(options.headers);
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (!isFormData && options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let token = options.skipAuth ? undefined : options.accessToken;
  if (!options.skipAuth && !token) {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      token = data.session?.access_token;
    }
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  try {
    const response = await fetch(url, {
      ...options,
      headers,
      body:
        options.body === undefined
          ? undefined
          : isFormData
            ? (options.body as FormData)
            : JSON.stringify(options.body),
    });

    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json')
      ? ((await response.json()) as Record<string, unknown>)
      : null;

    if (!response.ok) {
      const code: ApiErrorPayload['code'] =
        response.status === 401
          ? 'UNAUTHORIZED'
          : response.status === 404
            ? 'NOT_FOUND'
            : response.status === 400 || response.status === 422
              ? 'VALIDATION_ERROR'
              : 'SERVER_ERROR';

      return {
        ok: false,
        error: normalizeError(
          code,
          (payload?.message as string) || `Request failed with HTTP ${response.status}.`,
          payload?.details as string | undefined,
          response.status,
        ),
      };
    }

    return {
      ok: true,
      data: (payload as T) ?? (undefined as T),
    };
  } catch (err) {
    return {
      ok: false,
      error: normalizeError(
        'BACKEND_UNREACHABLE',
        'Unable to reach the AccessAble backend service.',
        err instanceof Error ? err.message : 'Network request failed.',
      ),
    };
  }
}

export async function fetchProtectedAssetBlobUrl(path: string): Promise<string | null> {
  if (!isBackendConfigured()) return null;
  const baseUrl = envConfig.apiBaseUrl.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;

  const headers = new Headers();
  const supabase = getSupabaseClient();
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  try {
    const response = await fetch(url, { headers });
    if (!response.ok) return null;
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

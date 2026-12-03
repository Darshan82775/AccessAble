/**
 * Typed frontend runtime configuration.
 * Secrets (Gemini keys, Supabase service role keys, GitHub secrets) MUST NEVER
 * be stored or referenced in client bundles.
 */
function normalizeSupabaseProjectUrl(raw?: string): string {
  const trimmed = raw?.trim() || '';
  if (!trimmed) return '';
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

export const envConfig = {
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || '',
  supabaseUrl: normalizeSupabaseProjectUrl(import.meta.env.VITE_SUPABASE_URL as string | undefined),
  supabaseAnonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '',
  supabaseAnonKeyConfigured: Boolean(
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim(),
  ),
  appVersion: '0.2.0-m2',
} as const;

export function isBackendConfigured(): boolean {
  return envConfig.apiBaseUrl.length > 0;
}

export function isSupabaseAuthConfigured(): boolean {
  return Boolean(envConfig.supabaseUrl && envConfig.supabaseAnonKey);
}

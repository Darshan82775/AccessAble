import 'dotenv/config';
import { z } from 'zod';

function normalizeSupabaseProjectUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

const DEFAULT_DEV_CORS_ORIGINS =
  'http://localhost:5173,http://localhost:5174,http://localhost:5175,http://localhost:5179';

function normalizeCorsOrigin(raw: string): string | null {
  const trimmed = raw.trim().replace(/^['"]+|['"]+$/g, '').trim();
  if (!trimmed || trimmed === '*') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().optional().default(DEFAULT_DEV_CORS_ORIGINS),
  CORS_ORIGINS: z.string().optional().default(''),
  SUPABASE_URL: z.string().trim().optional().default('').transform(normalizeSupabaseProjectUrl),
  SUPABASE_ANON_KEY: z.string().trim().optional().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().trim().optional().default(''),
  GEMINI_API_KEY: z.string().trim().optional().default(''),
  GITHUB_APP_ID: z.string().trim().optional().default(''),
  GITHUB_APP_SLUG: z.string().trim().optional().default(''),
  GITHUB_CLIENT_ID: z.string().trim().optional().default(''),
  GITHUB_CLIENT_SECRET: z.string().trim().optional().default(''),
  GITHUB_PRIVATE_KEY: z.string().trim().optional().default(''),
  GITHUB_WEBHOOK_SECRET: z.string().trim().optional().default(''),
  GITHUB_CALLBACK_URL: z.string().trim().optional().default(''),
  FRONTEND_APP_URL: z.string().trim().optional().default('http://localhost:5173'),
  PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: z.string().trim().optional().default(''),
  PLAYWRIGHT_LAUNCH_TIMEOUT_MS: z.coerce.number().int().positive().default(25000),
  PLAYWRIGHT_NAVIGATION_TIMEOUT_MS: z.coerce.number().int().positive().default(25000),
  PLAYWRIGHT_SCAN_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
});

export const serverEnv = envSchema.parse(process.env);

export function getAllowedCorsOrigins(envSource?: {
  CORS_ORIGIN?: string;
  CORS_ORIGINS?: string;
  FRONTEND_APP_URL?: string;
}): string[] {
  const originSingle = envSource ? (envSource.CORS_ORIGIN ?? '') : serverEnv.CORS_ORIGIN;
  const originsPlural = envSource ? (envSource.CORS_ORIGINS ?? '') : serverEnv.CORS_ORIGINS;
  const frontendUrl = envSource ? (envSource.FRONTEND_APP_URL ?? '') : serverEnv.FRONTEND_APP_URL;

  const allowed = new Set<string>();
  const rawList = [
    ...originSingle.split(','),
    ...originsPlural.split(','),
    frontendUrl,
  ];

  for (const entry of rawList) {
    const normalized = normalizeCorsOrigin(entry);
    if (normalized) {
      allowed.add(normalized);
    }
  }

  return [...allowed];
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    serverEnv.SUPABASE_URL &&
      (serverEnv.SUPABASE_SERVICE_ROLE_KEY || serverEnv.SUPABASE_ANON_KEY),
  );
}

export function isGeminiConfigured(): boolean {
  return Boolean(serverEnv.GEMINI_API_KEY);
}

export function isGitHubConfigured(): boolean {
  return Boolean(
    serverEnv.GITHUB_APP_ID &&
      serverEnv.GITHUB_CLIENT_ID &&
      serverEnv.GITHUB_CLIENT_SECRET &&
      serverEnv.GITHUB_PRIVATE_KEY,
  );
}

export function getGitHubCallbackUrl(): string {
  if (serverEnv.GITHUB_CALLBACK_URL) {
    return serverEnv.GITHUB_CALLBACK_URL.replace(/\/+$/, '');
  }
  return `http://localhost:${serverEnv.PORT}/api/v1/integrations/github/callback`;
}

export function getGitHubSetupUrl(): string {
  const callback = getGitHubCallbackUrl();
  if (callback.endsWith('/callback')) {
    return `${callback.slice(0, -'/callback'.length)}/setup`;
  }
  return `${callback}/setup`;
}

export function getFrontendAppUrl(): string {
  const configured = serverEnv.FRONTEND_APP_URL.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const firstOrigin = serverEnv.CORS_ORIGIN.split(',')[0]?.trim();
  return (firstOrigin || 'http://localhost:5173').replace(/\/+$/, '');
}

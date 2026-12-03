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

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:5173,http://localhost:5174,http://localhost:5175,http://localhost:5179'),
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
});

export const serverEnv = envSchema.parse(process.env);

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
    return serverEnv.GITHUB_CALLBACK_URL;
  }
  return `http://localhost:${serverEnv.PORT}/api/v1/integrations/github/callback`;
}

export function getFrontendAppUrl(): string {
  const configured = serverEnv.FRONTEND_APP_URL.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const firstOrigin = serverEnv.CORS_ORIGIN.split(',')[0]?.trim();
  return (firstOrigin || 'http://localhost:5173').replace(/\/+$/, '');
}

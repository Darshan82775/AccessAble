import { Router } from 'express';
import {
  isGeminiConfigured,
  isGitHubConfigured,
  isSupabaseConfigured,
  serverEnv,
} from '../config/env.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { checkPlaywrightWorkerStatus } from '../workers/accessibilityScanner.ts';

type ServiceStatus = 'connected' | 'not_configured' | 'unreachable' | 'unauthorized';

export const healthRouter = Router();

async function checkSupabaseDatabase(): Promise<{
  status: ServiceStatus;
  diagnostic?: string;
}> {
  if (!isSupabaseConfigured()) return { status: 'not_configured' };
  const client = getSupabaseServiceClient();
  if (!client) return { status: 'unreachable', diagnostic: 'Supabase client unavailable.' };

  try {
    const { error, status } = await client
      .from('interaction_contracts')
      .select('id')
      .limit(1);

    if (!error) return { status: 'connected' };

    const diagnostic = `HTTP ${status} (${error.code ?? 'ERR'}): ${error.message}`;
    console.warn(`[health] supabaseDatabase probe failed: ${diagnostic}`);

    if (error.code === 'PGRST205' || error.code === '42P01') {
      return { status: 'not_configured', diagnostic };
    }
    if (
      status === 401 ||
      status === 403 ||
      error.code === '42501' ||
      /permission denied|invalid api key|jwt/i.test(error.message)
    ) {
      return { status: 'unauthorized', diagnostic };
    }
    return { status: 'unreachable', diagnostic };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    console.warn(`[health] supabaseDatabase exception: ${msg}`);
    return { status: 'unreachable', diagnostic: msg };
  }
}

async function checkSupabaseAuth(): Promise<ServiceStatus> {
  if (!isSupabaseConfigured()) return 'not_configured';
  const key = serverEnv.SUPABASE_SERVICE_ROLE_KEY || serverEnv.SUPABASE_ANON_KEY;
  const endpoint = serverEnv.SUPABASE_SERVICE_ROLE_KEY
    ? `${serverEnv.SUPABASE_URL}/auth/v1/admin/users?page=1&per_page=1`
    : `${serverEnv.SUPABASE_URL}/auth/v1/settings`;

  try {
    const res = await fetch(endpoint, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return 'connected';
    if (res.status === 401 || res.status === 403) return 'unauthorized';
    return 'unreachable';
  } catch {
    return 'unreachable';
  }
}

async function checkSupabaseStorage(): Promise<ServiceStatus> {
  if (!isSupabaseConfigured()) return 'not_configured';
  const client = getSupabaseServiceClient();
  if (!client) return 'unreachable';

  try {
    const { data, error } = await client.storage.listBuckets();
    if (error) {
      if (/unauthorized|forbidden|jwt|invalid/i.test(error.message)) {
        return 'unauthorized';
      }
      return 'unreachable';
    }
    const bucketIds = new Set((data ?? []).map((b) => b.id));
    if (!bucketIds.has('project-archives') || !bucketIds.has('reports')) {
      return 'not_configured';
    }
    return 'connected';
  } catch {
    return 'unreachable';
  }
}

healthRouter.get('/', async (req, res) => {
  const forcePlaywrightProbe = req.query.probe === 'true';
  const [dbResult, supabaseAuth, supabaseStorage, playwrightResult] = await Promise.all([
    checkSupabaseDatabase(),
    checkSupabaseAuth(),
    checkSupabaseStorage(),
    checkPlaywrightWorkerStatus({ forceRefresh: forcePlaywrightProbe }),
  ]);

  const diagnostics: { supabaseDatabase?: string; playwrightWorker?: string } = {};
  if (dbResult.diagnostic) diagnostics.supabaseDatabase = dbResult.diagnostic;
  if (playwrightResult.diagnostic) diagnostics.playwrightWorker = playwrightResult.diagnostic;

  res.json({
    apiGateway: 'connected',
    supabaseDatabase: dbResult.status,
    supabaseAuth,
    supabaseStorage,
    playwrightWorker: playwrightResult.status,
    geminiService: isGeminiConfigured() ? 'connected' : 'not_configured',
    githubApp: isGitHubConfigured() ? 'connected' : 'not_configured',
    diagnostics: Object.keys(diagnostics).length > 0 ? diagnostics : undefined,
    checkedAt: new Date().toISOString(),
  });
});

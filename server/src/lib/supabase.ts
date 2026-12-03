import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseConfigured, serverEnv } from '../config/env.ts';

let serviceClient: SupabaseClient | null = null;

export function getSupabaseServiceClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!serviceClient) {
    const key = serverEnv.SUPABASE_SERVICE_ROLE_KEY || serverEnv.SUPABASE_ANON_KEY;
    serviceClient = createClient(serverEnv.SUPABASE_URL, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return serviceClient;
}

export function createUserScopedSupabaseClient(accessToken: string): SupabaseClient | null {
  if (!serverEnv.SUPABASE_URL || !serverEnv.SUPABASE_ANON_KEY) return null;
  return createClient(serverEnv.SUPABASE_URL, serverEnv.SUPABASE_ANON_KEY, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

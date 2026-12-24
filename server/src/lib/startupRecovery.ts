import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getActiveHeavyJobIds } from './heavyJobController.ts';
import { getSupabaseServiceClient } from './supabase.ts';

export interface StartupRecoveryClient {
  from: (table: string) => {
    select: (columns: string) => {
      in: (
        column: string,
        values: string[],
      ) => Promise<{
        data: Array<{
          id: string;
          user_id?: string;
          project_id?: string;
          status: string;
          created_at?: string;
        }> | null;
        error: { message: string } | null;
      }>;
    };
    update: (values: Record<string, unknown>) => {
      in: (
        column: string,
        values: string[],
      ) => Promise<{ error: { message: string } | null }>;
    };
  };
}

export const INTERRUPTED_ASSESSMENT_MESSAGE =
  'Assessment was interrupted because the API server restarted or slept before completion. Re-submit the scan (and re-enter any login credentials) to run again.';

const STALE_TEMP_DIR_PREFIXES = [
  'accessable-src-',
  'accessable-verify-',
  'accessable-archive-',
  'accessable-interact-',
  'accessable-pdf-',
];

export async function cleanupOrphanedTempDirectoriesOnStartup(
  bootCutoffMs: number = Date.now(),
): Promise<number> {
  let removed = 0;
  try {
    const tmpRoot = os.tmpdir();
    const entries = await fs.readdir(tmpRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!STALE_TEMP_DIR_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) continue;
      const fullPath = path.join(tmpRoot, entry.name);
      try {
        const stat = await fs.stat(fullPath);
        if (stat.mtimeMs < bootCutoffMs) {
          await fs.rm(fullPath, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // Best-effort cleanup of stale orphaned temp dirs from previous processes
      }
    }
    if (removed > 0) {
      console.warn(`[startup-recovery] Cleaned ${removed} orphaned temp directory(ies) from prior run.`);
    }
  } catch {
    // Ignore tmpdir listing failures cleanly
  }
  return removed;
}

/**
 * Marks orphaned 'queued' or 'running' assessments from a previous process
 * as 'failed' on server startup while excluding genuinely active jobs started
 * at or after `bootCutoffIso` or tracked in memory.
 */
export async function recoverInterruptedAssessmentsOnStartup(options: {
  clientOverride?: StartupRecoveryClient | null;
  bootCutoffIso?: string;
  activeJobIds?: Set<string>;
  skipTempCleanup?: boolean;
} = {}): Promise<{ recoveredCount: number; recoveredIds: string[]; cleanedTempDirs: number }> {
  const bootCutoffIso = options.bootCutoffIso ?? new Date().toISOString();
  const bootCutoffMs = Date.parse(bootCutoffIso);
  const cleanedTempDirs = options.skipTempCleanup
    ? 0
    : await cleanupOrphanedTempDirectoriesOnStartup(
        Number.isFinite(bootCutoffMs) ? bootCutoffMs : Date.now(),
      );

  const db = (options.clientOverride ?? getSupabaseServiceClient()) as unknown as StartupRecoveryClient | null;
  if (!db) {
    return { recoveredCount: 0, recoveredIds: [], cleanedTempDirs };
  }

  try {
    const { data: staleRows, error: selectErr } = await db
      .from('assessments')
      .select('id, user_id, project_id, status, created_at')
      .in('status', ['queued', 'running']);

    if (selectErr || !staleRows || staleRows.length === 0) {
      return { recoveredCount: 0, recoveredIds: [], cleanedTempDirs };
    }

    const activeIds = options.activeJobIds ?? getActiveHeavyJobIds();
    const candidates = staleRows.filter((row) => {
      if (activeIds.has(row.id)) return false;
      if (row.created_at && Number.isFinite(bootCutoffMs)) {
        const createdMs = Date.parse(row.created_at);
        if (Number.isFinite(createdMs) && createdMs >= bootCutoffMs) {
          return false;
        }
      }
      return true;
    });

    if (candidates.length === 0) {
      return { recoveredCount: 0, recoveredIds: [], cleanedTempDirs };
    }

    const ids = candidates.map((r) => r.id);
    const { error: updateErr } = await db
      .from('assessments')
      .update({
        status: 'failed',
        error_message: INTERRUPTED_ASSESSMENT_MESSAGE,
        completed_at: new Date().toISOString(),
      })
      .in('id', ids);

    if (updateErr) {
      console.error(`[startup-recovery] Failed to update interrupted jobs: ${updateErr.message}`);
      return { recoveredCount: 0, recoveredIds: [], cleanedTempDirs };
    }

    console.warn(
      `[startup-recovery] Marked ${ids.length} interrupted assessment(s) as failed after server restart.`,
    );
    return { recoveredCount: ids.length, recoveredIds: ids, cleanedTempDirs };
  } catch (err) {
    console.error(
      `[startup-recovery] Unexpected recovery error: ${err instanceof Error ? err.message : String(err)}`,
    );
    return { recoveredCount: 0, recoveredIds: [], cleanedTempDirs };
  }
}

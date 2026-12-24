import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import type http from 'node:http';
import type { Browser, BrowserContext, Page } from 'playwright';

export type HeavyJobType =
  | 'url_assessment'
  | 'archive_assessment'
  | 'github_assessment'
  | 'verification'
  | 'pdf_report'
  | 'health_probe'
  | 'browser_task';

export interface HeavyJobMetadata {
  type: HeavyJobType;
  id?: string;
  label?: string;
}

export interface MemoryDiagnostics {
  rssMB: number;
  heapUsedMB: number;
  heapTotalMB: number;
}

export function getMemoryDiagnostics(): MemoryDiagnostics {
  const mem = process.memoryUsage();
  return {
    rssMB: Math.round(mem.rss / (1024 * 1024)),
    heapUsedMB: Math.round(mem.heapUsed / (1024 * 1024)),
    heapTotalMB: Math.round(mem.heapTotal / (1024 * 1024)),
  };
}

export function formatMemoryForLog(): string {
  const { rssMB, heapUsedMB, heapTotalMB } = getMemoryDiagnostics();
  return `rssMB=${rssMB} heapUsedMB=${heapUsedMB} heapTotalMB=${heapTotalMB}`;
}

interface ActiveJobRecord {
  token: string;
  type: HeavyJobType;
  id?: string;
  label?: string;
  startedAt: number;
}

interface TrackedBrowserEntry {
  browser: Browser;
  closeFn: () => Promise<void>;
}

interface TrackedTempEntry {
  path: string;
  ownerToken?: string;
}

const jobContextStorage = new AsyncLocalStorage<string>();

let lockTail: Promise<void> = Promise.resolve();
let lockInUse = false;
let activeJob: ActiveJobRecord | null = null;
let queuedCount = 0;
let shuttingDown = false;
let idleWaiters: Array<() => void> = [];

const activeBrowsers = new Map<Browser, TrackedBrowserEntry>();
const activeTempPaths = new Map<string, TrackedTempEntry>();
const activeAbortCallbacks = new Set<() => void>();

export class ShutdownRejectedError extends Error {
  constructor(message = 'Server is shutting down; heavy job aborted before execution.') {
    super(message);
    this.name = 'ShutdownRejectedError';
  }
}

export function isShuttingDown(): boolean {
  return shuttingDown;
}

export function throwIfShuttingDown(stage?: string): void {
  if (!shuttingDown) return;
  const suffix = stage ? ` during "${stage}"` : '';
  throw new ShutdownRejectedError(`Server is shutting down; active job aborted${suffix}.`);
}

export function getHeavyJobStats(): {
  shuttingDown: boolean;
  activeJob: ActiveJobRecord | null;
  queuedCount: number;
  trackedBrowsers: number;
  trackedTempPaths: number;
  trackedTempPathList: string[];
} {
  return {
    shuttingDown,
    activeJob: activeJob ? { ...activeJob } : null,
    queuedCount,
    trackedBrowsers: activeBrowsers.size,
    trackedTempPaths: activeTempPaths.size,
    trackedTempPathList: [...activeTempPaths.keys()],
  };
}

export function getActiveHeavyJobIds(): Set<string> {
  const ids = new Set<string>();
  if (activeJob?.id) {
    ids.add(activeJob.id);
  }
  return ids;
}

export function registerActiveBrowser(
  browser: Browser,
  closeFn: () => Promise<void>,
): void {
  activeBrowsers.set(browser, { browser, closeFn });
}

export function unregisterActiveBrowser(browser: Browser | null | undefined): void {
  if (!browser) return;
  activeBrowsers.delete(browser);
}

export function registerActiveAbort(abortFn: () => void): () => void {
  activeAbortCallbacks.add(abortFn);
  return () => {
    activeAbortCallbacks.delete(abortFn);
  };
}

export function registerTempPath(
  targetPath: string | null | undefined,
  ownerToken?: string,
): void {
  if (!targetPath) return;
  const effectiveOwner = ownerToken ?? jobContextStorage.getStore();
  activeTempPaths.set(targetPath, { path: targetPath, ownerToken: effectiveOwner });
}

export function unregisterTempPath(targetPath: string | null | undefined): void {
  if (!targetPath) return;
  activeTempPaths.delete(targetPath);
}

export type RemovePathImpl = (targetPath: string) => Promise<void>;

const defaultRmImpl: RemovePathImpl = (targetPath) =>
  fs.rm(targetPath, { recursive: true, force: true });

export async function removePathSafely(
  targetPath: string | null | undefined,
  logPrefix = '[cleanup]',
  options?: { retries?: number; retryDelayMs?: number; rmImpl?: RemovePathImpl },
): Promise<boolean> {
  if (!targetPath) return true;

  const retries = options?.retries ?? 2;
  const retryDelayMs = options?.retryDelayMs ?? 60;
  const rmImpl = options?.rmImpl ?? defaultRmImpl;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      await rmImpl(targetPath);
      unregisterTempPath(targetPath);
      console.log(`${logPrefix} temp_cleanup ok=true path="${targetPath}" ${formatMemoryForLog()}`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt + 1)));
        continue;
      }
      // Retain failed path in activeTempPaths so subsequent cleanup/shutdown can retry instead of losing track
      if (!activeTempPaths.has(targetPath)) {
        activeTempPaths.set(targetPath, { path: targetPath, ownerToken: jobContextStorage.getStore() });
      }
      console.warn(
        `${logPrefix} temp_cleanup ok=false retained=true attempts=${attempt + 1} path="${targetPath}" error="${msg}"`,
      );
      return false;
    }
  }

  return false;
}

function notifyIdleIfReady(): void {
  if (activeJob === null && queuedCount === 0 && idleWaiters.length > 0) {
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) resolve();
  }
}

/**
 * Serializes all memory-intensive jobs (URL/ZIP/GitHub scans, verification runs,
 * PDF generation, and Chromium health probes) so a 512 MB instance runs at most one
 * heavy workload at a time. Reentrant via AsyncLocalStorage so nested calls within the
 * same job (e.g. GitHub -> Archive -> Scanner) never deadlock.
 */
export async function withHeavyJobLock<T>(
  meta: HeavyJobMetadata,
  task: () => Promise<T>,
): Promise<T> {
  const currentToken = jobContextStorage.getStore();
  if (currentToken && activeJob?.token === currentToken) {
    return task();
  }

  if (shuttingDown) {
    throw new ShutdownRejectedError();
  }

  const token = randomUUID();
  const queuedAt = Date.now();
  const jobTag = meta.id ? `${meta.type}:${meta.id}` : meta.type;

  const prev = lockTail;
  let release!: () => void;
  lockTail = new Promise<void>((resolve) => {
    release = resolve;
  });

  if (!lockInUse) {
    lockInUse = true;
  } else {
    queuedCount += 1;
    console.log(
      `[heavy-job] queued job=${jobTag} active=${activeJob ? `${activeJob.type}:${activeJob.id ?? '-'}` : 'none'} queuedCount=${queuedCount} ${formatMemoryForLog()}`,
    );

    try {
      await prev;
    } catch {
      // Previous waiter failures never poison the queue
    }

    queuedCount = Math.max(0, queuedCount - 1);

    if (shuttingDown) {
      console.warn(`[heavy-job] aborted_on_shutdown job=${jobTag} waitMs=${Date.now() - queuedAt}`);
      if (queuedCount === 0) {
        lockInUse = false;
      }
      release();
      notifyIdleIfReady();
      throw new ShutdownRejectedError();
    }
  }

  const startedAt = Date.now();
  activeJob = {
    token,
    type: meta.type,
    id: meta.id,
    label: meta.label,
    startedAt,
  };

  console.log(
    `[heavy-job] started job=${jobTag} waitMs=${startedAt - queuedAt} remainingQueued=${queuedCount} ${formatMemoryForLog()}`,
  );

  try {
    return await jobContextStorage.run(token, task);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      `[heavy-job] failed job=${jobTag} durationMs=${Date.now() - startedAt} error="${msg}" ${formatMemoryForLog()}`,
    );
    throw err;
  } finally {
    const durationMs = Date.now() - startedAt;
    activeJob = null;
    if (queuedCount === 0) {
      lockInUse = false;
    }
    console.log(
      `[heavy-job] finished job=${jobTag} durationMs=${durationMs} remainingQueued=${queuedCount} ${formatMemoryForLog()}`,
    );
    release();
    notifyIdleIfReady();
  }
}

export async function waitForActiveHeavyJobs(timeoutMs: number): Promise<boolean> {
  if (activeJob === null && queuedCount === 0) return true;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolverRef: (() => void) | null = null;
  try {
    return await Promise.race([
      new Promise<boolean>((resolve) => {
        resolverRef = () => resolve(true);
        idleWaiters.push(resolverRef);
      }),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), Math.max(25, timeoutMs));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (resolverRef) {
      idleWaiters = idleWaiters.filter((fn) => fn !== resolverRef);
    }
  }
}

export async function closeTrackedBrowsersOnShutdown(): Promise<number> {
  let browsersClosed = 0;
  const browserEntries = [...activeBrowsers.values()];
  for (const entry of browserEntries) {
    try {
      await entry.closeFn();
      browsersClosed += 1;
    } catch {
      // Best-effort shutdown cleanup
    } finally {
      activeBrowsers.delete(entry.browser);
    }
  }
  return browsersClosed;
}

export async function cleanupIdleTempPaths(): Promise<{
  tempPathsRemoved: number;
  skippedActiveTempPaths: number;
}> {
  let tempPathsRemoved = 0;
  let skippedActiveTempPaths = 0;
  const currentActiveToken = activeJob?.token;

  for (const entry of [...activeTempPaths.values()]) {
    // Never delete temporary paths still owned by a running job that has not exited yet
    if (entry.ownerToken && currentActiveToken && entry.ownerToken === currentActiveToken) {
      skippedActiveTempPaths += 1;
      console.warn(
        `[shutdown] skip_active_temp_cleanup path="${entry.path}" owner=${entry.ownerToken}`,
      );
      continue;
    }

    const ok = await removePathSafely(entry.path, '[shutdown]', { retries: 1 });
    if (ok) tempPathsRemoved += 1;
  }

  return { tempPathsRemoved, skippedActiveTempPaths };
}

export async function forceCleanupTrackedResources(): Promise<{
  browsersClosed: number;
  tempPathsRemoved: number;
  skippedActiveTempPaths: number;
}> {
  const browsersClosed = await closeTrackedBrowsersOnShutdown();
  const { tempPathsRemoved, skippedActiveTempPaths } = await cleanupIdleTempPaths();
  return { browsersClosed, tempPathsRemoved, skippedActiveTempPaths };
}

export interface GracefulShutdownOptions {
  signal: string;
  server?: http.Server | null;
  graceMs?: number;
  postAbortDrainMs?: number;
  exit?: (code: number) => void;
}

let shutdownPromise: Promise<void> | null = null;

export function initiateGracefulShutdown(options: GracefulShutdownOptions): Promise<void> {
  if (shutdownPromise) return shutdownPromise;

  shuttingDown = true;
  const graceMs = options.graceMs ?? 12000;
  const postAbortDrainMs = options.postAbortDrainMs ?? 1500;
  const stats = getHeavyJobStats();

  console.log(
    `[shutdown] received=${options.signal} activeJob=${stats.activeJob ? `${stats.activeJob.type}:${stats.activeJob.id ?? '-'}` : 'none'} queued=${stats.queuedCount} ${formatMemoryForLog()}`,
  );

  shutdownPromise = (async () => {
    try {
      const serverClosePromise = options.server
        ? new Promise<void>((resolve) => {
            options.server!.close(() => resolve());
            options.server!.closeIdleConnections?.();
          })
        : Promise.resolve();

      let drainedCleanly = await waitForActiveHeavyJobs(graceMs);
      let browsersClosed = 0;

      if (!drainedCleanly) {
        console.warn(
          `[shutdown] grace_timeout_exceeded graceMs=${graceMs}; aborting active jobs and closing browsers before temp cleanup`,
        );
        for (const abortFn of [...activeAbortCallbacks]) {
          try {
            abortFn();
          } catch {
            // Ignore abort hook errors
          }
        }
        browsersClosed = await closeTrackedBrowsersOnShutdown();
        // Allow aborted job's finally block to unwind and stop touching temp files before cleaning remaining paths
        drainedCleanly = await waitForActiveHeavyJobs(postAbortDrainMs);
      } else {
        browsersClosed = await closeTrackedBrowsersOnShutdown();
      }

      const { tempPathsRemoved, skippedActiveTempPaths } = await cleanupIdleTempPaths();
      console.log(
        `[shutdown] resource_cleanup drained=${drainedCleanly} browsersClosed=${browsersClosed} tempPathsRemoved=${tempPathsRemoved} skippedActiveTempPaths=${skippedActiveTempPaths} ${formatMemoryForLog()}`,
      );

      const httpDrained = await Promise.race([
        serverClosePromise.then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000)),
      ]);
      if (!httpDrained && options.server) {
        options.server.closeAllConnections?.();
        await Promise.race([
          serverClosePromise,
          new Promise<void>((resolve) => setTimeout(resolve, 250)),
        ]);
      }

      console.log(`[shutdown] complete signal=${options.signal}`);
    } finally {
      options.exit?.(0);
    }
  })();

  return shutdownPromise;
}

/**
 * Test-only helper to reset all controller state between unit tests in the same process.
 */
export function resetHeavyJobControllerForTests(): void {
  shuttingDown = false;
  shutdownPromise = null;
  lockInUse = false;
  activeJob = null;
  queuedCount = 0;
  lockTail = Promise.resolve();
  for (const resolve of idleWaiters) {
    resolve();
  }
  idleWaiters = [];
  activeBrowsers.clear();
  activeTempPaths.clear();
  activeAbortCallbacks.clear();
}

export type { Browser, BrowserContext, Page };

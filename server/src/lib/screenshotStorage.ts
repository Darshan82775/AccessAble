import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseServiceClient } from './supabase.ts';

export const SCREENSHOT_BUCKET = 'issue-screenshots';

export const SCREENSHOT_LIMITS = {
  maxPerScan: 6,
  maxWidth: 1440,
  maxHeight: 900,
  jpegQuality: 55,
  maxBytes: 200_000,
} as const;

export type ScreenshotStage =
  | 'original_assessment'
  | 'issue_highlighted'
  | 'pre_repair_baseline'
  | 'post_repair_verification';

export interface ScreenshotEvidenceMeta {
  storagePath: string;
  apiPath: string;
  filename: string;
  assessmentId: string;
  stage: ScreenshotStage;
  byteSize: number;
  mimeType: 'image/jpeg';
  pageUrl?: string;
  selector?: string;
  capturedAt: string;
}

export function buildScreenshotFolder(userId: string, assessmentId: string): string {
  return `${userId}/${assessmentId}`;
}

export function buildScreenshotStoragePath(
  userId: string,
  assessmentId: string,
  filename: string,
): string {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  return `${buildScreenshotFolder(userId, assessmentId)}/${safeName}`;
}

export function buildScreenshotApiPath(assessmentId: string, filename: string): string {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  return `/api/v1/issues/screenshots/${assessmentId}/${safeName}`;
}

export interface PendingScreenshotIssueLike {
  selector: string;
  pageUrl?: string;
  evidence: Record<string, unknown> & {
    screenshot?: ScreenshotEvidenceMeta;
    screenshotDataUrl?: string;
    screenshotReason?: string;
  };
  _pendingScreenshotBuffer?: Buffer;
}

export async function uploadAssessmentStageScreenshot(params: {
  userId: string;
  assessmentId: string;
  stage: ScreenshotStage;
  filename: string;
  buffer: Buffer;
  pageUrl?: string;
  selector?: string;
  dbClient?: SupabaseClient | null;
}): Promise<{ meta: ScreenshotEvidenceMeta | null; unavailableReason?: string }> {
  if (!params.buffer || params.buffer.byteLength === 0) {
    return { meta: null, unavailableReason: 'Empty screenshot buffer.' };
  }
  if (params.buffer.byteLength > SCREENSHOT_LIMITS.maxBytes) {
    return {
      meta: null,
      unavailableReason: `Screenshot skipped: compressed JPEG (${params.buffer.byteLength} bytes) exceeded ${SCREENSHOT_LIMITS.maxBytes} byte limit.`,
    };
  }
  const db = params.dbClient ?? getSupabaseServiceClient();
  if (!db) {
    return { meta: null, unavailableReason: 'Screenshot storage unavailable (Supabase client not configured).' };
  }
  const storagePath = buildScreenshotStoragePath(params.userId, params.assessmentId, params.filename);
  const apiPath = buildScreenshotApiPath(params.assessmentId, params.filename);
  const { error } = await db.storage.from(SCREENSHOT_BUCKET).upload(storagePath, params.buffer, {
    contentType: 'image/jpeg',
    upsert: true,
  });
  if (error) {
    return { meta: null, unavailableReason: `Screenshot upload failed: ${error.message}` };
  }
  return {
    meta: {
      storagePath,
      apiPath,
      filename: params.filename,
      assessmentId: params.assessmentId,
      stage: params.stage,
      byteSize: params.buffer.byteLength,
      mimeType: 'image/jpeg',
      pageUrl: params.pageUrl,
      selector: params.selector,
      capturedAt: new Date().toISOString(),
    },
  };
}

export async function uploadIssueScreenshotsToStorage<T extends PendingScreenshotIssueLike>(params: {
  userId: string;
  assessmentId: string;
  issues: T[];
  stage?: ScreenshotStage;
  dbClient?: SupabaseClient | null;
}): Promise<{ uploadedCount: number; failedCount: number }> {
  const db = params.dbClient ?? getSupabaseServiceClient();
  const stage = params.stage ?? 'issue_highlighted';
  let uploadedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < params.issues.length; i += 1) {
    const issue = params.issues[i];
    const buf = issue._pendingScreenshotBuffer;
    delete issue._pendingScreenshotBuffer;
    // Never retain large raw Base64 screenshots inside PostgreSQL issues.evidence JSONB
    if ('screenshotDataUrl' in issue.evidence) {
      delete issue.evidence.screenshotDataUrl;
    }

    if (!buf || buf.byteLength === 0) continue;

    if (buf.byteLength > SCREENSHOT_LIMITS.maxBytes) {
      issue.evidence.screenshotReason = `Screenshot skipped: compressed JPEG (${buf.byteLength} bytes) exceeded ${SCREENSHOT_LIMITS.maxBytes} byte limit.`;
      continue;
    }

    if (uploadedCount >= SCREENSHOT_LIMITS.maxPerScan) {
      issue.evidence.screenshotReason = `Screenshot skipped: reached max ${SCREENSHOT_LIMITS.maxPerScan} screenshots per assessment.`;
      continue;
    }

    if (!db) {
      issue.evidence.screenshotReason = 'Screenshot storage unavailable (Supabase client not configured).';
      failedCount += 1;
      continue;
    }

    const filename = `${stage}-${String(uploadedCount + 1).padStart(2, '0')}.jpg`;
    const storagePath = buildScreenshotStoragePath(params.userId, params.assessmentId, filename);
    const apiPath = buildScreenshotApiPath(params.assessmentId, filename);

    const { error } = await db.storage
      .from(SCREENSHOT_BUCKET)
      .upload(storagePath, buf, {
        contentType: 'image/jpeg',
        upsert: true,
      });

    if (error) {
      failedCount += 1;
      issue.evidence.screenshotReason = `Screenshot upload failed: ${error.message}`;
      continue;
    }

    uploadedCount += 1;
    issue.evidence.screenshot = {
      storagePath,
      apiPath,
      filename,
      assessmentId: params.assessmentId,
      stage,
      byteSize: buf.byteLength,
      mimeType: 'image/jpeg',
      pageUrl: issue.pageUrl,
      selector: issue.selector,
      capturedAt: new Date().toISOString(),
    };
  }

  return { uploadedCount, failedCount };
}

export async function resolveScreenshotDataUrlForReport(params: {
  db: SupabaseClient;
  userId: string;
  evidence?: Record<string, unknown> | null;
}): Promise<string | null> {
  const ev = params.evidence as
    | {
        screenshot?: Partial<ScreenshotEvidenceMeta>;
        screenshotDataUrl?: unknown;
      }
    | null
    | undefined;

  if (
    ev?.screenshot?.storagePath &&
    typeof ev.screenshot.storagePath === 'string' &&
    ev.screenshot.storagePath.startsWith(`${params.userId}/`)
  ) {
    try {
      const { data, error } = await params.db.storage
        .from(SCREENSHOT_BUCKET)
        .download(ev.screenshot.storagePath);
      if (!error && data) {
        const bytes = Buffer.from(await data.arrayBuffer());
        if (bytes.byteLength > 0 && bytes.byteLength <= SCREENSHOT_LIMITS.maxBytes) {
          return `data:image/jpeg;base64,${bytes.toString('base64')}`;
        }
      }
    } catch {
      // Fall through to legacy fallback if present
    }
  }

  // Backward-compatible fallback for historical rows recorded prior to Storage migration
  if (
    typeof ev?.screenshotDataUrl === 'string' &&
    ev.screenshotDataUrl.startsWith('data:image/jpeg;base64,')
  ) {
    return ev.screenshotDataUrl;
  }

  return null;
}

export async function listAssessmentScreenshotPaths(
  db: SupabaseClient,
  userId: string,
  assessmentId: string,
): Promise<string[]> {
  const folder = buildScreenshotFolder(userId, assessmentId);
  try {
    const { data, error } = await db.storage.from(SCREENSHOT_BUCKET).list(folder, { limit: 100 });
    if (error || !data || data.length === 0) return [];
    return data
      .filter((entry) => Boolean(entry.name))
      .map((entry) => `${folder}/${entry.name}`);
  } catch {
    return [];
  }
}

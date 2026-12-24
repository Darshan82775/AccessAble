import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from '../middleware/errorHandler.ts';
import {
  listAssessmentScreenshotPaths,
  SCREENSHOT_BUCKET,
} from './screenshotStorage.ts';

export interface StorageObjectRemovalTarget {
  bucket: 'project-archives' | 'reports' | 'issue-screenshots';
  path: string;
}

export interface ProjectDeletionResult {
  deletedProjectId: string;
  deletedAssessmentsCount: number;
  deletedStorageObjects: number;
}

export interface AssessmentDeletionResult {
  deletedAssessmentId: string;
  projectId: string;
  remainingLatestAssessmentId: string | null;
  deletedStorageObjects: number;
}

export function isActiveAssessmentStatus(status: string): boolean {
  return status === 'queued' || status === 'running';
}

export async function removeStorageObjectsSafely(
  db: SupabaseClient,
  targets: StorageObjectRemovalTarget[],
): Promise<number> {
  if (targets.length === 0) return 0;

  const byBucket = new Map<'project-archives' | 'reports' | 'issue-screenshots', Set<string>>();
  for (const item of targets) {
    if (!item.path) continue;
    const existing = byBucket.get(item.bucket) ?? new Set<string>();
    existing.add(item.path);
    byBucket.set(item.bucket, existing);
  }

  let removedCount = 0;

  for (const [bucket, pathSet] of byBucket.entries()) {
    const paths = [...pathSet];
    if (paths.length === 0) continue;

    const { error } = await db.storage.from(bucket).remove(paths);
    if (error) {
      throw new HttpError(
        502,
        'STORAGE_CLEANUP_FAILED',
        `Failed to remove associated files from ${bucket} storage bucket. Database records remain untouched.`,
        error.message,
      );
    }
    removedCount += paths.length;
  }

  return removedCount;
}

function isRpcMissingError(error: { code?: string; message?: string }): boolean {
  const msg = (error.message ?? '').toLowerCase();
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

export async function deleteProjectPermanently(params: {
  db: SupabaseClient;
  userId: string;
  projectId: string;
}): Promise<ProjectDeletionResult> {
  const { db, userId, projectId } = params;

  const { data: project, error: projectErr } = await db
    .from('projects')
    .select('id, user_id')
    .eq('id', projectId)
    .eq('user_id', userId)
    .maybeSingle();

  if (projectErr) {
    throw new HttpError(500, 'SERVER_ERROR', projectErr.message);
  }
  if (!project) {
    throw new HttpError(404, 'NOT_FOUND', 'Project not found.');
  }

  const { data: assessments, error: assessErr } = await db
    .from('assessments')
    .select('id, status, archive_storage_path')
    .eq('project_id', projectId)
    .eq('user_id', userId);

  if (assessErr) {
    throw new HttpError(500, 'SERVER_ERROR', assessErr.message);
  }

  const assessmentRows = assessments ?? [];
  if (assessmentRows.some((a) => isActiveAssessmentStatus(a.status as string))) {
    throw new HttpError(
      409,
      'CONFLICT',
      'Cannot delete this project while an assessment run is queued or currently running. Wait for completion first.',
    );
  }

  const assessmentIds = assessmentRows.map((a) => a.id as string);
  const storageTargets: StorageObjectRemovalTarget[] = [];

  for (const row of assessmentRows) {
    if (typeof row.archive_storage_path === 'string' && row.archive_storage_path) {
      storageTargets.push({ bucket: 'project-archives', path: row.archive_storage_path });
    }
  }

  if (assessmentIds.length > 0) {
    const { data: reportRows, error: reportErr } = await db
      .from('reports')
      .select('storage_path')
      .in('assessment_id', assessmentIds)
      .eq('user_id', userId);

    if (reportErr) {
      throw new HttpError(500, 'SERVER_ERROR', reportErr.message);
    }
    for (const r of reportRows ?? []) {
      if (typeof r.storage_path === 'string' && r.storage_path) {
        storageTargets.push({ bucket: 'reports', path: r.storage_path });
      }
    }

    for (const aId of assessmentIds) {
      const screenshotPaths = await listAssessmentScreenshotPaths(db, userId, aId);
      for (const sPath of screenshotPaths) {
        storageTargets.push({ bucket: SCREENSHOT_BUCKET, path: sPath });
      }
    }
  }

  // Delete associated Storage files before committing DB delete so storage errors abort cleanly.
  const deletedStorageObjects = await removeStorageObjectsSafely(db, storageTargets);

  const rpcRes = await db.rpc('delete_project_transactional', {
    p_user_id: userId,
    p_project_id: projectId,
  });

  if (!rpcRes.error && rpcRes.data) {
    return {
      deletedProjectId: projectId,
      deletedAssessmentsCount: assessmentIds.length,
      deletedStorageObjects,
    };
  }

  if (rpcRes.error) {
    if (rpcRes.error.message?.includes('ASSESSMENT_IN_PROGRESS')) {
      throw new HttpError(
        409,
        'CONFLICT',
        'Cannot delete this project while an assessment run is queued or running.',
      );
    }
    if (rpcRes.error.message?.includes('NOT_FOUND')) {
      throw new HttpError(404, 'NOT_FOUND', 'Project not found.');
    }
    if (!isRpcMissingError(rpcRes.error)) {
      throw new HttpError(500, 'SERVER_ERROR', rpcRes.error.message);
    }
  }

  // Ordered fallback when migration 004 RPC is not yet installed in Supabase SQL Editor.
  const { error: evErr } = await db
    .from('activity_events')
    .delete()
    .eq('user_id', userId)
    .eq('project_id', projectId);
  if (evErr) throw new HttpError(500, 'SERVER_ERROR', evErr.message);

  if (assessmentIds.length > 0) {
    await db
      .from('reports')
      .update({ baseline_assessment_id: null })
      .in('baseline_assessment_id', assessmentIds)
      .eq('user_id', userId);
  }

  const { error: delProjectErr } = await db
    .from('projects')
    .delete()
    .eq('id', projectId)
    .eq('user_id', userId);

  if (delProjectErr) {
    throw new HttpError(500, 'SERVER_ERROR', delProjectErr.message);
  }

  await db.from('activity_events').insert({
    user_id: userId,
    project_id: null,
    event_type: 'auth',
    summary: 'Security audit: permanent project deletion completed.',
    metadata: { action: 'project_deleted', assessmentsRemoved: assessmentIds.length },
  });

  return {
    deletedProjectId: projectId,
    deletedAssessmentsCount: assessmentIds.length,
    deletedStorageObjects,
  };
}

export async function deleteAssessmentPermanently(params: {
  db: SupabaseClient;
  userId: string;
  assessmentId: string;
}): Promise<AssessmentDeletionResult> {
  const { db, userId, assessmentId } = params;

  const { data: assessment, error: fetchErr } = await db
    .from('assessments')
    .select('id, project_id, user_id, status, archive_storage_path')
    .eq('id', assessmentId)
    .eq('user_id', userId)
    .maybeSingle();

  if (fetchErr) {
    throw new HttpError(500, 'SERVER_ERROR', fetchErr.message);
  }
  if (!assessment) {
    throw new HttpError(404, 'NOT_FOUND', 'Assessment not found.');
  }

  if (isActiveAssessmentStatus(assessment.status as string)) {
    throw new HttpError(
      409,
      'CONFLICT',
      'Cannot delete an assessment that is currently queued or running. Wait for completion first.',
    );
  }

  const projectId = assessment.project_id as string;
  const storageTargets: StorageObjectRemovalTarget[] = [];

  if (typeof assessment.archive_storage_path === 'string' && assessment.archive_storage_path) {
    storageTargets.push({ bucket: 'project-archives', path: assessment.archive_storage_path });
  }

  const { data: reportRows, error: reportErr } = await db
    .from('reports')
    .select('storage_path')
    .eq('assessment_id', assessmentId)
    .eq('user_id', userId);

  if (reportErr) {
    throw new HttpError(500, 'SERVER_ERROR', reportErr.message);
  }
  for (const r of reportRows ?? []) {
    if (typeof r.storage_path === 'string' && r.storage_path) {
      storageTargets.push({ bucket: 'reports', path: r.storage_path });
    }
  }

  const screenshotPaths = await listAssessmentScreenshotPaths(db, userId, assessmentId);
  for (const sPath of screenshotPaths) {
    storageTargets.push({ bucket: SCREENSHOT_BUCKET, path: sPath });
  }

  const deletedStorageObjects = await removeStorageObjectsSafely(db, storageTargets);

  const rpcRes = await db.rpc('delete_assessment_transactional', {
    p_user_id: userId,
    p_assessment_id: assessmentId,
  });

  if (!rpcRes.error && rpcRes.data) {
    const payload = rpcRes.data as { remainingLatestAssessmentId?: string | null };
    return {
      deletedAssessmentId: assessmentId,
      projectId,
      remainingLatestAssessmentId: payload.remainingLatestAssessmentId ?? null,
      deletedStorageObjects,
    };
  }

  if (rpcRes.error) {
    if (rpcRes.error.message?.includes('ASSESSMENT_IN_PROGRESS')) {
      throw new HttpError(
        409,
        'CONFLICT',
        'Cannot delete an assessment that is currently queued or running.',
      );
    }
    if (rpcRes.error.message?.includes('NOT_FOUND')) {
      throw new HttpError(404, 'NOT_FOUND', 'Assessment not found.');
    }
    if (!isRpcMissingError(rpcRes.error)) {
      throw new HttpError(500, 'SERVER_ERROR', rpcRes.error.message);
    }
  }

  // Ordered fallback when migration 004 RPC is not yet installed
  await db
    .from('activity_events')
    .delete()
    .eq('user_id', userId)
    .filter('metadata->>assessmentId', 'eq', assessmentId);

  await db
    .from('reports')
    .update({ baseline_assessment_id: null })
    .eq('baseline_assessment_id', assessmentId)
    .eq('user_id', userId);

  const { error: delErr } = await db
    .from('assessments')
    .delete()
    .eq('id', assessmentId)
    .eq('user_id', userId);

  if (delErr) {
    throw new HttpError(500, 'SERVER_ERROR', delErr.message);
  }

  await db
    .from('projects')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', projectId)
    .eq('user_id', userId);

  const { data: remaining } = await db
    .from('assessments')
    .select('id')
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1);

  await db.from('activity_events').insert({
    user_id: userId,
    project_id: null,
    event_type: 'auth',
    summary: 'Security audit: permanent assessment deletion completed.',
    metadata: { action: 'assessment_deleted' },
  });

  return {
    deletedAssessmentId: assessmentId,
    projectId,
    remainingLatestAssessmentId: (remaining?.[0]?.id as string | undefined) ?? null,
    deletedStorageObjects,
  };
}

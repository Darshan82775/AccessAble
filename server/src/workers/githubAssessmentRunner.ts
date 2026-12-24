import {
  downloadRepositoryZipball,
  getInstallationAccessToken,
} from '../lib/githubApp.ts';
import { formatMemoryForLog, withHeavyJobLock } from '../lib/heavyJobController.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { type WcagTarget } from './accessibilityScanner.ts';
import { executeArchiveAssessmentJob } from './archiveAssessmentRunner.ts';

export async function executeGitHubAssessmentJob(params: {
  assessmentId: string;
  projectId: string;
  userId: string;
  installationId: string;
  repositorySlug: string;
  branch: string;
  wcagLevel: WcagTarget;
  includeKeyboardAudit?: boolean;
  includeScreenReaderSnapshot?: boolean;
}): Promise<void> {
  const db = getSupabaseServiceClient();
  if (!db) return;

  const [owner, repo] = params.repositorySlug.split('/');
  const jobStartedAt = Date.now();
  const logPrefix = `[github-scan:${params.assessmentId}]`;
  console.log(
    `${logPrefix} job_queued repo=${params.repositorySlug}@${params.branch} ${formatMemoryForLog()}`,
  );

  try {
    await withHeavyJobLock(
      {
        type: 'github_assessment',
        id: params.assessmentId,
        label: `${params.repositorySlug}@${params.branch}`,
      },
      async () => {
        console.log(
          `${logPrefix} job_started repo=${params.repositorySlug}@${params.branch} ${formatMemoryForLog()}`,
        );

        await db
          .from('assessments')
          .update({ status: 'running' })
          .eq('id', params.assessmentId);

        const token = await getInstallationAccessToken(db, params.installationId);
        let zipBuffer: Uint8Array | undefined = await downloadRepositoryZipball({
          token,
          owner,
          repo,
          ref: params.branch,
        });

        // Store snapshot in user's private Supabase Storage bucket for reproducible repair diffs & verification
        const storagePath = `${params.userId}/${Date.now()}-${repo.replace(/[^A-Za-z0-9._-]/g, '_')}.zip`;
        const { error: uploadErr } = await db.storage
          .from('project-archives')
          .upload(
            storagePath,
            Buffer.from(zipBuffer.buffer, zipBuffer.byteOffset, zipBuffer.byteLength),
            {
              contentType: 'application/zip',
              upsert: false,
            },
          );

        if (uploadErr) {
          throw new Error(`Failed to store repository source snapshot: ${uploadErr.message}`);
        }

        await db
          .from('assessments')
          .update({ archive_storage_path: storagePath })
          .eq('id', params.assessmentId);

        const archiveInput = zipBuffer;
        zipBuffer = undefined;

        await executeArchiveAssessmentJob({
          assessmentId: params.assessmentId,
          projectId: params.projectId,
          userId: params.userId,
          zipBuffer: archiveInput,
          archiveLabel: `${params.repositorySlug}@${params.branch}`,
          repositorySlug: params.repositorySlug,
          branch: params.branch,
          wcagLevel: params.wcagLevel,
          includeKeyboardAudit: params.includeKeyboardAudit ?? true,
          includeScreenReaderSnapshot: params.includeScreenReaderSnapshot ?? true,
        });

        console.log(
          `${logPrefix} job_completed durationMs=${Date.now() - jobStartedAt} ${formatMemoryForLog()}`,
        );
      },
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'GitHub repository source retrieval failed.';
    console.error(
      `${logPrefix} job_failed durationMs=${Date.now() - jobStartedAt} error="${message}" ${formatMemoryForLog()}`,
    );

    await db
      .from('assessments')
      .update({
        status: 'failed',
        error_message: message,
        completed_at: new Date().toISOString(),
      })
      .eq('id', params.assessmentId);

    await db.from('activity_events').insert({
      user_id: params.userId,
      project_id: params.projectId,
      event_type: 'assessment',
      summary: `GitHub assessment failed for ${params.repositorySlug}@${params.branch}: ${message}`,
      metadata: { assessmentId: params.assessmentId },
    });
  }
}

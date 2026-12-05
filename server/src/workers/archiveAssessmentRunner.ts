import fs from 'node:fs/promises';
import {
  createIsolatedTempDir,
  extractZipSafely,
  findProjectRoot,
  inspectExtractedProject,
  locateIssueInSource,
  runIsolatedBuild,
  startEphemeralStaticServer,
} from '../lib/archiveSandbox.ts';
import {
  formatMemoryForLog,
  registerTempPath,
  removePathSafely,
  throwIfShuttingDown,
  withHeavyJobLock,
} from '../lib/heavyJobController.ts';
import { persistInteractionContractRuns } from '../lib/persistContracts.ts';
import { persistAssessmentAIInsights } from '../lib/persistInsights.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { runAccessibilityScan, type WcagTarget } from './accessibilityScanner.ts';

export async function executeArchiveAssessmentJob(params: {
  assessmentId: string;
  projectId: string;
  userId: string;
  zipBuffer?: Uint8Array;
  zipFilePath?: string;
  archiveLabel: string;
  wcagLevel: WcagTarget;
  includeScreenReaderSnapshot?: boolean;
}): Promise<void> {
  const db = getSupabaseServiceClient();
  if (!db) {
    if (params.zipFilePath) {
      await removePathSafely(params.zipFilePath, `[archive:${params.assessmentId}]`);
    }
    return;
  }

  const jobStartedAt = Date.now();
  const logPrefix = `[archive:${params.assessmentId}]`;

  if (params.zipFilePath) {
    registerTempPath(params.zipFilePath);
  }

  console.log(`${logPrefix} job_queued archive="${params.archiveLabel}" ${formatMemoryForLog()}`);

  try {
    await withHeavyJobLock(
      {
        type: 'archive_assessment',
        id: params.assessmentId,
        label: params.archiveLabel,
      },
      async () => {
        console.log(`${logPrefix} job_started archive="${params.archiveLabel}" ${formatMemoryForLog()}`);

        await db
          .from('assessments')
          .update({ status: 'running' })
          .eq('id', params.assessmentId);

        const tempDir = await createIsolatedTempDir('accessable-archive-');
        registerTempPath(tempDir);
        let staticServer: { url: string; close: () => Promise<void> } | null = null;

        try {
          let zipBytes: Uint8Array | undefined = params.zipBuffer;
          if (!zipBytes && params.zipFilePath) {
            zipBytes = new Uint8Array(await fs.readFile(params.zipFilePath));
          }
          if (!zipBytes) {
            throw new Error('Archive bytes unavailable for assessment extraction.');
          }

          await extractZipSafely(zipBytes, tempDir);
          // Release ZIP byte buffers and temporary uploaded archive file before building or launching Chromium
          zipBytes = undefined;
          if (params.zipFilePath) {
            await removePathSafely(params.zipFilePath, logPrefix);
          }

          const projectRoot = await findProjectRoot(tempDir);
          throwIfShuttingDown('archive_build');
          let inspection = await inspectExtractedProject(projectRoot);

          if (inspection.hasPackageJson && inspection.hasBuildScript && !inspection.entryHtmlPath) {
            const buildRes = await runIsolatedBuild(projectRoot);
            if (!buildRes.ok) {
              throw new Error(buildRes.output);
            }
            inspection = await inspectExtractedProject(projectRoot);
          }

          if (!inspection.entryHtmlPath) {
            throw new Error(
              'No index.html entry point found (and no pre-built dist/ or build/ output detected).',
            );
          }

          throwIfShuttingDown('archive_scan');
          staticServer = await startEphemeralStaticServer(inspection.serveRoot);
          const scanResult = await runAccessibilityScan({
            targetUrl: staticServer.url,
            wcagLevel: params.wcagLevel,
            includeScreenReaderSnapshot: params.includeScreenReaderSnapshot ?? true,
            assessmentId: params.assessmentId,
          });

          const mappedIssues = await Promise.all(
            scanResult.issues.map(async (issue) => {
              const loc = await locateIssueInSource(projectRoot, issue.domSnippet, issue.selector);
              return {
                ...issue,
                filePath: loc?.filePath,
                lineNumber: loc?.lineNumber,
              };
            }),
          );

          let insertedIssues: Array<{
            id: string;
            rule_id: string;
            title: string;
            severity: string;
            wcag_criterion: string;
            selector: string;
            dom_snippet: string;
            page_url: string | null;
          }> = [];

          if (mappedIssues.length > 0) {
            const { data: rows, error: insertErr } = await db
              .from('issues')
              .insert(
                mappedIssues.map((issue) => ({
                  assessment_id: params.assessmentId,
                  project_id: params.projectId,
                  user_id: params.userId,
                  rule_id: issue.ruleId,
                  title: issue.title,
                  severity: issue.severity,
                  priority_score: issue.priorityScore,
                  priority_rationale: issue.priorityRationale,
                  blocks_critical_task: issue.blocksCriticalTask,
                  frequency_count: issue.frequencyCount,
                  finding_confidence: issue.findingConfidence,
                  category: issue.category,
                  wcag_criterion: issue.wcagCriterion,
                  wcag_level: issue.wcagLevel,
                  origin: issue.origin,
                  resolution_status: 'open',
                  selector: issue.selector,
                  dom_snippet: issue.domSnippet,
                  page_url: issue.pageUrl,
                  file_path: issue.filePath ?? null,
                  line_number: issue.lineNumber ?? null,
                  human_impact_summary: issue.humanImpactSummary,
                  affected_user_groups: issue.affectedUserGroups,
                  evidence: issue.evidence,
                })),
              )
              .select('id, rule_id, title, severity, wcag_criterion, selector, dom_snippet, page_url');

            if (insertErr) throw new Error(`Failed to persist archive issues: ${insertErr.message}`);
            insertedIssues = rows ?? [];
          }

          if (params.includeScreenReaderSnapshot !== false) {
            if (scanResult.screenReaderSnapshot.captureStatus === 'failed') {
              throw new Error(
                scanResult.screenReaderSnapshot.captureError ||
                  'Archive screen reader snapshot capture failed in both CDP and DOM fallback.',
              );
            }
            const { error: srErr } = await db.from('screen_reader_results').insert({
              assessment_id: params.assessmentId,
              user_id: params.userId,
              page_url: scanResult.screenReaderSnapshot.pageUrl,
              tree_snapshot: scanResult.screenReaderSnapshot.tree,
              landmarks: scanResult.screenReaderSnapshot.landmarks,
              headings: scanResult.screenReaderSnapshot.headings,
              focus_order: scanResult.screenReaderSnapshot.focusOrder,
              live_regions: scanResult.screenReaderSnapshot.liveRegions,
            });
            if (srErr) {
              throw new Error(`Failed to persist archive screen reader snapshot: ${srErr.message}`);
            }
          }

          await persistInteractionContractRuns({
            assessmentId: params.assessmentId,
            userId: params.userId,
            contracts: scanResult.interactionContracts,
            insertedIssues,
          });

          await persistAssessmentAIInsights({
            assessmentId: params.assessmentId,
            userId: params.userId,
            issues: insertedIssues,
          });

          await db
            .from('projects')
            .update({ framework: inspection.framework, updated_at: new Date().toISOString() })
            .eq('id', params.projectId);

          await db
            .from('assessments')
            .update({
              status: 'completed',
              framework_detected: inspection.framework,
              axe_version: scanResult.axeVersion,
              playwright_version: scanResult.playwrightVersion,
              completed_at: new Date().toISOString(),
            })
            .eq('id', params.assessmentId);

          await db.from('activity_events').insert({
            user_id: params.userId,
            project_id: params.projectId,
            event_type: 'assessment',
            summary: `Completed archive scan (${params.archiveLabel}, ${inspection.framework}): ${mappedIssues.length} finding(s)`,
            metadata: { assessmentId: params.assessmentId },
          });

          console.log(
            `${logPrefix} job_completed durationMs=${Date.now() - jobStartedAt} issues=${mappedIssues.length} ${formatMemoryForLog()}`,
          );
        } finally {
          if (staticServer) await staticServer.close().catch(() => undefined);
          await removePathSafely(tempDir, logPrefix);
        }
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Archive assessment failed.';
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
  } finally {
    if (params.zipFilePath) await removePathSafely(params.zipFilePath, logPrefix);
  }
}

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createIsolatedTempDir,
  extractZipSafely,
  findProjectRoot,
  inspectExtractedProject,
  locateIssueInSource,
  runIsolatedBuild,
  startEphemeralStaticServer,
} from '../lib/archiveSandbox.ts';
import { normalizeAndDeduplicateIssues } from '../lib/issueNormalization.ts';
import {
  formatMemoryForLog,
  registerTempPath,
  removePathSafely,
  throwIfShuttingDown,
  withHeavyJobLock,
} from '../lib/heavyJobController.ts';
import { persistInteractionContractRuns } from '../lib/persistContracts.ts';
import { persistAssessmentAIInsights } from '../lib/persistInsights.ts';
import {
  uploadAssessmentStageScreenshot,
  uploadIssueScreenshotsToStorage,
} from '../lib/screenshotStorage.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import {
  runAccessibilityScan,
  type ScanExecutionResult,
  type ScannedIssue,
  type WcagTarget,
} from './accessibilityScanner.ts';
import {
  analyzeRepositorySourceAccessibility,
  buildModeCapabilities,
  type ScanCoverageTelemetry,
} from './sourceAccessibilityAnalyzer.ts';

export type KeyboardAuditStatus = 'completed' | 'partial' | 'unsupported_source_only' | 'not_run';

export function computeKeyboardAuditStatus(params: {
  requested: boolean;
  isGenuinelyRendered: boolean;
  keyboardAudit?: { tabSequence: unknown[]; shiftTabVerified: boolean } | null;
}): KeyboardAuditStatus {
  if (!params.requested) return 'not_run';
  if (!params.isGenuinelyRendered) return 'unsupported_source_only';
  if (!params.keyboardAudit) return 'not_run';
  if (!params.keyboardAudit.shiftTabVerified || params.keyboardAudit.tabSequence.length === 0) {
    return 'partial';
  }
  return 'completed';
}

export async function executeArchiveAssessmentJob(params: {
  assessmentId: string;
  projectId: string;
  userId: string;
  zipBuffer?: Uint8Array;
  zipFilePath?: string;
  archiveLabel: string;
  repositorySlug?: string;
  branch?: string;
  wcagLevel: WcagTarget;
  includeKeyboardAudit?: boolean;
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

          const hasNodeModules = await fs
            .stat(path.join(projectRoot, 'node_modules'))
            .then((s) => s.isDirectory())
            .catch(() => false);

          const sourceAnalysis = await analyzeRepositorySourceAccessibility(
            projectRoot,
            params.repositorySlug
              ? `https://github.com/${params.repositorySlug}`
              : `archive://${params.archiveLabel}`,
          );

          const limitations: string[] = [...sourceAnalysis.limitations];
          let buildAttemptedAndSucceeded = false;

          if (
            inspection.hasPackageJson &&
            inspection.hasBuildScript &&
            !inspection.hasCompiledDist &&
            hasNodeModules
          ) {
            const buildRes = await runIsolatedBuild(projectRoot);
            if (buildRes.ok) {
              buildAttemptedAndSucceeded = true;
              inspection = await inspectExtractedProject(projectRoot);
            } else {
              limitations.push(
                `Isolated build did not complete (${buildRes.output.slice(0, 160)}); falling back to static source & HTML analysis.`,
              );
            }
          } else if (
            inspection.hasPackageJson &&
            inspection.usesUnbuiltModuleEntry &&
            !inspection.hasCompiledDist
          ) {
            limitations.push(
              hasNodeModules
                ? 'Repository relies on an uncompiled module entrypoint without pre-built dist/ output; runtime SPA bundle checks are partial.'
                : 'Repository does not commit pre-built dist/ output or node_modules (network npm install is disabled in the isolated sandbox). UI components (.jsx/.tsx/.html) were analyzed statically, while Playwright audited the root entry HTML shell.',
            );
          }

          if (!inspection.entryHtmlPath && sourceAnalysis.filesScanned === 0) {
            throw new Error(
              'No index.html entry point or analyzable UI source files (.html/.jsx/.tsx/.vue/.svelte) found in this archive or repository.',
            );
          }

          throwIfShuttingDown('archive_scan');
          let scanResult: ScanExecutionResult | null = null;
          const wantsKeyboardAudit = params.includeKeyboardAudit !== false;
          const isGenuinelyRendered =
            Boolean(inspection.entryHtmlPath) &&
            (!inspection.usesUnbuiltModuleEntry ||
              inspection.hasCompiledDist ||
              buildAttemptedAndSucceeded);

          if (inspection.entryHtmlPath) {
            staticServer = await startEphemeralStaticServer(inspection.serveRoot);
            scanResult = await runAccessibilityScan({
              targetUrl: staticServer.url,
              wcagLevel: params.wcagLevel,
              includeKeyboardAudit: wantsKeyboardAudit && isGenuinelyRendered,
              includeScreenReaderSnapshot: params.includeScreenReaderSnapshot ?? true,
              assessmentId: params.assessmentId,
            });
          } else {
            limitations.push(
              'No static index.html entry file found for browser launch; accessibility findings reflect static HTML/JSX/TSX source analysis only.',
            );
          }

          if (wantsKeyboardAudit && !isGenuinelyRendered) {
            limitations.push(
              'Keyboard interaction testing marked unsupported (source-only): project requires compiled build output (dist/) before live Tab/Shift+Tab traversal can execute.',
            );
          }

          const keyboardAudit = isGenuinelyRendered ? scanResult?.keyboardAudit : undefined;
          const keyboardAuditStatus = computeKeyboardAuditStatus({
            requested: wantsKeyboardAudit,
            isGenuinelyRendered,
            keyboardAudit,
          });

          const browserIssues = await Promise.all(
            (scanResult?.issues ?? []).map(async (issue) => {
              const loc = await locateIssueInSource(projectRoot, issue.domSnippet, issue.selector);
              return {
                ...issue,
                filePath: loc?.filePath,
                lineNumber: loc?.lineNumber,
              };
            }),
          );

          const rawCombinedIssues: Array<
            ScannedIssue & { filePath?: string; lineNumber?: number }
          > = [...browserIssues, ...sourceAnalysis.issues];

          const mappedIssues = normalizeAndDeduplicateIssues(rawCombinedIssues);
          mappedIssues.sort((a, b) => b.priorityScore - a.priorityScore);

          const rulesExecuted = Array.from(
            new Set([
              ...(scanResult?.rulesExecuted ?? []),
              ...sourceAnalysis.rulesExecuted,
            ]),
          );
          const pagesScanned = scanResult ? 1 : 0;
          const pagesDiscovered = inspection.entryHtmlPath ? 1 : 0;
          const totalElementsInspected =
            (scanResult?.elementsInspected ?? 0) + sourceAnalysis.elementsInspected;

          const scanCoverage: ScanCoverageTelemetry = {
            repositorySlug: params.repositorySlug,
            branch: params.branch,
            archiveLabel: params.archiveLabel,
            filesDiscovered: sourceAnalysis.filesDiscovered,
            filesScanned: sourceAnalysis.filesScanned,
            filesSkippedCount: sourceAnalysis.filesSkippedCount,
            filesSkipped: sourceAnalysis.filesSkipped,
            scannedFiles: sourceAnalysis.scannedFiles.slice(0, 60),
            pagesDiscovered,
            pagesScanned,
            rulesExecuted,
            elementsInspected: totalElementsInspected,
            completionStatus:
              mappedIssues.length === 0
                ? 'no_issues_found'
                : limitations.length > 0 && !buildAttemptedAndSucceeded && !inspection.hasCompiledDist
                  ? 'partial_static_source'
                  : 'complete',
            limitations,
            modeCapabilities: buildModeCapabilities({
              mode: params.repositorySlug ? 'github' : 'archive',
              isRendered: isGenuinelyRendered,
              pagesScanned,
              keyboardStatus: keyboardAuditStatus,
              screenReaderIncluded: params.includeScreenReaderSnapshot !== false,
              screenshotsCaptured:
                isGenuinelyRendered &&
                mappedIssues.some((i) => Boolean(i._pendingScreenshotBuffer)),
            }),
          };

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

          if (isGenuinelyRendered && scanResult?.baselineScreenshotBuffer) {
            const baseBuf = scanResult.baselineScreenshotBuffer;
            delete scanResult.baselineScreenshotBuffer;
            const baseUpload = await uploadAssessmentStageScreenshot({
              userId: params.userId,
              assessmentId: params.assessmentId,
              stage: 'original_assessment',
              filename: 'original_assessment.jpg',
              buffer: baseBuf,
              pageUrl: scanResult.pageUrl,
              dbClient: db,
            });
            if (baseUpload.meta) {
              (scanCoverage as unknown as Record<string, unknown>).baselineScreenshot =
                baseUpload.meta;
            }
          }

          if (mappedIssues.length > 0) {
            if (!isGenuinelyRendered) {
              for (const issue of mappedIssues) {
                delete issue._pendingScreenshotBuffer;
                if (!issue.evidence.screenshot && !issue.evidence.screenshotReason) {
                  issue.evidence.screenshotReason =
                    'Screenshot not captured: unbuilt source-only project without rendered browser DOM.';
                }
              }
            } else {
              await uploadIssueScreenshotsToStorage({
                userId: params.userId,
                assessmentId: params.assessmentId,
                issues: mappedIssues,
                stage: 'issue_highlighted',
                dbClient: db,
              });
            }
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

          if (params.includeScreenReaderSnapshot !== false && scanResult) {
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
            contracts: scanResult?.interactionContracts ?? [],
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
              axe_version: scanResult?.axeVersion ?? 'static-source-analyzer',
              playwright_version: scanResult?.playwrightVersion ?? 'not-invoked-static-source',
              completed_at: new Date().toISOString(),
            })
            .eq('id', params.assessmentId);

          await db.from('activity_events').insert({
            user_id: params.userId,
            project_id: params.projectId,
            event_type: 'assessment',
            summary: `Completed archive scan (${params.archiveLabel}, ${inspection.framework}): ${mappedIssues.length} finding(s) across ${sourceAnalysis.filesScanned} file(s)`,
            metadata: {
              assessmentId: params.assessmentId,
              scanCoverage,
              keyboardAudit: keyboardAudit ?? null,
              keyboardAuditStatus,
            },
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

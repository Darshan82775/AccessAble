import { isGeminiConfigured } from '../config/env.ts';
import { formatMemoryForLog, withHeavyJobLock } from '../lib/heavyJobController.ts';
import { persistInteractionContractRuns } from '../lib/persistContracts.ts';
import { persistAssessmentAIInsights } from '../lib/persistInsights.ts';
import {
  uploadAssessmentStageScreenshot,
  uploadIssueScreenshotsToStorage,
} from '../lib/screenshotStorage.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import {
  runAccessibilityScan,
  type KeyboardInteractionRecord,
  type ScanAuthConfig,
  type ScanExecutionResult,
  type WcagTarget,
} from './accessibilityScanner.ts';
import { computeKeyboardAuditStatus } from './archiveAssessmentRunner.ts';
import { executeMultiPageCrawl, type MultiPageCrawlConfig } from './multiPageCrawler.ts';
import { buildModeCapabilities } from './sourceAccessibilityAnalyzer.ts';

export async function executeAssessmentJob(params: {
  assessmentId: string;
  projectId: string;
  userId: string;
  targetUrl: string;
  wcagLevel: WcagTarget;
  includeKeyboardAudit?: boolean;
  includeScreenReaderSnapshot: boolean;
  viewportPreset: 'desktop' | 'mobile' | 'both';
  crawlConfig?: MultiPageCrawlConfig;
  authConfig?: ScanAuthConfig;
}): Promise<void> {
  const db = getSupabaseServiceClient();
  if (!db) return;

  const jobStartedAt = Date.now();
  console.log(
    `[assessment:${params.assessmentId}] job_queued target=${params.targetUrl} wcag=${params.wcagLevel} viewport=${params.viewportPreset} ${formatMemoryForLog()}`,
  );

  try {
    await withHeavyJobLock(
      {
        type: 'url_assessment',
        id: params.assessmentId,
        label: params.targetUrl,
      },
      async () => {
        console.log(
          `[assessment:${params.assessmentId}] job_started target=${params.targetUrl} ${formatMemoryForLog()}`,
        );

        await db
          .from('assessments')
          .update({ status: 'running' })
          .eq('id', params.assessmentId);

        const viewport =
          params.viewportPreset === 'mobile'
            ? { width: 390, height: 844 }
            : { width: 1440, height: 900 };

        const maxPages = params.crawlConfig?.maxPages ?? 1;
        let scanResult: ScanExecutionResult;
        let issuesToPersist: ScanExecutionResult['issues'];
        let keyboardAudit: KeyboardInteractionRecord | undefined;
        let scanCoveragePayload: Record<string, unknown>;

        if (maxPages > 1) {
          const crawl = await executeMultiPageCrawl({
            entryUrl: params.targetUrl,
            wcagLevel: params.wcagLevel,
            includeScreenReaderSnapshot: params.includeScreenReaderSnapshot,
            includeKeyboardAudit: params.includeKeyboardAudit ?? true,
            viewport,
            crawlConfig: params.crawlConfig,
            authConfig: params.authConfig,
            assessmentId: params.assessmentId,
          });
          scanResult = crawl.primaryResult;
          issuesToPersist = crawl.combinedIssues;
          keyboardAudit = crawl.keyboardAudit;
          scanCoveragePayload = crawl.scanCoverage as unknown as Record<string, unknown>;
        } else {
          scanResult = await runAccessibilityScan({
            targetUrl: params.targetUrl,
            wcagLevel: params.wcagLevel,
            includeScreenReaderSnapshot: params.includeScreenReaderSnapshot,
            includeKeyboardAudit: params.includeKeyboardAudit ?? true,
            captureScreenshots: true,
            viewport,
            authConfig: params.authConfig,
            enforcePublicSsrf: true,
            assessmentId: params.assessmentId,
          });
          issuesToPersist = scanResult.issues;
          keyboardAudit = scanResult.keyboardAudit;
          const singleKeyboardStatus = computeKeyboardAuditStatus({
            requested: params.includeKeyboardAudit !== false,
            isGenuinelyRendered: true,
            keyboardAudit,
          });
          scanCoveragePayload = {
            archiveLabel: scanResult.pageUrl,
            filesDiscovered: 0,
            filesScanned: 0,
            filesSkippedCount: 0,
            filesSkipped: [],
            scannedFiles: [scanResult.pageUrl],
            pagesDiscovered: 1 + (scanResult.discoveredLinks?.length ?? 0),
            pagesScanned: 1,
            rulesExecuted: scanResult.rulesExecuted ?? [],
            elementsInspected: scanResult.elementsInspected ?? 0,
            completionStatus: issuesToPersist.length === 0 ? 'no_issues_found' : 'complete',
            limitations: [
              'Single-page initial load scan; increase Max Pages in Multi-Page Crawl to scan linked routes.',
            ],
            modeCapabilities: buildModeCapabilities({
              mode: 'url',
              isRendered: true,
              pagesScanned: 1,
              maxPagesConfigured: 1,
              keyboardStatus: singleKeyboardStatus,
              screenReaderIncluded: params.includeScreenReaderSnapshot,
              screenshotsCaptured: issuesToPersist.some((i) => Boolean(i._pendingScreenshotBuffer)),
            }),
            pageResults: [
              {
                url: scanResult.pageUrl,
                pageTitle: scanResult.pageTitle,
                issuesCount: issuesToPersist.length,
                elementsInspected: scanResult.elementsInspected,
              },
            ],
          };
        }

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

        let baselineScreenshotMeta: Record<string, unknown> | undefined;
        if (scanResult.baselineScreenshotBuffer) {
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
            baselineScreenshotMeta = baseUpload.meta as unknown as Record<string, unknown>;
          }
        }
        if (baselineScreenshotMeta) {
          scanCoveragePayload.baselineScreenshot = baselineScreenshotMeta;
        }

        if (issuesToPersist.length > 0) {
          await uploadIssueScreenshotsToStorage({
            userId: params.userId,
            assessmentId: params.assessmentId,
            issues: issuesToPersist,
            stage: 'issue_highlighted',
            dbClient: db,
          });
          const { data: issueRows, error: issueErr } = await db
            .from('issues')
            .insert(
              issuesToPersist.map((issue) => ({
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
                human_impact_summary: issue.humanImpactSummary,
                affected_user_groups: issue.affectedUserGroups,
                evidence: issue.evidence,
              })),
            )
            .select('id, rule_id, title, severity, wcag_criterion, selector, dom_snippet, page_url');

          if (issueErr) throw new Error(`Failed to persist issues: ${issueErr.message}`);
          insertedIssues = issueRows ?? [];
        }

        if (params.includeScreenReaderSnapshot) {
          if (scanResult.screenReaderSnapshot.captureStatus === 'failed') {
            throw new Error(
              scanResult.screenReaderSnapshot.captureError ||
                'Screen reader snapshot capture failed in both CDP and DOM fallback.',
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
            throw new Error(`Failed to persist screen reader snapshot: ${srErr.message}`);
          }
        }

        await persistInteractionContractRuns({
          assessmentId: params.assessmentId,
          userId: params.userId,
          contracts: scanResult.interactionContracts,
          insertedIssues,
        });

        const { generatedCount: generatedInsightsCount, lastError: lastGeminiError } =
          await persistAssessmentAIInsights({
            assessmentId: params.assessmentId,
            userId: params.userId,
            issues: insertedIssues,
          });

        await db
          .from('projects')
          .update({ updated_at: new Date().toISOString() })
          .eq('id', params.projectId);

        await db
          .from('assessments')
          .update({
            status: 'completed',
            axe_version: scanResult.axeVersion,
            playwright_version: scanResult.playwrightVersion,
            completed_at: new Date().toISOString(),
          })
          .eq('id', params.assessmentId);

        const insightSuffix =
          isGeminiConfigured() && insertedIssues.length > 0
            ? generatedInsightsCount > 0
              ? `, ${generatedInsightsCount} AI insight(s) generated`
              : `, AI insight generation failed (${lastGeminiError ?? 'unavailable'})`
            : '';

        const keyboardAuditStatus = computeKeyboardAuditStatus({
          requested: params.includeKeyboardAudit !== false,
          isGenuinelyRendered: true,
          keyboardAudit,
        });

        await db.from('activity_events').insert({
          user_id: params.userId,
          project_id: params.projectId,
          event_type: 'assessment',
          summary: `Completed WCAG ${params.wcagLevel} scan of ${scanResult.pageUrl}: ${issuesToPersist.length} finding(s) recorded across ${String(scanCoveragePayload.pagesScanned ?? 1)} page(s)${insightSuffix}`,
          metadata: {
            assessmentId: params.assessmentId,
            scanCoverage: scanCoveragePayload,
            keyboardAudit: keyboardAudit ?? null,
            keyboardAuditStatus,
          },
        });
        console.log(
          `[assessment:${params.assessmentId}] job_completed durationMs=${Date.now() - jobStartedAt} issues=${scanResult.issues.length} ${formatMemoryForLog()}`,
        );
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Accessibility scan failed.';
    console.error(
      `[assessment:${params.assessmentId}] job_failed durationMs=${Date.now() - jobStartedAt} error="${message}" ${formatMemoryForLog()}`,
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
      summary: `Assessment failed for ${params.targetUrl}: ${message}`,
      metadata: { assessmentId: params.assessmentId },
    });
  }
}

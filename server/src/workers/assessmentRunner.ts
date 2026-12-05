import { isGeminiConfigured } from '../config/env.ts';
import { formatMemoryForLog, withHeavyJobLock } from '../lib/heavyJobController.ts';
import { persistInteractionContractRuns } from '../lib/persistContracts.ts';
import { persistAssessmentAIInsights } from '../lib/persistInsights.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { runAccessibilityScan, type WcagTarget } from './accessibilityScanner.ts';

export async function executeAssessmentJob(params: {
  assessmentId: string;
  projectId: string;
  userId: string;
  targetUrl: string;
  wcagLevel: WcagTarget;
  includeScreenReaderSnapshot: boolean;
  viewportPreset: 'desktop' | 'mobile' | 'both';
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

        const scanResult = await runAccessibilityScan({
          targetUrl: params.targetUrl,
          wcagLevel: params.wcagLevel,
          includeScreenReaderSnapshot: params.includeScreenReaderSnapshot,
          viewport,
          assessmentId: params.assessmentId,
        });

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

        if (scanResult.issues.length > 0) {
          const { data: issueRows, error: issueErr } = await db
            .from('issues')
            .insert(
              scanResult.issues.map((issue) => ({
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

        await db.from('activity_events').insert({
          user_id: params.userId,
          project_id: params.projectId,
          event_type: 'assessment',
          summary: `Completed WCAG ${params.wcagLevel} scan of ${scanResult.pageUrl}: ${scanResult.issues.length} finding(s) recorded${insightSuffix}`,
          metadata: { assessmentId: params.assessmentId },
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

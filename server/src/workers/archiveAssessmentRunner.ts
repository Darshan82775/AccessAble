import {
  createIsolatedTempDir,
  extractZipSafely,
  findProjectRoot,
  inspectExtractedProject,
  locateIssueInSource,
  removeDirSafe,
  runIsolatedBuild,
  startEphemeralStaticServer,
} from '../lib/archiveSandbox.ts';
import { persistInteractionContractRuns } from '../lib/persistContracts.ts';
import { persistAssessmentAIInsights } from '../lib/persistInsights.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { runAccessibilityScan, type WcagTarget } from './accessibilityScanner.ts';

export async function executeArchiveAssessmentJob(params: {
  assessmentId: string;
  projectId: string;
  userId: string;
  zipBuffer: Uint8Array;
  archiveLabel: string;
  wcagLevel: WcagTarget;
  includeScreenReaderSnapshot?: boolean;
}): Promise<void> {
  const db = getSupabaseServiceClient();
  if (!db) return;

  const tempDir = await createIsolatedTempDir('accessable-archive-');
  let staticServer: { url: string; close: () => Promise<void> } | null = null;

  try {
    await db
      .from('assessments')
      .update({ status: 'running' })
      .eq('id', params.assessmentId);

    await extractZipSafely(params.zipBuffer, tempDir);
    const projectRoot = await findProjectRoot(tempDir);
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

    staticServer = await startEphemeralStaticServer(inspection.serveRoot);
    const scanResult = await runAccessibilityScan({
      targetUrl: staticServer.url,
      wcagLevel: params.wcagLevel,
      includeScreenReaderSnapshot: params.includeScreenReaderSnapshot ?? true,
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

    await db.from('screen_reader_results').insert({
      assessment_id: params.assessmentId,
      user_id: params.userId,
      page_url: scanResult.screenReaderSnapshot.pageUrl,
      tree_snapshot: scanResult.screenReaderSnapshot.tree,
      landmarks: scanResult.screenReaderSnapshot.landmarks,
      headings: scanResult.screenReaderSnapshot.headings,
      focus_order: scanResult.screenReaderSnapshot.focusOrder,
      live_regions: scanResult.screenReaderSnapshot.liveRegions,
    });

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
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Archive assessment failed.';
    await db
      .from('assessments')
      .update({
        status: 'failed',
        error_message: message,
        completed_at: new Date().toISOString(),
      })
      .eq('id', params.assessmentId);
  } finally {
    if (staticServer) await staticServer.close().catch(() => undefined);
    await removeDirSafe(tempDir);
  }
}

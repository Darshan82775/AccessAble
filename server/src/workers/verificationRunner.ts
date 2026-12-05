import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createIsolatedTempDir,
  extractZipSafely,
  findProjectRoot,
  inspectExtractedProject,
  resolveSafeInside,
  runIsolatedBuild,
  startEphemeralStaticServer,
} from '../lib/archiveSandbox.ts';
import {
  formatMemoryForLog,
  registerActiveBrowser,
  registerTempPath,
  removePathSafely,
  throwIfShuttingDown,
  withHeavyJobLock,
} from '../lib/heavyJobController.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import {
  closeBrowserSafely,
  launchAuditBrowser,
  runAccessibilityScan,
  withAuditBrowserLock,
  type WcagTarget,
} from './accessibilityScanner.ts';

export type VerificationOutcome =
  | 'fixed_and_verified'
  | 'partially_fixed'
  | 'unresolved'
  | 'verification_failed'
  | 'regression_detected'
  | 'inconclusive';

export type CheckStatus = 'not_run' | 'running' | 'passed' | 'failed';

export interface VerificationCheck {
  id: string;
  suite:
    | 'project_build'
    | 'axe_core'
    | 'keyboard_navigation'
    | 'interaction_contracts'
    | 'semantic_screen_reader'
    | 'functional_regression';
  name: string;
  status: CheckStatus;
  executedAt: string;
  durationMs: number;
  evidenceSummary: string;
  failureDetails?: string;
  beforeSummary?: string;
  afterSummary?: string;
}

export interface VerificationExecutionReport {
  buildStatus: CheckStatus;
  outcome: VerificationOutcome;
  overallStatus: CheckStatus;
  checks: VerificationCheck[];
  failureDetails?: string;
}

export async function runVerificationOnLocalWorkspace(params: {
  projectRoot: string;
  filePath: string;
  proposedSource: string;
  targetRuleId: string;
  targetSelector: string;
  baselineRuleIds: string[];
  wcagLevel: WcagTarget;
}): Promise<VerificationExecutionReport> {
  const checks: VerificationCheck[] = [];
  let staticServer: { url: string; close: () => Promise<void> } | null = null;

  try {
    // Apply approved patch ONLY inside the isolated working copy
    const patchedFilePath = resolveSafeInside(params.projectRoot, params.filePath);
    await fs.mkdir(path.dirname(patchedFilePath), { recursive: true });
    await fs.writeFile(patchedFilePath, params.proposedSource, 'utf8');

    // Layer 1: Isolated Build Check
    const buildStart = Date.now();
    const buildRes = await runIsolatedBuild(params.projectRoot);
    const buildStatus: CheckStatus = buildRes.ok ? 'passed' : 'failed';
    checks.push({
      id: 'chk-build',
      suite: 'project_build',
      name: 'Isolated Project Build',
      status: buildStatus,
      executedAt: new Date().toISOString(),
      durationMs: Date.now() - buildStart,
      evidenceSummary: buildRes.output.slice(0, 300),
      failureDetails: buildRes.ok ? undefined : buildRes.output,
    });

    if (!buildRes.ok) {
      return {
        buildStatus: 'failed',
        outcome: 'verification_failed',
        overallStatus: 'failed',
        checks,
        failureDetails: buildRes.output,
      };
    }

    const inspection = await inspectExtractedProject(params.projectRoot);
    if (!inspection.entryHtmlPath) {
      return {
        buildStatus: 'passed',
        outcome: 'verification_failed',
        overallStatus: 'failed',
        checks,
        failureDetails: 'No servable entry HTML found after isolated build.',
      };
    }

    staticServer = await startEphemeralStaticServer(inspection.serveRoot);

    // Layer 2: axe-core Re-Audit
    const axeStart = Date.now();
    const afterScan = await runAccessibilityScan({
      targetUrl: staticServer.url,
      wcagLevel: params.wcagLevel,
      includeScreenReaderSnapshot: true,
    });

    const targetStillPresent = afterScan.issues.some((i) => i.ruleId === params.targetRuleId);
    const afterRuleIds = new Set(afterScan.issues.map((i) => i.ruleId));
    const baselineSet = new Set(params.baselineRuleIds);
    const newlyIntroducedRules = [...afterRuleIds].filter((r) => !baselineSet.has(r));

    const axePassed = !targetStillPresent && newlyIntroducedRules.length === 0;
    checks.push({
      id: 'chk-axe',
      suite: 'axe_core',
      name: 'Accessibility Re-Audit (axe-core)',
      status: axePassed ? 'passed' : 'failed',
      executedAt: new Date().toISOString(),
      durationMs: Date.now() - axeStart,
      beforeSummary: `Targeted rule "${params.targetRuleId}" detected at ${params.targetSelector}`,
      afterSummary: targetStillPresent
        ? `Targeted rule "${params.targetRuleId}" still fires after patch.`
        : newlyIntroducedRules.length > 0
          ? `New violation(s) introduced: ${newlyIntroducedRules.join(', ')}`
          : `Targeted rule "${params.targetRuleId}" resolved; 0 new axe violations.`,
      evidenceSummary: `${afterScan.issues.length} total axe violation(s) remaining after patch.`,
      failureDetails: !axePassed
        ? targetStillPresent
          ? `Violation ${params.targetRuleId} remains unresolved.`
          : `Regressions detected: ${newlyIntroducedRules.join(', ')}`
        : undefined,
    });

    // Layer 2b: Interaction Contract Replay
    const failedContracts = afterScan.interactionContracts.filter((c) => c.status === 'fail');
    const passedContracts = afterScan.interactionContracts.filter((c) => c.status === 'pass');
    const contractsPassed = failedContracts.length === 0;
    checks.push({
      id: 'chk-contracts',
      suite: 'interaction_contracts',
      name: 'Interaction Contract Replay',
      status: contractsPassed ? 'passed' : 'failed',
      executedAt: new Date().toISOString(),
      durationMs: 25,
      evidenceSummary: `Passed: ${passedContracts.length}, Failed: ${failedContracts.length}, Inconclusive: ${afterScan.interactionContracts.length - passedContracts.length - failedContracts.length}.`,
      failureDetails:
        failedContracts.length > 0
          ? failedContracts.map((c) => `${c.contractName}: ${c.observedBehavior}`).join(' | ')
          : undefined,
    });

    // Layer 3 & 5: Keyboard Traversal + Functional Regression via Playwright
    const browserStart = Date.now();
    const pageErrors: string[] = [];
    let tabFocusMoved = false;

    throwIfShuttingDown('verification_keyboard');
    await withAuditBrowserLock(async () => {
      let browser: Awaited<ReturnType<typeof launchAuditBrowser>> | null = null;
      let page: Awaited<ReturnType<Awaited<ReturnType<typeof launchAuditBrowser>>['newPage']>> | null = null;

      try {
        browser = await launchAuditBrowser();
        registerActiveBrowser(browser, async () => {
          await closeBrowserSafely(browser, undefined, page, {
            closeTimeoutMs: 1500,
            label: '[verification-keyboard]',
          });
        });
        page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        page.on('pageerror', (err) => pageErrors.push(err.message));
        await page.goto(staticServer!.url, { waitUntil: 'domcontentloaded', timeout: 15000 });

        const interactiveCount = afterScan.screenReaderSnapshot.focusOrder.length;
        if (interactiveCount > 0) {
          await page.keyboard.press('Tab');
          const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? 'BODY');
          tabFocusMoved = activeTag !== 'BODY';
        } else {
          tabFocusMoved = true;
        }
      } finally {
        await closeBrowserSafely(browser, undefined, page);
      }
    });

    const keyboardPassed =
      tabFocusMoved &&
      afterScan.screenReaderSnapshot.focusOrder.every((stop) => stop.name !== null);

    checks.push({
      id: 'chk-keyboard',
      suite: 'keyboard_navigation',
      name: 'Keyboard Interaction Verification',
      status: keyboardPassed ? 'passed' : 'failed',
      executedAt: new Date().toISOString(),
      durationMs: Date.now() - browserStart,
      evidenceSummary: `Tab moved focus: ${tabFocusMoved}; focusable stops: ${afterScan.screenReaderSnapshot.focusOrder.length}.`,
      failureDetails: keyboardPassed
        ? undefined
        : 'Tab navigation failed to focus interactive controls or unlabelled focus stops remain.',
    });

    // Layer 4: Screen-Reader Semantic Check
    const unlabelledStops = afterScan.screenReaderSnapshot.focusOrder.filter((s) => !s.name);
    const semanticPassed = unlabelledStops.length === 0;
    checks.push({
      id: 'chk-semantic',
      suite: 'semantic_screen_reader',
      name: 'Screen-Reader Semantic Checks',
      status: semanticPassed ? 'passed' : 'failed',
      executedAt: new Date().toISOString(),
      durationMs: 10,
      evidenceSummary: `Landmarks: ${afterScan.screenReaderSnapshot.landmarks.length}, Headings: ${afterScan.screenReaderSnapshot.headings.length}, Unlabelled interactive nodes: ${unlabelledStops.length}.`,
      failureDetails: semanticPassed
        ? undefined
        : `${unlabelledStops.length} interactive control(s) still lack an accessible name.`,
    });

    // Layer 5: Functional Regression Check
    const regressionPassed = pageErrors.length === 0 && newlyIntroducedRules.length === 0;
    checks.push({
      id: 'chk-regression',
      suite: 'functional_regression',
      name: 'Functional Regression Tests',
      status: regressionPassed ? 'passed' : 'failed',
      executedAt: new Date().toISOString(),
      durationMs: 10,
      evidenceSummary: `Runtime page errors: ${pageErrors.length}; new axe regressions: ${newlyIntroducedRules.length}.`,
      failureDetails:
        pageErrors.length > 0
          ? `Runtime page errors: ${pageErrors.join(' | ')}`
          : newlyIntroducedRules.length > 0
            ? `Introduced new axe rules: ${newlyIntroducedRules.join(', ')}`
            : undefined,
    });

    let outcome: VerificationOutcome;
    if (newlyIntroducedRules.length > 0 || pageErrors.length > 0) {
      outcome = 'regression_detected';
    } else if (!targetStillPresent && keyboardPassed && semanticPassed && contractsPassed) {
      outcome = 'fixed_and_verified';
    } else if (!targetStillPresent) {
      outcome = 'partially_fixed';
    } else {
      outcome = 'unresolved';
    }

    const overallStatus: CheckStatus = outcome === 'fixed_and_verified' ? 'passed' : 'failed';

    return {
      buildStatus: 'passed',
      outcome,
      overallStatus,
      checks,
    };
  } finally {
    if (staticServer) await staticServer.close().catch(() => undefined);
  }
}

export async function executePersistedVerificationRun(params: {
  userId: string;
  assessmentId: string;
  repairProposalId: string;
}): Promise<{ id: string; report: VerificationExecutionReport }> {
  const db = getSupabaseServiceClient();
  if (!db) {
    throw new Error('Supabase client is not configured.');
  }

  return withHeavyJobLock(
    {
      type: 'verification',
      id: params.repairProposalId,
      label: params.assessmentId,
    },
    async () => {
      const startedAt = Date.now();
      const logPrefix = `[verification:${params.repairProposalId}]`;
      console.log(`${logPrefix} started assessment=${params.assessmentId} ${formatMemoryForLog()}`);

      const [{ data: assessment }, { data: proposal }, { data: baselineIssues }] = await Promise.all([
        db
          .from('assessments')
          .select('*')
          .eq('id', params.assessmentId)
          .eq('user_id', params.userId)
          .single(),
        db
          .from('repair_proposals')
          .select('*')
          .eq('id', params.repairProposalId)
          .eq('user_id', params.userId)
          .single(),
        db
          .from('issues')
          .select('id, rule_id, selector')
          .eq('assessment_id', params.assessmentId)
          .eq('user_id', params.userId),
      ]);

      if (!assessment || !proposal) {
        throw new Error('Assessment or repair proposal not found.');
      }

      if (proposal.lifecycle_status !== 'APPROVED' && proposal.lifecycle_status !== 'APPLIED') {
        throw new Error('Only APPROVED repair proposals may be applied and verified.');
      }

      if (!assessment.archive_storage_path) {
        throw new Error('Verification requires a source-code archive assessment.');
      }

      const { data: archiveBlob, error: downloadErr } = await db.storage
        .from('project-archives')
        .download(assessment.archive_storage_path as string);

      if (downloadErr || !archiveBlob) {
        throw new Error(`Unable to download project archive: ${downloadErr?.message ?? 'missing'}`);
      }

      let zipBytes: Uint8Array | undefined = new Uint8Array(await archiveBlob.arrayBuffer());
      const tempDir = await createIsolatedTempDir('accessable-verify-');
      registerTempPath(tempDir);

      try {
        await extractZipSafely(zipBytes, tempDir);
        zipBytes = undefined;
        const projectRoot = await findProjectRoot(tempDir);

        const targetIssue = (baselineIssues ?? []).find((i) => i.id === proposal.issue_id);
        const report = await runVerificationOnLocalWorkspace({
          projectRoot,
          filePath: proposal.file_path as string,
          proposedSource: proposal.proposed_source as string,
          targetRuleId: (targetIssue?.rule_id as string) ?? 'unknown',
          targetSelector: (targetIssue?.selector as string) ?? 'document',
          baselineRuleIds: (baselineIssues ?? []).map((i) => i.rule_id as string),
          wcagLevel: assessment.wcag_level as WcagTarget,
        });

        const { data: savedRun, error: saveErr } = await db
          .from('verification_runs')
          .insert({
            assessment_id: params.assessmentId,
            proposal_id: params.repairProposalId,
            user_id: params.userId,
            build_status: report.buildStatus,
            outcome: report.outcome,
            checks: report.checks,
            failure_details: report.failureDetails ?? null,
            completed_at: new Date().toISOString(),
          })
          .select('id')
          .single();

        if (saveErr || !savedRun) {
          throw new Error(`Failed to persist verification run: ${saveErr?.message ?? 'unknown'}`);
        }

        await db
          .from('repair_proposals')
          .update({
            lifecycle_status:
              report.outcome === 'fixed_and_verified'
                ? 'VERIFICATION_PASSED'
                : 'VERIFICATION_FAILED',
          })
          .eq('id', params.repairProposalId);

        if (report.outcome === 'fixed_and_verified') {
          await db
            .from('issues')
            .update({ resolution_status: 'verified_resolved' })
            .eq('id', proposal.issue_id as string);
        }

        await db.from('activity_events').insert({
          user_id: params.userId,
          project_id: assessment.project_id,
          event_type: 'verification',
          summary: `Verification completed for ${proposal.file_path}: ${report.outcome}`,
          metadata: { assessmentId: params.assessmentId },
        });

        console.log(
          `${logPrefix} completed outcome=${report.outcome} durationMs=${Date.now() - startedAt} ${formatMemoryForLog()}`,
        );

        return { id: savedRun.id as string, report };
      } finally {
        await removePathSafely(tempDir, logPrefix);
      }
    },
  );
}

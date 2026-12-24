import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import {
  createIsolatedTempDir,
  extractZipSafely,
  findProjectRoot,
  inspectExtractedProject,
  resolveSafeInside,
  runIsolatedBuild,
  startEphemeralStaticServer,
} from '../lib/archiveSandbox.ts';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  formatMemoryForLog,
  registerActiveBrowser,
  registerTempPath,
  removePathSafely,
  throwIfShuttingDown,
  withHeavyJobLock,
} from '../lib/heavyJobController.ts';
import {
  SCREENSHOT_LIMITS,
  uploadAssessmentStageScreenshot,
  type ScreenshotEvidenceMeta,
} from '../lib/screenshotStorage.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import {
  closeBrowserSafely,
  launchAuditBrowser,
  runAccessibilityScan,
  withAuditBrowserLock,
  type WcagTarget,
} from './accessibilityScanner.ts';
import {
  analyzeRepositorySourceAccessibility,
  analyzeSingleSourceContent,
} from './sourceAccessibilityAnalyzer.ts';

export type VerificationOutcome =
  | 'fixed_and_verified'
  | 'partially_fixed'
  | 'unresolved'
  | 'verification_failed'
  | 'regression_detected'
  | 'inconclusive';

export type CheckStatus =
  | 'not_run'
  | 'running'
  | 'passed'
  | 'failed'
  | 'inconclusive'
  | 'blocked';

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
  executionScope?:
    | 'compiled_build'
    | 'static_html'
    | 'source_syntax'
    | 'source_static'
    | 'isolated_fragment'
    | 'rendered_app'
    | 'not_applicable';
  executedAt: string;
  durationMs: number;
  evidenceSummary: string;
  failureDetails?: string;
  beforeSummary?: string;
  afterSummary?: string;
  beforeScreenshot?: ScreenshotEvidenceMeta;
  afterScreenshot?: ScreenshotEvidenceMeta;
  screenshotUnavailableReason?: string;
}

export interface VerificationExecutionReport {
  buildStatus: 'not_run' | 'running' | 'passed' | 'failed';
  outcome: VerificationOutcome;
  overallStatus: CheckStatus;
  verificationScope: 'compiled_or_static_rendered' | 'unbuilt_source_partial';
  checks: VerificationCheck[];
  failureDetails?: string;
}

function checkSourceSyntaxBalance(filePath: string, content: string): { ok: boolean; detail: string } {
  if (!content.trim()) {
    return { ok: false, detail: `Patched file "${filePath}" is empty.` };
  }
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html' || ext === '.htm') {
    const hasTag = /<[a-zA-Z]/.test(content);
    return hasTag
      ? { ok: true, detail: `HTML markup syntax check passed (${content.length} chars).` }
      : { ok: false, detail: `Patched HTML file "${filePath}" contains no valid markup tags.` };
  }

  // Strip quoted strings & comments lightly before checking brace/paren balance
  const stripped = content
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/`(?:\\[\s\S]|[^`])*`|"(?:\\[\s\S]|[^"])*"|'(?:\\[\s\S]|[^'])*'/g, '""');

  let braces = 0;
  let parens = 0;
  let brackets = 0;
  for (const ch of stripped) {
    if (ch === '{') braces += 1;
    else if (ch === '}') braces -= 1;
    else if (ch === '(') parens += 1;
    else if (ch === ')') parens -= 1;
    else if (ch === '[') brackets += 1;
    else if (ch === ']') brackets -= 1;
    if (braces < 0 || parens < 0 || brackets < 0) {
      return { ok: false, detail: `Unbalanced delimiter detected in patched "${filePath}".` };
    }
  }
  if (braces !== 0 || parens !== 0 || brackets !== 0) {
    return {
      ok: false,
      detail: `Delimiter mismatch in patched "${filePath}" ({}:${braces}, ():${parens}, []:${brackets}).`,
    };
  }
  return {
    ok: true,
    detail: `Syntax & delimiter integrity passed for unbuilt source file "${filePath}" (${content.length} chars).`,
  };
}

function buildHtmlPreviewFromSource(filePath: string, content: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html' || ext === '.htm') return content;

  // Extract JSX/template tag blocks cleanly for isolated Playwright axe-core/keyboard fragment check
  let markup = content
    .replace(/\bclassName=/g, 'class=')
    .replace(/\bhtmlFor=/g, 'for=')
    .replace(/\btabIndex=\{(-?\d+)\}/g, 'tabindex="$1"')
    .replace(/\son[A-Z][A-Za-z0-9]*=\{[^}]*\}/g, '');

  const returnIdx = markup.search(/\breturn\s*\(\s*</);
  if (returnIdx >= 0) {
    markup = markup.slice(returnIdx).replace(/^\s*return\s*\(/, '');
  }
  const bodyMatch = markup.match(/<[a-zA-Z][\s\S]*<\/[a-zA-Z0-9._-]+>/);
  const extracted = bodyMatch ? bodyMatch[0] : markup;

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Verification Fragment</title></head>
<body>${extracted.replace(/<>|<\/>/g, '')}</body>
</html>`;
}

async function captureRenderedWorkspaceScreenshot(
  targetUrl: string,
  targetSelector?: string,
): Promise<Buffer | null> {
  return withAuditBrowserLock(async () => {
    let browser: Awaited<ReturnType<typeof launchAuditBrowser>> | null = null;
    let page: Awaited<ReturnType<Awaited<ReturnType<typeof launchAuditBrowser>>['newPage']>> | null = null;
    try {
      browser = await launchAuditBrowser();
      registerActiveBrowser(browser, async () => {
        await closeBrowserSafely(browser, undefined, page, {
          closeTimeoutMs: 1500,
          label: '[verification-screenshot]',
        });
      });
      page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await page.waitForTimeout(350);

      if (targetSelector && targetSelector !== 'document') {
        const locator = page.locator(targetSelector).first();
        if ((await locator.count().catch(() => 0)) > 0) {
          await locator.scrollIntoViewIfNeeded({ timeout: 1200 }).catch(() => undefined);
          await locator
            .evaluate((el) => {
              const h = el as HTMLElement;
              h.style.outline = '4px solid #6366F1';
              h.style.outlineOffset = '3px';
            })
            .catch(() => undefined);
        }
      }

      const buf = await page.screenshot({
        type: 'jpeg',
        quality: SCREENSHOT_LIMITS.jpegQuality,
        timeout: 2500,
      });
      if (buf.byteLength > 0 && buf.byteLength <= SCREENSHOT_LIMITS.maxBytes) {
        return Buffer.from(buf);
      }
      return null;
    } catch {
      return null;
    } finally {
      await closeBrowserSafely(browser, undefined, page, {
        label: '[verification-screenshot]',
      });
    }
  });
}

export async function runVerificationOnLocalWorkspace(params: {
  projectRoot: string;
  filePath: string;
  proposedSource: string;
  targetRuleId: string;
  targetSelector: string;
  baselineRuleIds: string[];
  wcagLevel: WcagTarget;
  captureScreenshots?: boolean;
  evidenceContext?: {
    userId: string;
    assessmentId: string;
    proposalId: string;
    dbClient?: SupabaseClient | null;
  };
}): Promise<VerificationExecutionReport> {
  const checks: VerificationCheck[] = [];
  let staticServer: { url: string; close: () => Promise<void> } | null = null;
  let preRepairBuffer: Buffer | null = null;

  try {
    // Capture genuine pre-repair rendered baseline ONLY when the unpatched workspace can genuinely render
    const preInspection = await inspectExtractedProject(params.projectRoot);
    const preHasNodeModules = await fs
      .stat(path.join(params.projectRoot, 'node_modules'))
      .then((s) => s.isDirectory())
      .catch(() => false);
    const preRenderable =
      Boolean(preInspection.entryHtmlPath) &&
      (!preInspection.usesUnbuiltModuleEntry || preInspection.hasCompiledDist || preHasNodeModules);

    if (params.captureScreenshots !== false && preRenderable && params.evidenceContext) {
      let preSrv: { url: string; close: () => Promise<void> } | null = null;
      try {
        if (!preInspection.hasCompiledDist && preInspection.hasPackageJson && preInspection.hasBuildScript && preHasNodeModules) {
          const preBuild = await runIsolatedBuild(params.projectRoot);
          if (preBuild.ok) {
            const builtPre = await inspectExtractedProject(params.projectRoot);
            if (builtPre.entryHtmlPath) {
              preSrv = await startEphemeralStaticServer(builtPre.serveRoot);
            }
          }
        } else if (preInspection.entryHtmlPath) {
          preSrv = await startEphemeralStaticServer(preInspection.serveRoot);
        }
        if (preSrv) {
          preRepairBuffer = await captureRenderedWorkspaceScreenshot(preSrv.url, params.targetSelector);
        }
      } finally {
        if (preSrv) await preSrv.close().catch(() => undefined);
      }
    }

    // Apply approved patch ONLY inside the isolated working copy
    const patchedFilePath = resolveSafeInside(params.projectRoot, params.filePath);
    await fs.mkdir(path.dirname(patchedFilePath), { recursive: true });
    await fs.writeFile(patchedFilePath, params.proposedSource, 'utf8');

    const initialInspection = await inspectExtractedProject(params.projectRoot);
    const hasNodeModules = await fs
      .stat(path.join(params.projectRoot, 'node_modules'))
      .then((s) => s.isDirectory())
      .catch(() => false);

    const isUnbuiltRepoWithoutDeps =
      initialInspection.hasPackageJson &&
      initialInspection.usesUnbuiltModuleEntry &&
      !initialInspection.hasCompiledDist &&
      !hasNodeModules;

    if (isUnbuiltRepoWithoutDeps) {
      // Unbuilt GitHub / Vite source path (no node_modules or pre-built dist/; network install disabled)
      const syntaxStart = Date.now();
      const syntaxRes = checkSourceSyntaxBalance(params.filePath, params.proposedSource);
      checks.push({
        id: 'chk-build',
        suite: 'project_build',
        name: 'Project Compilation (Isolated Build)',
        status: syntaxRes.ok ? 'blocked' : 'failed',
        executionScope: 'source_syntax',
        executedAt: new Date().toISOString(),
        durationMs: Date.now() - syntaxStart,
        evidenceSummary: syntaxRes.ok
          ? `Actual project compilation blocked: repository has package.json without committed dist/ or node_modules. Delimiter/syntax balance check passed on "${params.filePath}" (NOT equivalent to compiler/bundler build).`
          : syntaxRes.detail,
        failureDetails: syntaxRes.ok
          ? 'Build verification blocked: missing node_modules / dist output in sandbox.'
          : syntaxRes.detail,
      });

      if (!syntaxRes.ok) {
        return {
          buildStatus: 'failed',
          outcome: 'verification_failed',
          overallStatus: 'failed',
          verificationScope: 'unbuilt_source_partial',
          checks,
          failureDetails: syntaxRes.detail,
        };
      }

      // Layer 2: Patched static source + isolated Chromium fragment check (never claimed as full app verification)
      const axeStart = Date.now();
      const fileSourceAfter = analyzeSingleSourceContent({
        filePath: params.filePath,
        content: params.proposedSource,
      });
      const repoSourceAfter = await analyzeRepositorySourceAccessibility(params.projectRoot);

      const htmlPreview = buildHtmlPreviewFromSource(params.filePath, params.proposedSource);
      const fragmentAxeViolations: Array<{ id: string; nodes: number }> = [];
      const pageErrors: string[] = [];
      let tabFocusMoved = false;
      let focusableCount = 0;
      let unlabelledCount = 0;
      let landmarksCount = 0;
      let headingsCount = 0;

      await withAuditBrowserLock(async () => {
        const browser = await launchAuditBrowser();
        let context: Awaited<ReturnType<typeof browser.newContext>> | null = null;
        let page: Awaited<ReturnType<typeof browser.newPage>> | null = null;
        try {
          context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
          page = await context.newPage();
          page.on('pageerror', (err) => pageErrors.push(err.message));
          await page.setContent(htmlPreview, { waitUntil: 'domcontentloaded' });

          const axeTags =
            params.wcagLevel === '2.1-AA'
              ? ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
              : params.wcagLevel === '2.2-AAA'
                ? ['wcag2a', 'wcag2aa', 'wcag2aaa', 'wcag21a', 'wcag21aa', 'wcag22aa']
                : ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

          const axeRes = await new AxeBuilder({ page }).withTags(axeTags).analyze();
          for (const v of axeRes.violations) {
            if (
              ['region', 'landmark-one-main', 'page-has-heading-one'].includes(v.id) &&
              path.extname(params.filePath).toLowerCase() !== '.html'
            ) {
              continue;
            }
            fragmentAxeViolations.push({ id: v.id, nodes: v.nodes.length });
          }

          const domMeta = await page.evaluate(() => {
            const interactive = Array.from(
              document.querySelectorAll(
                'a[href],button,input:not([type="hidden"]),select,textarea,[tabindex]:not([tabindex="-1"])',
              ),
            );
            const unlabelled = interactive.filter((el) => {
              const label =
                el.getAttribute('aria-label') ||
                el.getAttribute('alt') ||
                el.textContent?.trim() ||
                el.getAttribute('title');
              return !label;
            });
            return {
              focusableCount: interactive.length,
              unlabelledCount: unlabelled.length,
              landmarksCount: document.querySelectorAll('main,nav,header,footer,aside,[role]').length,
              headingsCount: document.querySelectorAll('h1,h2,h3,h4,h5,h6').length,
            };
          });
          focusableCount = domMeta.focusableCount;
          unlabelledCount = domMeta.unlabelledCount;
          landmarksCount = domMeta.landmarksCount;
          headingsCount = domMeta.headingsCount;

          if (focusableCount > 0) {
            await page.keyboard.press('Tab');
            const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? 'BODY');
            tabFocusMoved = activeTag !== 'BODY';
          } else {
            tabFocusMoved = true;
          }
        } finally {
          await closeBrowserSafely(browser, context, page);
        }
      });

      const staticTargetStillPresent = fileSourceAfter.issues.some(
        (i) => i.ruleId === params.targetRuleId,
      );
      const fragmentTargetStillPresent = fragmentAxeViolations.some(
        (v) => v.id === params.targetRuleId,
      );
      const targetStillPresent = staticTargetStillPresent || fragmentTargetStillPresent;

      const baselineSet = new Set(params.baselineRuleIds);
      const combinedAfterRules = new Set([
        ...repoSourceAfter.issues.map((i) => i.ruleId),
        ...fragmentAxeViolations.map((v) => v.id),
      ]);
      const newlyIntroducedRules = [...combinedAfterRules].filter((r) => !baselineSet.has(r));

      const axeFailed = targetStillPresent || newlyIntroducedRules.length > 0;
      checks.push({
        id: 'chk-axe',
        suite: 'axe_core',
        name: 'Source Audit & Isolated Fragment Preview (Not Full App Render)',
        status: axeFailed ? 'failed' : 'inconclusive',
        executionScope: 'isolated_fragment',
        executedAt: new Date().toISOString(),
        durationMs: Date.now() - axeStart,
        beforeSummary: `Targeted rule "${params.targetRuleId}" detected at ${params.targetSelector} (${params.filePath})`,
        afterSummary: targetStillPresent
          ? `Targeted rule "${params.targetRuleId}" still detected in ${params.filePath}.`
          : newlyIntroducedRules.length > 0
            ? `New rule violation(s) introduced: ${newlyIntroducedRules.join(', ')}`
            : `Source & fragment checks cleared "${params.targetRuleId}"; full React app render unavailable without build.`,
        evidenceSummary: `${fileSourceAfter.issues.length} static issue(s) in patched file; ${fragmentAxeViolations.length} fragment axe violation(s). Post-repair rendered screenshot skipped: unbuilt source-only repository cannot render in Chromium.`,
        screenshotUnavailableReason:
          'Pre-repair and post-repair comparison screenshots unavailable: repository is unbuilt source-only without compiled dist/ bundle and cannot render in Chromium.',
        failureDetails: axeFailed
          ? targetStillPresent
            ? `Violation "${params.targetRuleId}" persists after applying patch.`
            : `New regressions: ${newlyIntroducedRules.join(', ')}`
          : 'Isolated markup fragment only — not equivalent to compiled React verification.',
      });

      checks.push({
        id: 'chk-contracts',
        suite: 'interaction_contracts',
        name: 'Functional Interaction Contract Replay',
        status: 'not_run',
        executionScope: 'not_applicable',
        executedAt: new Date().toISOString(),
        durationMs: 0,
        evidenceSummary:
          'Not executed: interaction contract replay requires a compiled and rendered application.',
      });

      const keyboardFailed = !tabFocusMoved || unlabelledCount > 0;
      checks.push({
        id: 'chk-keyboard',
        suite: 'keyboard_navigation',
        name: 'Isolated Fragment Keyboard Check',
        status: keyboardFailed ? 'failed' : 'inconclusive',
        executionScope: 'isolated_fragment',
        executedAt: new Date().toISOString(),
        durationMs: 25,
        evidenceSummary: `Isolated fragment Tab moved focus: ${tabFocusMoved}; focusable stops: ${focusableCount}. Full app keyboard verification requires build.`,
        failureDetails: keyboardFailed
          ? 'Patched markup fragment still contains unlabelled or unreachable focusable control(s).'
          : undefined,
      });

      const semanticFailed = unlabelledCount > 0;
      checks.push({
        id: 'chk-semantic',
        suite: 'semantic_screen_reader',
        name: 'Isolated Fragment Semantic Check',
        status: semanticFailed ? 'failed' : 'inconclusive',
        executionScope: 'isolated_fragment',
        executedAt: new Date().toISOString(),
        durationMs: 10,
        evidenceSummary: `Isolated fragment landmarks: ${landmarksCount}, headings: ${headingsCount}, unlabelled controls: ${unlabelledCount}.`,
        failureDetails: semanticFailed
          ? `${unlabelledCount} interactive control(s) in patched fragment lack accessible names.`
          : undefined,
      });

      const regressionFailed = pageErrors.length > 0 || newlyIntroducedRules.length > 0;
      checks.push({
        id: 'chk-regression',
        suite: 'functional_regression',
        name: 'Static / Fragment Regression Check',
        status: regressionFailed ? 'failed' : 'inconclusive',
        executionScope: 'isolated_fragment',
        executedAt: new Date().toISOString(),
        durationMs: 10,
        evidenceSummary: `Fragment runtime errors: ${pageErrors.length}; new static/fragment rules: ${newlyIntroducedRules.length}.`,
        failureDetails: regressionFailed
          ? pageErrors[0] ?? `Regressions introduced: ${newlyIntroducedRules.join(', ')}`
          : undefined,
      });

      let outcome: VerificationOutcome;
      if (newlyIntroducedRules.length > 0 || pageErrors.length > 0) {
        outcome = 'regression_detected';
      } else if (targetStillPresent || keyboardFailed || semanticFailed) {
        outcome = 'unresolved';
      } else {
        // Never mark unbuilt source-only verification as 'fixed_and_verified' without actual compiled build + full render
        outcome = 'inconclusive';
      }

      return {
        buildStatus: 'not_run',
        outcome,
        overallStatus: outcome === 'inconclusive' ? 'inconclusive' : 'failed',
        verificationScope: 'unbuilt_source_partial',
        checks,
        failureDetails:
          outcome === 'inconclusive'
            ? 'Full compiled verification could not run (no node_modules or pre-built dist/). Source and isolated fragment checks cleared the target issue, but full React compilation & interaction replay remain unverified.'
            : undefined,
      };
    }

    // Standard Buildable / Static HTML Verification Path
    // Layer 1: Isolated Build Check
    const buildStart = Date.now();
    const buildRes = await runIsolatedBuild(params.projectRoot);
    const buildStatus: CheckStatus = buildRes.ok ? 'passed' : 'failed';
    checks.push({
      id: 'chk-build',
      suite: 'project_build',
      name:
        initialInspection.hasPackageJson && initialInspection.hasBuildScript
          ? 'Isolated Project Build'
          : 'Static Project Validation',
      status: buildStatus,
      executionScope:
        initialInspection.hasPackageJson && initialInspection.hasBuildScript
          ? 'compiled_build'
          : 'static_html',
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
        verificationScope: 'compiled_or_static_rendered',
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
        verificationScope: 'compiled_or_static_rendered',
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
      captureScreenshots: false,
    });

    let beforeScreenshot: ScreenshotEvidenceMeta | undefined;
    let afterScreenshot: ScreenshotEvidenceMeta | undefined;
    let screenshotUnavailableReason: string | undefined;

    if (params.captureScreenshots !== false && params.evidenceContext) {
      if (preRepairBuffer) {
        const preRes = await uploadAssessmentStageScreenshot({
          userId: params.evidenceContext.userId,
          assessmentId: params.evidenceContext.assessmentId,
          stage: 'pre_repair_baseline',
          filename: `pre_repair_${params.evidenceContext.proposalId.slice(0, 8)}.jpg`,
          buffer: preRepairBuffer,
          pageUrl: staticServer.url,
          selector: params.targetSelector,
          dbClient: params.evidenceContext.dbClient,
        });
        beforeScreenshot = preRes.meta ?? undefined;
        if (!preRes.meta && preRes.unavailableReason) {
          screenshotUnavailableReason = preRes.unavailableReason;
        }
      }
      const postBuf = await captureRenderedWorkspaceScreenshot(staticServer.url, params.targetSelector);
      if (postBuf) {
        const postRes = await uploadAssessmentStageScreenshot({
          userId: params.evidenceContext.userId,
          assessmentId: params.evidenceContext.assessmentId,
          stage: 'post_repair_verification',
          filename: `post_repair_${params.evidenceContext.proposalId.slice(0, 8)}.jpg`,
          buffer: postBuf,
          pageUrl: staticServer.url,
          selector: params.targetSelector,
          dbClient: params.evidenceContext.dbClient,
        });
        afterScreenshot = postRes.meta ?? undefined;
        if (!postRes.meta && postRes.unavailableReason && !screenshotUnavailableReason) {
          screenshotUnavailableReason = postRes.unavailableReason;
        }
      } else if (!screenshotUnavailableReason) {
        screenshotUnavailableReason = 'Post-repair rendered screenshot skipped or exceeded 75 KB payload cap.';
      }
    }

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
      executionScope: 'rendered_app',
      executedAt: new Date().toISOString(),
      durationMs: Date.now() - axeStart,
      beforeSummary: `Targeted rule "${params.targetRuleId}" detected at ${params.targetSelector}`,
      afterSummary: targetStillPresent
        ? `Targeted rule "${params.targetRuleId}" still fires after patch.`
        : newlyIntroducedRules.length > 0
          ? `New violation(s) introduced: ${newlyIntroducedRules.join(', ')}`
          : `Targeted rule "${params.targetRuleId}" resolved; 0 new axe violations.`,
      evidenceSummary: `${afterScan.issues.length} total axe violation(s) remaining after patch.`,
      beforeScreenshot,
      afterScreenshot,
      screenshotUnavailableReason,
      failureDetails: !axePassed
        ? targetStillPresent
          ? `Violation ${params.targetRuleId} remains unresolved.`
          : `Regressions detected: ${newlyIntroducedRules.join(', ')}`
        : undefined,
    });

    // Layer 2b: Interaction Contract Replay
    const failedContracts = afterScan.interactionContracts.filter((c) => c.status === 'fail');
    const passedContracts = afterScan.interactionContracts.filter((c) => c.status === 'pass');
    const inconclusiveContracts = afterScan.interactionContracts.filter((c) => c.status === 'inconclusive');
    const contractsPassed = failedContracts.length === 0;
    const contractCheckStatus: CheckStatus =
      failedContracts.length > 0
        ? 'failed'
        : passedContracts.length > 0
          ? 'passed'
          : inconclusiveContracts.length > 0
            ? 'inconclusive'
            : 'not_run';
    checks.push({
      id: 'chk-contracts',
      suite: 'interaction_contracts',
      name: 'Interaction Contract Replay',
      status: contractCheckStatus,
      executionScope: passedContracts.length > 0 || failedContracts.length > 0 ? 'rendered_app' : 'not_applicable',
      executedAt: new Date().toISOString(),
      durationMs: 25,
      evidenceSummary: `Passed: ${passedContracts.length}, Failed: ${failedContracts.length}, Inconclusive: ${inconclusiveContracts.length}.`,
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
    const semanticPassed =
      afterScan.screenReaderSnapshot.captureStatus !== 'failed' && unlabelledStops.length === 0;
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
    } else if (
      axePassed &&
      keyboardPassed &&
      semanticPassed &&
      contractsPassed &&
      regressionPassed
    ) {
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
      verificationScope: 'compiled_or_static_rendered',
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
          evidenceContext: {
            userId: params.userId,
            assessmentId: params.assessmentId,
            proposalId: params.repairProposalId,
            dbClient: db,
          },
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

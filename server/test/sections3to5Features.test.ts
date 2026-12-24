import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import {
  mapWcagToIndianStandards,
  suggestAccessibleContrastFix,
} from '../src/lib/indianStandardsMapping.ts';
import { computeResearchEvaluationMetrics } from '../src/lib/researchEvaluation.ts';
import {
  closeBrowserSafely,
  launchAuditBrowser,
  runAccessibilityScan,
} from '../src/workers/accessibilityScanner.ts';
import { executeUserJourneyTest } from '../src/workers/interactionContractRunner.ts';

function createMockSupabaseForEvaluation() {
  const tableData: Record<string, Array<Record<string, unknown>>> = {
    projects: [{ id: 'p1', name: 'Portal A' }],
    assessments: [
      {
        id: 'a1',
        project_id: 'p1',
        status: 'completed',
        created_at: '2026-12-01T10:00:00.000Z',
        completed_at: '2026-12-01T10:00:10.000Z',
      },
      {
        id: 'a2',
        project_id: 'p1',
        status: 'completed',
        created_at: '2026-12-02T10:00:00.000Z',
        completed_at: '2026-12-02T10:00:08.000Z',
      },
    ],
    issues: [
      {
        id: 'i1',
        assessment_id: 'a1',
        project_id: 'p1',
        rule_id: 'image-alt',
        wcag_criterion: '1.1.1',
        page_url: 'https://portal.test/',
        title: 'Missing alt text',
        selector: 'img.hero',
        category: 'media',
        evidence: { mergedCount: 3 },
      },
      {
        id: 'i2',
        assessment_id: 'a1',
        project_id: 'p1',
        rule_id: 'keyboard-trap',
        wcag_criterion: '2.1.2',
        page_url: 'https://portal.test/',
        title: 'Trap',
        selector: '#modal',
        category: 'keyboard',
        evidence: { mergedCount: 1 },
      },
      {
        id: 'i3',
        assessment_id: 'a2',
        project_id: 'p1',
        rule_id: 'keyboard-trap',
        wcag_criterion: '2.1.2',
        page_url: 'https://portal.test/',
        title: 'Trap',
        selector: '#modal',
        category: 'keyboard',
        evidence: { mergedCount: 1 },
      },
    ],
    ai_insights: [
      {
        id: 'ins1',
        assessment_id: 'a1',
        barrier_explanation: 'Missing alt text',
        issues: { rule_id: 'image-alt', wcag_criterion: '1.1.1', title: 'Missing alt text' },
      },
    ],
    repair_proposals: [{ id: 'rp1', lifecycle_status: 'VERIFICATION_PASSED' }],
    repair_decisions: [{ id: 'rd1', decision: 'APPROVED', reason_or_guidance: '' }],
    verification_runs: [{ id: 'vr1', outcome: 'fixed_and_verified' }],
    screen_reader_results: [{ id: 'sr1', tree_snapshot: [{ id: '1' }, { id: '2' }, { id: '3' }] }],
    activity_events: [
      { metadata: { scanCoverage: { pagesScanned: 2 } } },
      { metadata: { scanCoverage: { pagesScanned: 3 } } },
    ],
  };

  const makeQuery = (table: string) => {
    const res = { data: tableData[table] ?? [], error: null };
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      limit: () => Promise.resolve(res),
      then: (resolve: (v: typeof res) => void) => Promise.resolve(res).then(resolve),
    };
    return builder;
  };

  return {
    from: (table: string) => makeQuery(table),
  };
}

describe('Sections 3, 4 & 5 Research Capabilities', () => {
  it('4A & 3.5: maps WCAG criteria to GIGW 3.0 and IS 17802 and computes AA contrast fixes deterministically', () => {
    const mapped = mapWcagToIndianStandards('1.4.3');
    assert.match(mapped.gigw3Clause, /GIGW 3\.0/);
    assert.match(mapped.is17802Clause, /IS 17802-1 §9\.1\.4\.3/);

    const contrast = suggestAccessibleContrastFix({
      foregroundColor: '#94A3B8',
      backgroundColor: '#FFFFFF',
      minRatio: 4.5,
    });
    assert(contrast.currentRatio < 4.5);
    assert(contrast.suggestedRatio >= 4.5);
    assert.match(contrast.cssSnippet, /color:/);
  });

  it('3.3: detects 320px horizontal overflow under reflow & 200% scaling check in Playwright', async () => {
    const html = `<!doctype html>
      <html lang="en">
      <head><title>Wide Overflow Test</title></head>
      <body style="margin:0;">
        <main><div style="width:900px;background:#eee;">Fixed wide content breaking 320px reflow</div></main>
      </body>
      </html>`;
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    try {
      const scanRes = await runAccessibilityScan({
        targetUrl: `http://127.0.0.1:${addr.port}/`,
        wcagLevel: '2.2-AA',
        includeScreenReaderSnapshot: false,
        includeInteractionContracts: false,
        includeKeyboardAudit: false,
        captureScreenshots: false,
      });
      assert(scanRes.issues.some((i) => i.ruleId === 'responsive-reflow-200'));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('4C: executes multi-step user-journey Playwright test cleanly', async () => {
    const html = `<!doctype html>
      <html lang="en">
      <head><title>Exam Fee Portal</title></head>
      <body>
        <main>
          <input id="roll-no" type="text" aria-label="Roll Number" />
          <button id="pay-btn" type="button" onclick="document.getElementById('receipt').hidden = false">Proceed to Pay</button>
          <div id="receipt" hidden><p>Fee Receipt Ready</p></div>
        </main>
      </body>
      </html>`;

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');

    const browser = await launchAuditBrowser();
    let page: Awaited<ReturnType<typeof browser.newPage>> | null = null;
    try {
      page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${addr.port}/`, { waitUntil: 'domcontentloaded' });

      const journey = await executeUserJourneyTest(page, {
        journeyName: 'Keyboard Examination-Fee Submission',
        steps: [
          {
            stepDescription: 'Enter candidate roll number',
            selector: '#roll-no',
            action: 'type',
            inputText: '1RV22CS001',
            expectedBehavior: 'Roll number input accepts keyboard text',
          },
          {
            stepDescription: 'Activate Proceed to Pay button via Enter',
            selector: '#pay-btn',
            action: 'keyboard_activate',
            expectedBehavior: 'Receipt panel becomes visible',
            expectedSelector: '#receipt',
          },
        ],
      });
      assert.equal(journey.overallStatus, 'pass');
      assert.equal(journey.stepResults.length, 2);
      assert.match(journey.disclaimer, /does not represent lived navigation/);
    } finally {
      await closeBrowserSafely(browser, undefined, page);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('5: computes real research evaluation and before-after project comparison metrics', async () => {
    const db = createMockSupabaseForEvaluation();
    const metrics = await computeResearchEvaluationMetrics(db as never, 'user-1');

    assert.equal(metrics.counts.assessmentsCompleted, 2);
    assert.equal(metrics.counts.issuesRawStored, 5); // 3 + 1 + 1 mergedCount
    assert.equal(metrics.counts.issuesNormalizedUnique, 3);
    assert.equal(metrics.counts.repairAcceptanceRatePct, 100);
    assert.equal(metrics.counts.verificationSuccessRatePct, 100);
    assert.equal(metrics.counts.regressionsIntroducedCount, 0);
    assert.equal(metrics.counts.pagesScannedTotal, 5);
    assert.equal(metrics.counts.screenReaderAvgTreeNodes, 3);
    assert.equal(metrics.beforeAfterComparisons.length, 1);
    assert.equal(metrics.beforeAfterComparisons[0].resolvedCount, 1);
    assert.equal(metrics.beforeAfterComparisons[0].netReductionPct, 50);
  });
});

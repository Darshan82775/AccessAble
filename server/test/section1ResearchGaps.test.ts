import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { mapWcagToIndianStandards } from '../src/lib/indianStandardsMapping.ts';
import { normalizeAndDeduplicateIssues } from '../src/lib/issueNormalization.ts';
import { groupIssuesForInsights } from '../src/lib/persistInsights.ts';
import {
  buildScreenshotApiPath,
  buildScreenshotStoragePath,
  resolveScreenshotDataUrlForReport,
  uploadIssueScreenshotsToStorage,
} from '../src/lib/screenshotStorage.ts';
import { closeBrowserSafely, launchAuditBrowser } from '../src/workers/accessibilityScanner.ts';
import {
  discoverInteractiveElements,
  executeUserDirectedInteractionTest,
} from '../src/workers/interactionContractRunner.ts';
import {
  fetchPublicTextWithSsrfCheck,
  isPrivateOrReservedIp,
  validatePublicAssessmentUrl,
} from '../src/lib/ssrf.ts';
import {
  INTERRUPTED_ASSESSMENT_MESSAGE,
  recoverInterruptedAssessmentsOnStartup,
} from '../src/lib/startupRecovery.ts';
import { assertProposalVerifiedForGitHubAction } from '../src/routes/repairs.ts';
import { computeKeyboardAuditStatus } from '../src/workers/archiveAssessmentRunner.ts';
import { analyzeRepositorySourceAccessibility, analyzeSingleSourceContent } from '../src/workers/sourceAccessibilityAnalyzer.ts';
import { runVerificationOnLocalWorkspace } from '../src/workers/verificationRunner.ts';

async function withLocalTestPage(
  html: string,
  fn: (url: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}/`;
  try {
    await fn(url);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Section 1 Research Gap Enhancements', () => {
  it('1D: deduplicates identical normalized findings and insight groups while preserving all elements and keeping distinct rules separate', () => {
    const baseIssue = {
      severity: 'serious' as const,
      priorityScore: 80,
      priorityRationale: ['High impact'],
      blocksCriticalTask: false,
      frequencyCount: 1,
      findingConfidence: 0.95,
      category: 'media' as const,
      wcagCriterion: '1.1.1',
      wcagLevel: 'A' as const,
      origin: 'deterministic_axe' as const,
      humanImpactSummary: 'Missing alt text',
      affectedUserGroups: ['Screen-reader users'],
      evidence: {},
    };

    const deduped = normalizeAndDeduplicateIssues([
      {
        ...baseIssue,
        ruleId: 'image-alt',
        title: 'Images must have alternate text',
        selector: 'img.hero',
        domSnippet: '<img class="hero" src="/a.png" />',
        pageUrl: 'https://example.com/about/',
      },
      {
        ...baseIssue,
        ruleId: 'image-alt',
        title: 'Images must have alternate text.',
        selector: 'img.card',
        domSnippet: '<img class="card" src="/b.png" />',
        pageUrl: 'https://example.com/about?ref=nav',
      },
      {
        ...baseIssue,
        ruleId: 'button-name',
        category: 'aria',
        wcagCriterion: '4.1.2',
        title: 'Buttons must have discernible text',
        selector: 'button.icon-only',
        domSnippet: '<button class="icon-only"></button>',
        pageUrl: 'https://example.com/about',
      },
    ]);

    assert.equal(deduped.length, 2);
    const imgIssue = deduped.find((i) => i.ruleId === 'image-alt');
    assert(imgIssue);
    assert.equal(imgIssue.frequencyCount, 2);
    const affected = imgIssue.evidence.affectedElements as Array<{ selector: string }>;
    assert.equal(affected.length, 2);

    const groups = groupIssuesForInsights([
      {
        id: '11111111-1111-4111-8111-111111111111',
        rule_id: 'image-alt',
        title: 'Images must have alternate text',
        severity: 'serious',
        wcag_criterion: '1.1.1',
        selector: 'img.a',
        dom_snippet: '<img class="a" />',
        page_url: 'https://example.com/',
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        rule_id: 'image-alt',
        title: 'Images must have alternate text',
        severity: 'serious',
        wcag_criterion: '1.1.1',
        selector: 'img.b',
        dom_snippet: '<img class="b" />',
        page_url: 'https://example.com/pricing',
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        rule_id: 'color-contrast',
        title: 'Elements must meet minimum color contrast ratio thresholds',
        severity: 'serious',
        wcag_criterion: '1.4.3',
        selector: 'p.muted',
        dom_snippet: '<p class="muted">Text</p>',
        page_url: 'https://example.com/',
      },
    ]);

    assert.equal(groups.length, 2);
    assert.equal(groups[0].occurrenceCount, 2);
    assert.equal(groups[0].mergedIssueIds.length, 2);
  });

  it('1C: scans unbuilt Vite/React source repository and collects file coverage & real TSX accessibility findings', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'accessable-src-test-'));
    try {
      await fs.mkdir(path.join(tmpDir, 'src'), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, 'package.json'),
        JSON.stringify({ name: 'sample-vite', scripts: { build: 'vite build' }, dependencies: { react: '^18.0.0' } }),
      );
      await fs.writeFile(
        path.join(tmpDir, 'index.html'),
        '<!doctype html><html><head><title>App</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
      );
      await fs.writeFile(
        path.join(tmpDir, 'src', 'Hero.tsx'),
        `export function Hero() {
          return (
            <section>
              <img src="/banner.png" />
              <div onClick={() => console.log('clicked')}>Click Me</div>
            </section>
          );
        }`,
      );
      await fs.writeFile(path.join(tmpDir, 'README.md'), '# Sample repo');

      const summary = await analyzeRepositorySourceAccessibility(tmpDir);
      assert.equal(summary.filesDiscovered, 4);
      assert.equal(summary.filesScanned, 2); // index.html + Hero.tsx
      assert.equal(summary.filesSkippedCount, 2); // package.json + README.md
      assert(summary.elementsInspected >= 5);
      assert(summary.issues.some((i) => i.ruleId === 'html-has-lang' && i.filePath === 'index.html'));
      assert(summary.issues.some((i) => i.ruleId === 'image-alt' && i.filePath === 'src/Hero.tsx'));
      assert(
        summary.issues.some(
          (i) => i.ruleId === 'clickable-non-interactive-element' && i.filePath === 'src/Hero.tsx',
        ),
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('1A: runs honest verification on unbuilt TSX (no fake fixed_and_verified without full build) and catches syntax failures', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'accessable-verify-test-'));
    try {
      await fs.mkdir(path.join(tmpDir, 'src'), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, 'package.json'),
        JSON.stringify({ name: 'sample-vite', scripts: { build: 'vite build' }, dependencies: { vite: '^5.0.0' } }),
      );
      await fs.writeFile(
        path.join(tmpDir, 'index.html'),
        '<!doctype html><html lang="en"><head><title>App</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
      );
      await fs.writeFile(
        path.join(tmpDir, 'src', 'Banner.tsx'),
        `export function Banner() { return <main><img src="/hero.png" /></main>; }`,
      );

      // Fixed source on unbuilt repo resolves source-level issue but MUST NOT report fake fixed_and_verified
      const unbuiltPassReport = await runVerificationOnLocalWorkspace({
        projectRoot: tmpDir,
        filePath: 'src/Banner.tsx',
        proposedSource: `export function Banner() { return <main><h1>Welcome</h1><img src="/hero.png" alt="AccessAble architecture diagram" /></main>; }`,
        targetRuleId: 'image-alt',
        targetSelector: 'img',
        baselineRuleIds: ['image-alt'],
        wcagLevel: '2.2-AA',
      });
      assert.equal(unbuiltPassReport.buildStatus, 'not_run');
      assert.equal(unbuiltPassReport.outcome, 'inconclusive');
      assert.equal(unbuiltPassReport.overallStatus, 'inconclusive');
      const buildChk = unbuiltPassReport.checks.find((c) => c.id === 'chk-build');
      const contractChk = unbuiltPassReport.checks.find((c) => c.id === 'chk-contracts');
      const axeChk = unbuiltPassReport.checks.find((c) => c.id === 'chk-axe');
      assert.equal(buildChk?.status, 'blocked');
      assert.equal(contractChk?.status, 'not_run');
      assert.equal(axeChk?.status, 'inconclusive');

      // Broken syntax fails syntax gate cleanly
      const badSyntaxReport = await runVerificationOnLocalWorkspace({
        projectRoot: tmpDir,
        filePath: 'src/Banner.tsx',
        proposedSource: `export function Banner() { return <main><img src="/hero.png" alt="fixed" /></main>;`,
        targetRuleId: 'image-alt',
        targetSelector: 'img',
        baselineRuleIds: ['image-alt'],
        wcagLevel: '2.2-AA',
      });
      assert.equal(badSyntaxReport.buildStatus, 'failed');
      assert.equal(badSyntaxReport.outcome, 'verification_failed');

      // Unfixed version reports unresolved
      const unfixedReport = await runVerificationOnLocalWorkspace({
        projectRoot: tmpDir,
        filePath: 'src/Banner.tsx',
        proposedSource: `export function Banner() { return <main><h1>Welcome</h1><img src="/hero.png" /></main>; }`,
        targetRuleId: 'image-alt',
        targetSelector: 'img',
        baselineRuleIds: ['image-alt'],
        wcagLevel: '2.2-AA',
      });
      assert.equal(unfixedReport.outcome, 'unresolved');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('1B: discovers controls and runs real Playwright user-directed interaction tests', async () => {
    const html = `<!doctype html>
      <html lang="en">
      <head><title>Interactive Test Fixture</title></head>
      <body>
        <button id="open-menu" aria-expanded="false" aria-haspopup="menu">Options</button>
        <ul id="menu-list" role="menu" hidden>
          <li role="menuitem"><button type="button">Profile</button></li>
        </ul>
        <button id="dead-btn" type="button">Static Button</button>
        <script>
          const btn = document.getElementById('open-menu');
          const menu = document.getElementById('menu-list');
          btn.addEventListener('click', () => {
            const expanded = btn.getAttribute('aria-expanded') === 'true';
            btn.setAttribute('aria-expanded', String(!expanded));
            menu.hidden = expanded;
          });
          document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !menu.hidden) {
              btn.setAttribute('aria-expanded', 'false');
              menu.hidden = true;
              btn.focus();
            }
          });
        </script>
      </body>
      </html>`;

    await withLocalTestPage(html, async (url) => {
      const browser = await launchAuditBrowser();
      let page: Awaited<ReturnType<typeof browser.newPage>> | null = null;
      try {
        page = await browser.newPage();
        await page.goto(url, { waitUntil: 'domcontentloaded' });

        const elements = await discoverInteractiveElements(page);
        assert(elements.some((e) => e.selector === '#open-menu'));

        const passRun = await executeUserDirectedInteractionTest(page, {
          name: 'Options Menu Toggle',
          componentType: 'dropdown_menu',
          selector: '#open-menu',
          action: 'keyboard_activate',
          expectedBehavior: 'Opens options menu and closes on Escape',
          expectedTargetSelector: '#menu-list',
        });
        assert.equal(passRun.status, 'pass');

        const failRun = await executeUserDirectedInteractionTest(page, {
          name: 'Dead Button Opens Panel',
          componentType: 'interactive_button',
          selector: '#dead-btn',
          action: 'click',
          expectedBehavior: 'Updates ARIA state on click',
          expectedTargetSelector: '#nonexistent-panel',
        });
        assert.equal(failRun.status, 'fail');

        const inconclusiveRun = await executeUserDirectedInteractionTest(page, {
          name: 'Missing Selector',
          componentType: 'modal_dialog',
          selector: '#does-not-exist',
          action: 'click',
          expectedBehavior: 'Opens dialog',
        });
        assert.equal(inconclusiveRun.status, 'inconclusive');
      } finally {
        await closeBrowserSafely(browser, undefined, page);
      }
    });
  });

  it('Priority 2: parses JSX arrow functions, nested expressions, multiline attributes, conditionals, and accessible controls without regex truncation', () => {
    const tsx = `
      export function ComplexControls({ showOptional, onSave }: { showOptional: boolean; onSave: (v: number) => void }) {
        return (
          <main>
            {/* Valid accessible div with arrow functions inside onClick and onKeyDown */}
            <div
              onClick={() => {
                if (1 > 0) onSave(42);
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') onSave(42);
              }}
            >
              Save Changes
            </div>

            {/* Inaccessible div missing keyboard/role AFTER an arrow function */}
            <div
              onClick={() => onSave(99)}
              className="bad-trigger"
            >
              Broken Trigger
            </div>

            {/* Accessible icon button backed by nested image alt */}
            <button onClick={() => onSave(1)}>
              <img src="/close.png" alt="Close dialog" />
            </button>

            {/* Conditional inaccessible image inside JSX expression */}
            {showOptional && (
              <img src="/warning.png" />
            )}
          </main>
        );
      }
    `;

    const result = analyzeSingleSourceContent({
      filePath: 'src/ComplexControls.tsx',
      content: tsx,
    });

    // Valid accessible <div> MUST NOT be flagged even though onClick comes before role/tabIndex/onKeyDown
    const clickableFindings = result.issues.filter((i) => i.ruleId === 'clickable-non-interactive-element');
    assert.equal(clickableFindings.length, 1);
    assert.equal(clickableFindings[0].selector, 'div.bad-trigger');

    // Valid icon <button><img alt="Close dialog" /></button> MUST NOT be flagged
    assert.equal(
      result.issues.some((i) => i.ruleId === 'button-name'),
      false,
    );

    // Conditional <img> without alt MUST be caught and marked as potential static finding requiring rendered verification
    const imgFindings = result.issues.filter((i) => i.ruleId === 'image-alt');
    assert.equal(imgFindings.length, 1);
    assert.equal(imgFindings[0].evidence?.potentialSourceFinding, true);
    assert.equal(imgFindings[0].evidence?.requiresRenderedVerification, true);
    assert(result.limitations.some((l) => /conditionally rendered/i.test(l)));
  });

  it('Priority 4: distinguishes completed, partial, unsupported_source_only, and not_run keyboard audit statuses', () => {
    assert.equal(
      computeKeyboardAuditStatus({
        requested: false,
        isGenuinelyRendered: true,
        keyboardAudit: { tabSequence: [{ step: 1 }], shiftTabVerified: true },
      }),
      'not_run',
    );
    assert.equal(
      computeKeyboardAuditStatus({
        requested: true,
        isGenuinelyRendered: false,
        keyboardAudit: null,
      }),
      'unsupported_source_only',
    );
    assert.equal(
      computeKeyboardAuditStatus({
        requested: true,
        isGenuinelyRendered: true,
        keyboardAudit: { tabSequence: [], shiftTabVerified: false },
      }),
      'partial',
    );
    assert.equal(
      computeKeyboardAuditStatus({
        requested: true,
        isGenuinelyRendered: true,
        keyboardAudit: { tabSequence: [{ step: 1 }], shiftTabVerified: true },
      }),
      'completed',
    );
  });

  it('Priority 5: blocks HTTP redirects to loopback/metadata IPs on auxiliary fetches and recovers interrupted jobs on startup', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const target = String(input);
      if (target === 'https://public-example.test/robots.txt') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        });
      }
      return new Response('User-agent: *\nDisallow:', { status: 200 });
    };

    const blocked = await fetchPublicTextWithSsrfCheck('https://public-example.test/robots.txt', {
      urlValidator: (url) => validatePublicAssessmentUrl(url, { skipDnsLookup: true }),
      fetchImpl: mockFetch,
    });
    assert.equal(blocked.ok, false);
    assert(blocked.blockedReason && /private|loopback|metadata/i.test(blocked.blockedReason));

    // Startup recovery must mark orphaned queued/running jobs as failed without retrying credentials
    const updates: Array<{ values: Record<string, unknown>; ids: string[] }> = [];
    const mockClient = {
      from: () => ({
        select: () => ({
          in: async () => ({
            data: [
              { id: 'job-1', status: 'queued' },
              { id: 'job-2', status: 'running' },
            ],
            error: null,
          }),
        }),
        update: (values: Record<string, unknown>) => ({
          in: async (_col: string, ids: string[]) => {
            updates.push({ values, ids });
            return { error: null };
          },
        }),
      }),
    };

    const recovery = await recoverInterruptedAssessmentsOnStartup({
      clientOverride: mockClient,
      skipTempCleanup: true,
    });
    assert.equal(recovery.recoveredCount, 2);
    assert.deepEqual(recovery.recoveredIds, ['job-1', 'job-2']);
    assert.equal(updates[0].values.status, 'failed');
    assert.equal(updates[0].values.error_message, INTERRUPTED_ASSESSMENT_MESSAGE);
  });

  it('Priorities 6 & 9: uploads issue screenshots to storage instead of Postgres JSONB and marks unverified standards clauses honestly', async () => {
    const uploadedPaths: Array<{ path: string; size: number }> = [];
    const storedBytes = new Map<string, Uint8Array>();
    const fakeDb = {
      storage: {
        from: () => ({
          upload: async (storagePath: string, data: Buffer) => {
            uploadedPaths.push({ path: storagePath, size: data.byteLength });
            storedBytes.set(storagePath, Uint8Array.from(data));
            return { error: null };
          },
          download: async (storagePath: string) => {
            const bytes = storedBytes.get(storagePath);
            if (!bytes) return { data: null, error: { message: 'not found' } };
            return { data: new Blob([bytes]), error: null };
          },
        }),
      },
    } as unknown as Parameters<typeof uploadIssueScreenshotsToStorage>[0]['dbClient'];

    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const issue = {
      selector: '#hero-img',
      pageUrl: 'https://example.org',
      evidence: { screenshotDataUrl: 'data:image/jpeg;base64,SHOULD_BE_STRIPPED' },
      _pendingScreenshotBuffer: fakeJpeg,
    };

    const uploadRes = await uploadIssueScreenshotsToStorage({
      userId: 'user-1',
      assessmentId: 'assess-1',
      issues: [issue],
      stage: 'issue_highlighted',
      dbClient: fakeDb,
    });

    assert.equal(uploadRes.uploadedCount, 1);
    assert.equal(uploadRes.failedCount, 0);
    assert.equal('screenshotDataUrl' in issue.evidence, false);
    assert.equal('_pendingScreenshotBuffer' in issue, false);
    assert.equal(
      (issue.evidence as { screenshot?: { storagePath: string; apiPath: string } }).screenshot?.storagePath,
      buildScreenshotStoragePath('user-1', 'assess-1', 'issue_highlighted-01.jpg'),
    );
    assert.equal(
      (issue.evidence as { screenshot?: { apiPath: string } }).screenshot?.apiPath,
      buildScreenshotApiPath('assess-1', 'issue_highlighted-01.jpg'),
    );

    const hydratedDataUrl = await resolveScreenshotDataUrlForReport({
      db: fakeDb as unknown as Parameters<typeof resolveScreenshotDataUrlForReport>[0]['db'],
      userId: 'user-1',
      evidence: issue.evidence,
    });
    assert(hydratedDataUrl && hydratedDataUrl.startsWith('data:image/jpeg;base64,'));

    // Regression: accept 112 KB JPEG under 200 KB cap and reject > 200 KB JPEG
    const accepted112KbIssue = {
      selector: '#dense-table',
      pageUrl: 'https://example.org/dense',
      evidence: {} as Record<string, unknown>,
      _pendingScreenshotBuffer: Buffer.alloc(112_000, 0xab),
    };
    const rejectedOver200KbIssue = {
      selector: '#oversized-canvas',
      pageUrl: 'https://example.org/huge',
      evidence: {} as Record<string, unknown>,
      _pendingScreenshotBuffer: Buffer.alloc(205_000, 0xcd),
    };
    const boundaryRes = await uploadIssueScreenshotsToStorage({
      userId: 'user-1',
      assessmentId: 'assess-2',
      issues: [accepted112KbIssue, rejectedOver200KbIssue],
      stage: 'issue_highlighted',
      dbClient: fakeDb,
    });
    assert.equal(boundaryRes.uploadedCount, 1);
    assert.equal(boundaryRes.failedCount, 0);
    assert.equal(
      (accepted112KbIssue.evidence as { screenshot?: { byteSize: number } }).screenshot?.byteSize,
      112_000,
    );
    assert.equal(
      (rejectedOver200KbIssue.evidence as { screenshot?: unknown }).screenshot,
      undefined,
    );
    assert(
      typeof (rejectedOver200KbIssue.evidence as { screenshotReason?: string }).screenshotReason === 'string' &&
        (rejectedOver200KbIssue.evidence as { screenshotReason?: string }).screenshotReason!.includes('200000'),
    );

    // Priority 9: unverified criterion fallback must never fabricate "Clause 9.x"
    const unverified = mapWcagToIndianStandards('2.5.8');
    assert.equal(unverified.isExactClauseVerified, false);
    assert(!/Clause 9\.2\.5\.8/.test(unverified.is17802Clause));
    assert(/unverified|manual/i.test(unverified.is17802Clause));

    const verified = mapWcagToIndianStandards('1.1.1');
    assert.equal(verified.isExactClauseVerified, true);
    assert(verified.gigw3Clause.includes('5.1'));
  });

  it('Final Review Security & Gate Regression: blocks bracketed IPv6/metadata SSRF, excludes active jobs on startup recovery, and blocks verification bypasses', async () => {
    // 1. SSRF private/metadata/bracketed IPv6 regression checks
    const blockedUrls = [
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/admin',
      'http://[::ffff:169.254.169.254]/latest/meta-data/',
      'http://[fd00:ec2::254]/latest/meta-data/',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://service.internal/health',
      'http://10.0.0.5/',
      'http://172.16.4.2/',
      'http://192.168.1.1/',
    ];
    for (const target of blockedUrls) {
      const verdict = await validatePublicAssessmentUrl(target, { skipDnsLookup: true });
      assert.equal(verdict.allowed, false, `Expected SSRF block for ${target}`);
    }
    assert.equal(isPrivateOrReservedIp('[::ffff:7f00:1]'), true);
    assert.equal(isPrivateOrReservedIp('64:ff9b::1'), true);
    assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

    // 2. Startup recovery excludes genuinely active post-boot jobs & in-memory active IDs
    const updatedIds: string[][] = [];
    const recovery = await recoverInterruptedAssessmentsOnStartup({
      bootCutoffIso: '2026-12-24T10:00:00.000Z',
      activeJobIds: new Set(['in-memory-active']),
      skipTempCleanup: true,
      clientOverride: {
        from: () => ({
          select: () => ({
            in: async () => ({
              data: [
                { id: 'old-orphaned', status: 'running', created_at: '2026-12-24T09:55:00.000Z' },
                { id: 'in-memory-active', status: 'running', created_at: '2026-12-24T09:58:00.000Z' },
                { id: 'brand-new-job', status: 'queued', created_at: '2026-12-24T10:00:01.000Z' },
              ],
              error: null,
            }),
          }),
          update: () => ({
            in: async (_col: string, ids: string[]) => {
              updatedIds.push(ids);
              return { error: null };
            },
          }),
        }),
      },
    });
    assert.equal(recovery.recoveredCount, 1);
    assert.deepEqual(recovery.recoveredIds, ['old-orphaned']);
    assert.deepEqual(updatedIds[0], ['old-orphaned']);

    // 3. Negative bypass tests for branch application & PR creation
    assert.throws(() =>
      assertProposalVerifiedForGitHubAction({
        lifecycleStatus: 'APPROVED',
        decisions: [{ decision: 'APPROVED', created_at: '2026-12-24T10:00:00Z' }],
        latestVerification: null,
        actionLabel: 'pull_request',
      }),
    );
    assert.throws(() =>
      assertProposalVerifiedForGitHubAction({
        lifecycleStatus: 'VERIFICATION_PASSED',
        decisions: [{ decision: 'APPROVED', created_at: '2026-12-24T10:00:00Z' }],
        latestVerification: { build_status: 'not_run', outcome: 'inconclusive', checks: [] },
        actionLabel: 'branch_apply',
      }),
    );
    assert.throws(() =>
      assertProposalVerifiedForGitHubAction({
        lifecycleStatus: 'VERIFICATION_PASSED',
        decisions: [{ decision: 'APPROVED', created_at: '2026-12-24T10:00:00Z' }],
        latestVerification: {
          build_status: 'passed',
          outcome: 'fixed_and_verified',
          checks: [{ status: 'passed', executionScope: 'isolated_fragment' }],
        },
        actionLabel: 'pull_request',
      }),
    );
    assert.throws(() =>
      assertProposalVerifiedForGitHubAction({
        lifecycleStatus: 'VERIFICATION_PASSED',
        decisions: [
          { decision: 'APPROVED', created_at: '2026-12-24T09:00:00Z' },
          { decision: 'REJECTED', created_at: '2026-12-24T10:00:00Z' },
        ],
        latestVerification: {
          build_status: 'passed',
          outcome: 'fixed_and_verified',
          checks: [{ status: 'passed', executionScope: 'rendered_app' }],
        },
        actionLabel: 'branch_apply',
      }),
    );
    assert.doesNotThrow(() =>
      assertProposalVerifiedForGitHubAction({
        lifecycleStatus: 'VERIFICATION_PASSED',
        decisions: [{ decision: 'APPROVED', created_at: '2026-12-24T10:00:00Z' }],
        latestVerification: {
          build_status: 'passed',
          outcome: 'fixed_and_verified',
          checks: [
            { status: 'passed', executionScope: 'compiled_build' },
            { status: 'passed', executionScope: 'rendered_app' },
          ],
        },
        actionLabel: 'pull_request',
      }),
    );
  });
});

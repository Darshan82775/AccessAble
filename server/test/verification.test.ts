import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import {
  createIsolatedTempDir,
  extractZipSafely,
  locateIssueInSource,
  removeDirSafe,
  resolveSafeInside,
} from '../src/lib/archiveSandbox.ts';
import {
  computeUnifiedDiff,
  generateRepairProposalWithGemini,
} from '../src/services/geminiRepairService.ts';
import { isPlaywrightBrowserAvailable } from '../src/workers/accessibilityScanner.ts';
import { runVerificationOnLocalWorkspace } from '../src/workers/verificationRunner.ts';

describe('Archive Sandbox Security & Diff Utilities', () => {
  it('blocks zip-slip path traversal entries and safely extracts valid archives', async () => {
    const evilZip = zipSync({
      '../escape.txt': strToU8('malicious'),
    });
    const tempDir = await createIsolatedTempDir('accessable-zip-test-');
    try {
      await assert.rejects(() => extractZipSafely(evilZip, tempDir), /Path traversal|Unsafe/);

      const goodZip = zipSync({
        'index.html': strToU8('<!doctype html><html lang="en"><body><main><h1>Hi</h1></main></body></html>'),
      });
      const files = await extractZipSafely(goodZip, tempDir);
      assert.deepEqual(files, ['index.html']);
    } finally {
      await removeDirSafe(tempDir);
    }
  });

  it('rejects path escape in resolveSafeInside', () => {
    assert.throws(() => resolveSafeInside('/tmp/root', '../../etc/passwd'));
  });

  it('computes unified diff and refuses to fabricate Gemini repair when key is unset', async () => {
    const diff = computeUnifiedDiff('<button></button>', '<button aria-label="Save"></button>', 'index.html');
    assert.ok(diff.includes('-<button></button>'));
    assert.ok(diff.includes('+<button aria-label="Save"></button>'));

    if (!process.env.GEMINI_API_KEY) {
      const res = await generateRepairProposalWithGemini({
        issueTitle: 'Buttons must have discernible text',
        ruleId: 'button-name',
        wcagCriterion: '4.1.2',
        severity: 'critical',
        selector: '#save-btn',
        domSnippet: '<button id="save-btn"></button>',
        filePath: 'index.html',
        originalSource: '<button id="save-btn"></button>',
      });
      assert.equal(res.ok, false);
    }
  });
});

describe('Isolated Multi-Layer Verification Runner', () => {
  it('verifies valid fixes, flags unresolved fixes, and catches regressions honestly', async (t) => {
    if (!isPlaywrightBrowserAvailable()) {
      t.skip('No Chromium/Chrome/Edge binary available');
      return;
    }

    const brokenHtml = `<!doctype html>
<html lang="en">
  <head><title>Verification Fixture</title></head>
  <body>
    <main>
      <h1>Checkout</h1>
      <button id="cart-btn" type="button"></button>
    </main>
  </body>
</html>`;

    const fixedHtml = `<!doctype html>
<html lang="en">
  <head><title>Verification Fixture</title></head>
  <body>
    <main>
      <h1>Checkout</h1>
      <button id="cart-btn" type="button" aria-label="Add to Cart"></button>
    </main>
  </body>
</html>`;

    const regressingHtml = `<!doctype html>
<html lang="en">
  <head><title>Verification Fixture</title></head>
  <body>
    <main>
      <h1>Checkout</h1>
      <button id="cart-btn" type="button" aria-label="Add to Cart"></button>
      <img src="/missing.png" />
    </main>
  </body>
</html>`;

    const tempDir = await createIsolatedTempDir('accessable-verify-test-');
    try {
      await fs.writeFile(path.join(tempDir, 'index.html'), brokenHtml, 'utf8');
      const loc = await locateIssueInSource(tempDir, '<button id="cart-btn" type="button"></button>', '#cart-btn');
      assert.equal(loc?.filePath, 'index.html');
      assert.equal(loc?.lineNumber, 7);

      // 1. Valid repair passes all verification layers
      const passReport = await runVerificationOnLocalWorkspace({
        projectRoot: tempDir,
        filePath: 'index.html',
        proposedSource: fixedHtml,
        targetRuleId: 'button-name',
        targetSelector: '#cart-btn',
        baselineRuleIds: ['button-name'],
        wcagLevel: '2.2-AA',
      });
      assert.equal(passReport.outcome, 'fixed_and_verified');
      assert.equal(passReport.overallStatus, 'passed');

      // 2. Unchanged / ineffective repair is marked unresolved
      const failReport = await runVerificationOnLocalWorkspace({
        projectRoot: tempDir,
        filePath: 'index.html',
        proposedSource: brokenHtml,
        targetRuleId: 'button-name',
        targetSelector: '#cart-btn',
        baselineRuleIds: ['button-name'],
        wcagLevel: '2.2-AA',
      });
      assert.equal(failReport.outcome, 'unresolved');
      assert.equal(failReport.overallStatus, 'failed');

      // 3. Patch that fixes button-name but introduces missing image alt is flagged as regression_detected
      const regReport = await runVerificationOnLocalWorkspace({
        projectRoot: tempDir,
        filePath: 'index.html',
        proposedSource: regressingHtml,
        targetRuleId: 'button-name',
        targetSelector: '#cart-btn',
        baselineRuleIds: ['button-name'],
        wcagLevel: '2.2-AA',
      });
      assert.equal(regReport.outcome, 'regression_detected');
      assert.equal(regReport.overallStatus, 'failed');
    } finally {
      await removeDirSafe(tempDir);
    }
  });
});

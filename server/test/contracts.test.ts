import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createIsolatedTempDir, removeDirSafe } from '../src/lib/archiveSandbox.ts';
import {
  isPlaywrightBrowserAvailable,
  launchAuditBrowser,
} from '../src/workers/accessibilityScanner.ts';
import { runInteractionContracts } from '../src/workers/interactionContractRunner.ts';
import { runVerificationOnLocalWorkspace } from '../src/workers/verificationRunner.ts';

async function withHtmlServer(html: string, fn: (url: string) => Promise<void>) {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind test HTML server');
  }
  try {
    await fn(`http://127.0.0.1:${addr.port}/`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Executable Interaction Contracts', () => {
  it('detects failing modal/status contracts, passes fixed implementations, and marks absent widgets inconclusive', async (t) => {
    if (!isPlaywrightBrowserAvailable()) {
      t.skip('No Chromium/Chrome/Edge binary available');
      return;
    }

    const brokenPage = `<!doctype html>
<html lang="en">
  <head><title>Broken Interactions</title></head>
  <body>
    <main>
      <h1>Store</h1>
      <button id="open-modal" type="button" aria-haspopup="dialog" aria-controls="info-dialog">Open Info</button>
      <div id="info-dialog" role="dialog" style="display:none"><button id="inside">Inside</button></div>
      <button id="cart-btn" type="button">Add to Cart</button>
      <span id="count">0</span>
    </main>
    <script>
      document.getElementById('open-modal').addEventListener('click', () => {
        document.getElementById('info-dialog').style.display = 'block';
        // Missing focus move, aria-modal, and Escape handler
      });
      document.getElementById('cart-btn').addEventListener('click', () => {
        document.getElementById('count').textContent = '1';
        // Visual count updates with no aria-live announcement
      });
    </script>
  </body>
</html>`;

    const accessiblePage = `<!doctype html>
<html lang="en">
  <head><title>Accessible Interactions</title></head>
  <body>
    <main>
      <h1>Store</h1>
      <button id="open-modal" type="button" aria-haspopup="dialog" aria-controls="info-dialog">Open Info</button>
      <div id="info-dialog" role="dialog" aria-modal="true" aria-label="Product info" hidden>
        <button id="inside" type="button">Inside</button>
      </div>
      <button id="cart-btn" type="button">Add to Cart</button>
      <span id="count">0</span>
      <div id="cart-status" role="status" aria-live="polite"></div>
    </main>
    <script>
      const trigger = document.getElementById('open-modal');
      const dialog = document.getElementById('info-dialog');
      const inside = document.getElementById('inside');
      trigger.addEventListener('click', () => {
        dialog.hidden = false;
        inside.focus();
      });
      dialog.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
          e.preventDefault();
          inside.focus();
        } else if (e.key === 'Escape') {
          dialog.hidden = true;
          trigger.focus();
        }
      });
      document.getElementById('cart-btn').addEventListener('click', () => {
        document.getElementById('count').textContent = '1';
        document.getElementById('cart-status').textContent = 'Added item to cart. Cart total: 1';
      });
    </script>
  </body>
</html>`;

    const browser = await launchAuditBrowser();
    try {
      await withHtmlServer(brokenPage, async (url) => {
        const page = await browser.newPage();
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        const results = await runInteractionContracts(page);
        await page.close();

        const modal = results.find((r) => r.componentType === 'modal_dialog');
        const status = results.find((r) => r.componentType === 'dynamic_status_message');
        const dropdown = results.find((r) => r.componentType === 'dropdown_menu');

        assert.equal(modal?.status, 'fail');
        assert.ok(modal?.failureIssue);
        assert.equal(status?.status, 'fail');
        assert.equal(status?.failureIssue?.wcagCriterion, '4.1.3');
        assert.equal(dropdown?.status, 'inconclusive');
      });

      await withHtmlServer(accessiblePage, async (url) => {
        const page = await browser.newPage();
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        const results = await runInteractionContracts(page);
        await page.close();

        const modal = results.find((r) => r.componentType === 'modal_dialog');
        const status = results.find((r) => r.componentType === 'dynamic_status_message');

        assert.equal(modal?.status, 'pass');
        assert.equal(status?.status, 'pass');
      });
    } finally {
      await browser.close();
    }
  });

  it('replays interaction contracts during isolated post-repair verification', async (t) => {
    if (!isPlaywrightBrowserAvailable()) {
      t.skip('No Chromium/Chrome/Edge binary available');
      return;
    }

    const fixedCartHtml = `<!doctype html>
<html lang="en">
  <head><title>Cart Verification</title></head>
  <body>
    <main>
      <h1>Product</h1>
      <button id="cart-btn" type="button">Add to Cart</button>
      <div id="cart-status" role="status" aria-live="polite"></div>
    </main>
    <script>
      document.getElementById('cart-btn').addEventListener('click', () => {
        document.getElementById('cart-status').textContent = '1 item in cart';
      });
    </script>
  </body>
</html>`;

    const tempDir = await createIsolatedTempDir('accessable-contract-verify-');
    try {
      await fs.writeFile(path.join(tempDir, 'index.html'), fixedCartHtml, 'utf8');
      const report = await runVerificationOnLocalWorkspace({
        projectRoot: tempDir,
        filePath: 'index.html',
        proposedSource: fixedCartHtml,
        targetRuleId: 'contract-dynamic-status-message',
        targetSelector: '#cart-btn',
        baselineRuleIds: ['contract-dynamic-status-message'],
        wcagLevel: '2.2-AA',
      });

      assert.equal(report.outcome, 'fixed_and_verified');
      const contractCheck = report.checks.find((c) => c.suite === 'interaction_contracts');
      assert.equal(contractCheck?.status, 'passed');
      assert.ok(contractCheck?.evidenceSummary.includes('Passed: 1'));
    } finally {
      await removeDirSafe(tempDir);
    }
  });

  it('ignores hidden controls and handles interactive buttons/forms without id attributes without timing out', async (t) => {
    if (!isPlaywrightBrowserAvailable()) {
      t.skip('No Chromium/Chrome/Edge binary available');
      return;
    }

    const trickyPage = `<!doctype html>
<html lang="en">
  <head><title>Selector Resilience</title></head>
  <body>
    <main>
      <h1>Controls Without IDs</h1>
      <button type="button" aria-expanded="false" style="display:none">Hidden Mobile Menu</button>
      <button type="button">Save Changes</button>
      <form style="display:none"><input required /><button type="submit">Hidden Submit</button></form>
      <form><input required aria-label="Email" /><input type="submit" value="Send" /></form>
    </main>
  </body>
</html>`;

    const browser = await launchAuditBrowser();
    try {
      await withHtmlServer(trickyPage, async (url) => {
        const page = await browser.newPage();
        page.setDefaultTimeout(15000);
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        const started = Date.now();
        const results = await runInteractionContracts(page, { actionTimeoutMs: 1200 });
        const elapsedMs = Date.now() - started;
        await page.close();

        assert.ok(elapsedMs < 5000, `Expected contracts to complete rapidly, took ${elapsedMs}ms`);
        assert.equal(results.length, 5);
        assert.equal(results.find((r) => r.componentType === 'expandable_section')?.status, 'inconclusive');
        assert.equal(results.find((r) => r.componentType === 'dynamic_form')?.status, 'fail');
      });
    } finally {
      await browser.close();
    }
  });
});

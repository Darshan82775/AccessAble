import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { computeIssuePriority } from '../src/lib/prioritisation.ts';
import { generateEvidenceGroundedInsight } from '../src/services/geminiInsightsService.ts';
import {
  checkPlaywrightWorkerStatus,
  isPlaywrightBrowserAvailable,
  runAccessibilityScan,
} from '../src/workers/accessibilityScanner.ts';

describe('Issue Prioritisation & Gemini Guardrails', () => {
  it('computes higher priority for critical task-blocking issues across multiple nodes', () => {
    const high = computeIssuePriority({
      ruleId: 'button-name',
      severity: 'critical',
      nodeCount: 4,
      origin: 'deterministic_axe',
    });
    const low = computeIssuePriority({
      ruleId: 'region',
      severity: 'minor',
      nodeCount: 1,
      origin: 'deterministic_axe',
    });

    assert.equal(high.blocksCriticalTask, true);
    assert.ok(high.priorityScore > low.priorityScore);
    assert.ok(high.priorityRationale.length >= 3);
  });

  it('refuses to fabricate Gemini insights when GEMINI_API_KEY is unset', async () => {
    const result = await generateEvidenceGroundedInsight({
      ruleId: 'button-name',
      title: 'Buttons must have discernible text',
      severity: 'critical',
      wcagCriterion: '4.1.2',
      selector: '#cart-btn',
      domSnippet: '<button id="cart-btn"></button>',
    });

    if (!process.env.GEMINI_API_KEY) {
      assert.equal(result.ok, false);
      assert.equal(result.insight, undefined);
    } else {
      assert.equal(typeof result.ok, 'boolean');
    }
  });
});

describe('Playwright + axe-core Scanner Integration', () => {
  it('executes a real headless scan and captures axe-core violations and screen-reader semantics', async (t) => {
    if (!isPlaywrightBrowserAvailable()) {
      t.skip('No Chromium/Chrome/Edge binary available in this environment');
      return;
    }

    const fixtureHtml = `<!doctype html>
<html>
  <head><title>AccessAble Scan Fixture</title></head>
  <body>
    <header><nav aria-label="Primary"><a href="#content">Skip</a></nav></header>
    <main id="content">
      <h1>Fixture Storefront</h1>
      <button id="icon-only-btn" type="button"></button>
      <div id="status" role="status" aria-live="polite">Cart empty</div>
    </main>
  </body>
</html>`;

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fixtureHtml);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      server.close();
      throw new Error('Failed to start fixture HTTP server');
    }

    try {
      const scan = await runAccessibilityScan({
        targetUrl: `http://127.0.0.1:${addr.port}/`,
        wcagLevel: '2.2-AA',
        includeScreenReaderSnapshot: true,
      });

      assert.equal(scan.pageTitle, 'AccessAble Scan Fixture');
      assert.ok(scan.playwrightVersion.startsWith('playwright/chromium '));
      assert.ok(scan.axeVersion.length > 0);
      assert.ok(scan.issues.some((i) => i.ruleId === 'button-name'));
      assert.ok(scan.issues.some((i) => i.ruleId === 'html-has-lang'));
      assert.ok(scan.screenReaderSnapshot.landmarks.some((l) => l.role === 'main'));
      assert.ok(scan.screenReaderSnapshot.headings.some((h) => h.level === 1 && h.text === 'Fixture Storefront'));
      assert.ok(scan.screenReaderSnapshot.liveRegions.some((r) => r.mode === 'polite'));
      assert.ok(scan.screenReaderSnapshot.focusOrder.length >= 2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('verifies real Chromium launch health and recovers cleanly after scan timeout', async (t) => {
    if (!isPlaywrightBrowserAvailable()) {
      t.skip('No Chromium/Chrome/Edge binary available in this environment');
      return;
    }

    const health = await checkPlaywrightWorkerStatus({ forceRefresh: true });
    assert.equal(health.status, 'connected');
    assert.ok(health.browserVersion && health.browserVersion.length > 0);

    const sockets = new Set<import('node:net').Socket>();
    let stallRequests = true;
    const server = http.createServer((_req, res) => {
      if (stallRequests) {
        // Deliberately hang response to trigger Playwright scan timeout
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html lang="en"><head><title>Recovered</title></head><body><main><h1>OK</h1></main></body></html>');
    });
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      server.close();
      throw new Error('Failed to start timeout test server');
    }

    const targetUrl = `http://127.0.0.1:${addr.port}/`;
    try {
      await assert.rejects(
        () =>
          runAccessibilityScan({
            targetUrl,
            wcagLevel: '2.2-AA',
            timeoutMs: 800,
            overallTimeoutMs: 1200,
          }),
        /timed out|Timeout/i,
      );

      // Tear down stalled sockets and verify lock + browser recover cleanly on a subsequent scan
      stallRequests = false;
      for (const s of sockets) s.destroy();

      const recovered = await runAccessibilityScan({
        targetUrl,
        wcagLevel: '2.2-AA',
        includeScreenReaderSnapshot: false,
        includeInteractionContracts: false,
      });
      assert.equal(recovered.pageTitle, 'Recovered');
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('completes domcontentloaded readiness without stalling on hanging background subresources', async (t) => {
    if (!isPlaywrightBrowserAvailable()) {
      t.skip('No Chromium/Chrome/Edge binary available');
      return;
    }

    const sockets = new Set<import('node:net').Socket>();
    const server = http.createServer((req, res) => {
      if (req.url === '/never-finishes') {
        // Leave connection open indefinitely to simulate stalled analytics/stream
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="en">
  <head><title>Fast Readiness</title></head>
  <body>
    <main>
      <h1>Loaded Despite Hanging Background Request</h1>
      <button type="button"></button>
    </main>
    <script>
      fetch('/never-finishes').catch(() => {});
    </script>
  </body>
</html>`);
    });
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      server.close();
      throw new Error('Failed to start hanging-subresource server');
    }

    try {
      const started = Date.now();
      const scan = await runAccessibilityScan({
        targetUrl: `http://127.0.0.1:${addr.port}/`,
        wcagLevel: '2.2-AA',
        includeScreenReaderSnapshot: true,
        navigationTimeoutMs: 5000,
        overallTimeoutMs: 12000,
      });
      const elapsedMs = Date.now() - started;

      assert.equal(scan.pageTitle, 'Fast Readiness');
      assert.ok(scan.issues.some((i) => i.ruleId === 'button-name'));
      assert.ok(elapsedMs < 8000, `Expected scan not to stall on hanging fetch, took ${elapsedMs}ms`);
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

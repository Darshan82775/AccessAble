import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import {
  closeBrowserSafely,
  launchAuditBrowser,
  recordKeyboardInteractionSequence,
  runAccessibilityScan,
} from '../src/workers/accessibilityScanner.ts';
import { executeMultiPageCrawl } from '../src/workers/multiPageCrawler.ts';

async function withHttpRouter(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Section 2 Features (Multi-page Crawl, Screenshots, Auth Scan, Keyboard Recording)', () => {
  it('2A & 2B: crawls sitemap + internal links, respects robots.txt, groups cross-page issues, and captures highlighted screenshots', async () => {
    await withHttpRouter(
      (req, res) => {
        const url = req.url || '/';
        if (url === '/robots.txt') {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('User-agent: *\nDisallow: /private\n');
          return;
        }
        if (url === '/sitemap.xml') {
          res.writeHead(200, { 'Content-Type': 'application/xml' });
          res.end(
            `<?xml version="1.0"?><urlset><url><loc>http://${req.headers.host}/about</loc></url><url><loc>http://${req.headers.host}/private</loc></url></urlset>`,
          );
          return;
        }
        if (url === '/about') {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(
            `<!doctype html><html lang="en"><head><title>About</title></head><body><main><h1>About Us</h1><img src="logo.png" width="120" height="40" /><a href="/contact">Contact</a></main></body></html>`,
          );
          return;
        }
        if (url === '/contact') {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(
            `<!doctype html><html lang="en"><head><title>Contact</title></head><body><main><h1>Contact</h1><button type="button" style="width:80px;height:30px;"></button></main></body></html>`,
          );
          return;
        }
        if (url === '/private') {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('<!doctype html><html lang="en"><head><title>Blocked</title></head><body>Private</body></html>');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          `<!doctype html><html lang="en"><head><title>Home</title></head><body><main><h1>Home</h1><img id="hero-img" src="hero.png" width="160" height="60" /><a href="/about">About</a><a href="/about?ref=nav">About Nav</a></main></body></html>`,
        );
      },
      async (baseUrl) => {
        const crawl = await executeMultiPageCrawl({
          entryUrl: `${baseUrl}/`,
          wcagLevel: '2.2-AA',
          includeScreenReaderSnapshot: true,
          includeKeyboardAudit: true,
          crawlConfig: { maxPages: 4, crawlDepth: 2, respectRobotsTxt: true },
          urlValidator: async (u) => ({ allowed: true, normalizedUrl: u }),
        });

        assert.equal(crawl.scanCoverage.pagesScanned, 3); // /, /about, /contact
        assert(crawl.scanCoverage.pagesSkipped.some((s) => s.url.includes('/private')));
        assert(crawl.combinedIssues.some((i) => i.ruleId === 'image-alt'));
        assert(crawl.combinedIssues.some((i) => i.ruleId === 'button-name'));
        const imgIssue = crawl.combinedIssues.find((i) => i.ruleId === 'image-alt');
        assert(imgIssue);
        assert.equal(
          Buffer.isBuffer(imgIssue._pendingScreenshotBuffer) &&
            imgIssue._pendingScreenshotBuffer.byteLength > 0,
          true,
        );
        assert.equal('screenshotDataUrl' in imgIssue.evidence, false);
      },
    );
  });

  it('2C: scans behind isolated test-account login and reports invalid credentials cleanly', async () => {
    await withHttpRouter(
      (req, res) => {
        const url = req.url || '/';
        const cookieHeader = req.headers.cookie || '';
        const authed = cookieHeader.includes('session=valid');

        if (url === '/auth' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += String(chunk);
          });
          req.on('end', () => {
            const params = new URLSearchParams(body);
            if (params.get('username') === 'tester@example.com' && params.get('password') === 'secret123') {
              res.writeHead(302, { 'Set-Cookie': 'session=valid; Path=/', Location: '/portal' });
              res.end();
            } else {
              res.writeHead(200, { 'Content-Type': 'text/html' });
              res.end(
                `<!doctype html><html lang="en"><head><title>Login</title></head><body><form method="POST" action="/auth"><input name="username" type="email"/><input name="password" type="password"/><button type="submit">Sign In</button><p role="alert">Invalid credentials</p></form></body></html>`,
              );
            }
          });
          return;
        }

        if (url === '/portal' && authed) {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(
            `<!doctype html><html lang="en"><head><title>Protected Student Portal</title></head><body><nav aria-label="Portal"><a id="logout-btn" href="/logout">Logout</a></nav><main><h1>Dashboard</h1><img src="/grade.png" width="100" height="40" /></main></body></html>`,
          );
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          `<!doctype html><html lang="en"><head><title>Login</title></head><body><form method="POST" action="/auth"><input name="username" type="email"/><input name="password" type="password"/><button type="submit">Sign In</button></form></body></html>`,
        );
      },
      async (baseUrl) => {
        const authedScan = await runAccessibilityScan({
          targetUrl: `${baseUrl}/portal`,
          wcagLevel: '2.2-AA',
          includeScreenReaderSnapshot: false,
          includeInteractionContracts: false,
          includeKeyboardAudit: false,
          captureScreenshots: false,
          authConfig: {
            username: 'tester@example.com',
            password: 'secret123',
            successIndicator: '#logout-btn',
          },
        });
        assert.equal(authedScan.pageTitle, 'Protected Student Portal');
        assert(authedScan.issues.some((i) => i.ruleId === 'image-alt'));

        await assert.rejects(
          () =>
            runAccessibilityScan({
              targetUrl: `${baseUrl}/portal`,
              wcagLevel: '2.2-AA',
              includeScreenReaderSnapshot: false,
              includeInteractionContracts: false,
              includeKeyboardAudit: false,
              authConfig: {
                username: 'tester@example.com',
                password: 'wrong-password',
                successIndicator: '#logout-btn',
              },
            }),
          /Authentication failed/,
        );
      },
    );
  });

  it('2D: records real Tab / Shift+Tab keyboard traversal, missing focus outlines, and keyboard traps', async () => {
    const html = `<!doctype html>
      <html lang="en">
      <head><title>Keyboard Audit Fixture</title>
      <style>
        #no-ring:focus { outline: none; box-shadow: none; }
      </style>
      </head>
      <body>
        <button id="good-btn" type="button">First</button>
        <button id="no-ring" type="button">No Ring</button>
        <input id="trap-input" type="text" aria-label="Trap" />
        <script>
          const trap = document.getElementById('trap-input');
          trap.addEventListener('keydown', (e) => {
            if (e.key === 'Tab') {
              e.preventDefault();
              trap.focus();
            }
          });
        </script>
      </body>
      </html>`;

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    const url = `http://127.0.0.1:${addr.port}/`;
    const browser = await launchAuditBrowser();
    let page: Awaited<ReturnType<typeof browser.newPage>> | null = null;
    try {
      page = await browser.newPage();
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      const record = await recordKeyboardInteractionSequence(page);
      assert(record.tabSequence.length >= 3);
      assert(record.missingFocusIndicatorCount >= 1);
      assert(record.keyboardTrapsDetected >= 1);
    } finally {
      await closeBrowserSafely(browser, undefined, page);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

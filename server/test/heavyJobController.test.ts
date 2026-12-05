import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { strToU8, zipSync } from 'fflate';
import type { Browser } from 'playwright';
import { createApp } from '../src/app.ts';
import {
  createIsolatedTempDir,
  extractZipSafely,
  removeDirSafe,
} from '../src/lib/archiveSandbox.ts';
import {
  cleanupIdleTempPaths,
  getHeavyJobStats,
  initiateGracefulShutdown,
  isShuttingDown,
  registerActiveAbort,
  registerActiveBrowser,
  registerTempPath,
  removePathSafely,
  resetHeavyJobControllerForTests,
  ShutdownRejectedError,
  throwIfShuttingDown,
  withHeavyJobLock,
} from '../src/lib/heavyJobController.ts';
import { errorHandler, HttpError } from '../src/middleware/errorHandler.ts';
import {
  createArchiveUploadMiddleware,
  UPLOAD_STAGING_DIR,
} from '../src/routes/assessments.ts';
import {
  closeBrowserSafely,
  isPlaywrightBrowserAvailable,
  runAccessibilityScan,
  withAuditBrowserLock,
} from '../src/workers/accessibilityScanner.ts';
import { executeArchiveAssessmentJob } from '../src/workers/archiveAssessmentRunner.ts';

async function withHtmlServer(
  handler: http.RequestListener,
  fn: (url: string, sockets: Set<import('node:net').Socket>) => Promise<void>,
): Promise<void> {
  const sockets = new Set<import('node:net').Socket>();
  const server = http.createServer(handler);
  server.on('connection', (sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to start test HTTP server');
  }

  try {
    await fn(`http://127.0.0.1:${addr.port}/`, sockets);
  } finally {
    for (const sock of sockets) sock.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Render Memory Stabilization & Heavy-Job Controller', () => {
  it('supports reentrant lock calls (GitHub -> Archive -> Browser) without deadlocking', async () => {
    resetHeavyJobControllerForTests();
    const trace: string[] = [];

    const result = await withHeavyJobLock({ type: 'github_assessment', id: 'gh-1' }, async () => {
      trace.push('github');
      return withHeavyJobLock({ type: 'archive_assessment', id: 'gh-1' }, async () => {
        trace.push('archive');
        return withAuditBrowserLock(async () => {
          trace.push('browser');
          return 'ok';
        });
      });
    });

    assert.equal(result, 'ok');
    assert.deepEqual(trace, ['github', 'archive', 'browser']);
    assert.equal(getHeavyJobStats().activeJob, null);
    assert.equal(getHeavyJobStats().queuedCount, 0);
  });

  it('serializes two simultaneous URL assessment requests so max concurrent heavy jobs is 1', async (t) => {
    if (!isPlaywrightBrowserAvailable()) {
      t.skip('No Chromium/Chrome/Edge binary available in this environment');
      return;
    }

    resetHeavyJobControllerForTests();
    let inFlightRequests = 0;
    let maxConcurrent = 0;

    await withHtmlServer(
      (_req, res) => {
        inFlightRequests += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlightRequests);
        setTimeout(() => {
          inFlightRequests -= 1;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            '<!doctype html><html lang="en"><head><title>Concurrent Test</title></head><body><main><h1>OK</h1></main></body></html>',
          );
        }, 60);
      },
      async (url) => {
        const [scanA, scanB] = await Promise.all([
          runAccessibilityScan({
            targetUrl: url,
            wcagLevel: '2.2-AA',
            includeScreenReaderSnapshot: false,
            includeInteractionContracts: false,
            assessmentId: 'url-a',
          }),
          runAccessibilityScan({
            targetUrl: url,
            wcagLevel: '2.2-AA',
            includeScreenReaderSnapshot: false,
            includeInteractionContracts: false,
            assessmentId: 'url-b',
          }),
        ]);

        assert.equal(scanA.pageTitle, 'Concurrent Test');
        assert.equal(scanB.pageTitle, 'Concurrent Test');
        assert.equal(maxConcurrent, 1);
      },
    );
  });

  it('queues ZIP assessment behind an active URL scan and cleans up temporary ZIP & extraction files', async (t) => {
    if (!isPlaywrightBrowserAvailable()) {
      t.skip('No Chromium/Chrome/Edge binary available in this environment');
      return;
    }

    resetHeavyJobControllerForTests();
    const events: string[] = [];
    const stagingDir = await createIsolatedTempDir('accessable-test-zip-stage-');
    const tempZipPath = path.join(stagingDir, 'sample.zip');
    const zipBytes = zipSync({
      'index.html': strToU8(
        '<!doctype html><html lang="en"><head><title>Zip App</title></head><body><main><h1>Zip</h1></main></body></html>',
      ),
    });
    await fs.writeFile(tempZipPath, zipBytes);

    try {
      await withHtmlServer(
        (_req, res) => {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            '<!doctype html><html lang="en"><head><title>Live URL</title></head><body><main><h1>URL</h1></main></body></html>',
          );
        },
        async (url) => {
          const urlJob = withHeavyJobLock({ type: 'url_assessment', id: 'url-1' }, async () => {
            events.push('url:start');
            const scan = await runAccessibilityScan({
              targetUrl: url,
              wcagLevel: '2.2-AA',
              includeScreenReaderSnapshot: false,
              includeInteractionContracts: false,
              assessmentId: 'url-1',
            });
            events.push('url:end');
            return scan;
          });

          const zipJob = withHeavyJobLock({ type: 'archive_assessment', id: 'zip-1' }, async () => {
            events.push('zip:start');
            const extractDir = await createIsolatedTempDir('accessable-test-extract-');
            registerTempPath(extractDir);
            try {
              const diskBytes = new Uint8Array(await fs.readFile(tempZipPath));
              const files = await extractZipSafely(diskBytes, extractDir);
              await removePathSafely(tempZipPath, '[test-zip]');
              assert.deepEqual(files, ['index.html']);
              events.push('zip:end');
              return files;
            } finally {
              await removePathSafely(extractDir, '[test-extract]');
            }
          });

          const [urlRes, zipFiles] = await Promise.all([urlJob, zipJob]);
          assert.equal(urlRes.pageTitle, 'Live URL');
          assert.deepEqual(zipFiles, ['index.html']);
          assert.deepEqual(events, ['url:start', 'url:end', 'zip:start', 'zip:end']);
        },
      );

      await assert.rejects(() => fs.access(tempZipPath));
    } finally {
      await removeDirSafe(stagingDir);
    }
  });

  it('releases lock reliably after failure or timeout so subsequent queued jobs succeed', async (t) => {
    if (!isPlaywrightBrowserAvailable()) {
      t.skip('No Chromium/Chrome/Edge binary available in this environment');
      return;
    }

    resetHeavyJobControllerForTests();

    const failingJob = withHeavyJobLock({ type: 'url_assessment', id: 'fail-1' }, async () => {
      throw new Error('Simulated worker error while holding lock');
    });

    let stallRequests = true;
    await withHtmlServer(
      (_req, res) => {
        if (stallRequests) return;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<!doctype html><html lang="en"><head><title>Recovered After Timeout</title></head><body><main><h1>OK</h1></main></body></html>',
        );
      },
      async (url, sockets) => {
        const timeoutJob = runAccessibilityScan({
          targetUrl: url,
          wcagLevel: '2.2-AA',
          timeoutMs: 600,
          overallTimeoutMs: 900,
          assessmentId: 'timeout-1',
        });

        await assert.rejects(() => failingJob, /Simulated worker error/);
        await assert.rejects(() => timeoutJob, /timed out/i);

        stallRequests = false;
        for (const s of sockets) s.destroy();

        const recovered = await runAccessibilityScan({
          targetUrl: url,
          wcagLevel: '2.2-AA',
          includeScreenReaderSnapshot: false,
          includeInteractionContracts: false,
          assessmentId: 'recover-1',
        });
        assert.equal(recovered.pageTitle, 'Recovered After Timeout');
        assert.equal(getHeavyJobStats().activeJob, null);
      },
    );
  });

  it('cleans up temporary ZIP file when executeArchiveAssessmentJob exits without DB or fails', async () => {
    resetHeavyJobControllerForTests();
    const tmpDir = await createIsolatedTempDir('accessable-cleanup-test-');
    const fakeZip = path.join(tmpDir, 'orphan.zip');
    await fs.writeFile(fakeZip, strToU8('not-needed'));

    try {
      await executeArchiveAssessmentJob({
        assessmentId: 'no-db-cleanup',
        projectId: 'proj-1',
        userId: 'user-1',
        zipFilePath: fakeZip,
        archiveLabel: 'orphan.zip',
        wcagLevel: '2.2-AA',
      });
      await assert.rejects(() => fs.access(fakeZip));
    } finally {
      await removeDirSafe(tmpDir);
    }
  });

  it('force-terminates only the hung Chromium child process when closeBrowserSafely exceeds timeout', async () => {
    resetHeavyJobControllerForTests();
    const dummyChild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], {
      stdio: 'ignore',
    });

    assert.ok(typeof dummyChild.pid === 'number' && dummyChild.pid > 0);

    try {
      const mockBrowser = {
        process: () => dummyChild,
        close: () => new Promise<void>(() => undefined), // Intentionally never resolves
      } as unknown as Browser;

      const outcome = await closeBrowserSafely(mockBrowser, null, null, {
        closeTimeoutMs: 80,
        label: '[test-cleanup-timeout]',
      });

      assert.equal(outcome.closedCleanly, false);
      assert.equal(outcome.forceKilled, true);
      // Confirm child process actually exited
      const exitCode = await new Promise<number | null>((resolve) => {
        if (dummyChild.exitCode !== null || dummyChild.signalCode !== null) {
          resolve(dummyChild.exitCode);
          return;
        }
        dummyChild.once('exit', (code) => resolve(code));
        setTimeout(() => resolve(dummyChild.exitCode), 1000);
      });
      assert.ok(exitCode !== null || dummyChild.signalCode !== null || dummyChild.killed);
    } finally {
      if (dummyChild.exitCode === null && !dummyChild.killed) {
        dummyChild.kill('SIGKILL');
      }
    }
  });

  it('handles graceful SIGTERM shutdown with multiple queued jobs, cleans resources, and closes server', async () => {
    resetHeavyJobControllerForTests();

    const app = createApp(['http://localhost:5173']);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const orphanTemp = path.join(os.tmpdir(), `accessable-shutdown-temp-${Date.now()}`);
    await fs.mkdir(orphanTemp, { recursive: true });
    registerTempPath(orphanTemp);

    let activeBrowserClosed = false;
    const fakeBrowser = {} as Browser;
    registerActiveBrowser(fakeBrowser, async () => {
      activeBrowserClosed = true;
    });

    try {
      let activeFinished = false;
      const activeJob = withHeavyJobLock({ type: 'url_assessment', id: 'active-shutdown' }, async () => {
        await new Promise((r) => setTimeout(r, 120));
        activeFinished = true;
        return 'finished';
      });

      const queued1 = withHeavyJobLock({ type: 'url_assessment', id: 'queued-1' }, async () => 'no');
      const queued2 = withHeavyJobLock({ type: 'archive_assessment', id: 'queued-2' }, async () => 'no');
      const queued3 = withHeavyJobLock({ type: 'verification', id: 'queued-3' }, async () => 'no');
      const queuedRejections = [
        assert.rejects(queued1, ShutdownRejectedError),
        assert.rejects(queued2, ShutdownRejectedError),
        assert.rejects(queued3, ShutdownRejectedError),
      ];

      let exitCode: number | null = null;
      await initiateGracefulShutdown({
        signal: 'SIGTERM',
        server,
        graceMs: 2000,
        exit: (code) => {
          exitCode = code;
        },
      });

      assert.equal(isShuttingDown(), true);
      assert.equal(activeFinished, true);
      assert.equal(await activeJob, 'finished');
      await Promise.all(queuedRejections);
      await assert.rejects(
        () => withHeavyJobLock({ type: 'url_assessment', id: 'new-after-shutdown' }, async () => 'no'),
        ShutdownRejectedError,
      );
      assert.equal(activeBrowserClosed, true);
      await assert.rejects(() => fs.access(orphanTemp));
      assert.equal(exitCode, 0);
      assert.equal(server.listening, false);
    } finally {
      await removeDirSafe(orphanTemp).catch(() => undefined);
      if (server.listening) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      resetHeavyJobControllerForTests();
    }
  });

  it('aborts stuck active job before deleting temp paths when shutdown grace expires, and skips un-exited active temp dirs', async () => {
    resetHeavyJobControllerForTests();

    const activeDir = path.join(os.tmpdir(), `accessable-active-dir-${Date.now()}`);
    const unownedDir = path.join(os.tmpdir(), `accessable-idle-dir-${Date.now()}`);
    await fs.mkdir(activeDir, { recursive: true });
    await fs.mkdir(unownedDir, { recursive: true });
    registerTempPath(unownedDir); // Queued/unowned file

    const timeline: string[] = [];
    let releaseStuckJob!: () => void;
    const stuckGate = new Promise<void>((resolve) => {
      releaseStuckJob = resolve;
    });

    const fakeBrowser = {} as Browser;
    registerActiveBrowser(fakeBrowser, async () => {
      timeline.push('browser_closed');
    });

    let sawActiveTempPresentDuringCleanupAttempt = false;
    const stuckJob = withHeavyJobLock({ type: 'archive_assessment', id: 'stuck-grace' }, async () => {
      registerTempPath(activeDir);
      const unregisterAbort = registerActiveAbort(() => {
        timeline.push('abort_signaled');
      });
      try {
        await stuckGate;
        // Verify shutdown did NOT delete activeDir while this job was still running
        await fs.access(activeDir);
        sawActiveTempPresentDuringCleanupAttempt = true;
        throwIfShuttingDown('post_wait_step');
      } finally {
        unregisterAbort();
      }
    });
    const stuckRejection = stuckJob.catch((e) => e);

    let exitCode: number | null = null;
    try {
      await initiateGracefulShutdown({
        signal: 'SIGTERM',
        graceMs: 40,
        postAbortDrainMs: 60,
        exit: (code) => {
          exitCode = code;
        },
      });

      assert.equal(timeline[0], 'abort_signaled');
      assert.equal(timeline[1], 'browser_closed');
      // Queued/unowned path was deleted, whereas active-job directory was preserved while job hadn't exited yet
      await assert.rejects(() => fs.access(unownedDir));
      await fs.access(activeDir);
      assert.equal(exitCode, 0);

      // Now unblock stuck job and verify it hits throwIfShuttingDown and saw activeDir intact
      releaseStuckJob();
      const caught = await stuckRejection;
      assert.ok(caught instanceof ShutdownRejectedError);
      assert.equal(sawActiveTempPresentDuringCleanupAttempt, true);
    } finally {
      releaseStuckJob();
      await removeDirSafe(activeDir).catch(() => undefined);
      await removeDirSafe(unownedDir).catch(() => undefined);
      resetHeavyJobControllerForTests();
    }
  });

  it('retains failed cleanup paths instead of silently unregistering them and cleans up on subsequent retry', async () => {
    resetHeavyJobControllerForTests();
    const tmpDir = await createIsolatedTempDir('accessable-retry-cleanup-');
    const targetFile = path.join(tmpDir, 'locked.zip');
    await fs.writeFile(targetFile, strToU8('data'));
    registerTempPath(targetFile);

    let rmCalls = 0;
    try {
      const okFirst = await removePathSafely(targetFile, '[test-retry]', {
        retries: 1,
        retryDelayMs: 10,
        rmImpl: async () => {
          rmCalls += 1;
          throw new Error('EBUSY: simulated file lock');
        },
      });

      assert.equal(okFirst, false);
      assert.equal(rmCalls, 2);
      assert.ok(
        getHeavyJobStats().trackedTempPathList.includes(targetFile),
        'Failed cleanup path must stay registered for retry',
      );

      const { tempPathsRemoved } = await cleanupIdleTempPaths();
      assert.equal(tempPathsRemoved, 1);
      assert.equal(getHeavyJobStats().trackedTempPaths, 0);
      await assert.rejects(() => fs.access(targetFile));
    } finally {
      await removeDirSafe(tmpDir);
      resetHeavyJobControllerForTests();
    }
  });

  it('cleans disk-staged upload files on oversized limit, downstream failure, and client disconnect', async () => {
    resetHeavyJobControllerForTests();
    await fs.mkdir(UPLOAD_STAGING_DIR, { recursive: true });
    const beforeFiles = new Set(await fs.readdir(UPLOAD_STAGING_DIR));

    const testApp = express();
    const uploadMiddleware = createArchiveUploadMiddleware(300); // 300-byte limit for test
    testApp.post('/upload-fail', uploadMiddleware, async (req, _res, next) => {
      try {
        throw new HttpError(500, 'SERVER_ERROR', 'Simulated Supabase upload failure');
      } catch (err) {
        if (req.file?.path) {
          await removePathSafely(req.file.path, '[test-upload-fail]');
        }
        next(err);
      }
    });
    testApp.use(errorHandler);

    const server = http.createServer(testApp);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind upload test server');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. Downstream failure (> route throws 500) cleans staged file via controller / finally simulation
      const smallForm = new FormData();
      smallForm.append('archive', new Blob([new Uint8Array(64)], { type: 'application/zip' }), 'small.zip');
      const failRes = await fetch(`${baseUrl}/upload-fail`, { method: 'POST', body: smallForm });
      assert.equal(failRes.status, 500);
      await cleanupIdleTempPaths();

      // 2. Oversized file (> 300 bytes) returns HTTP 413 and deletes partial staged file
      const bigForm = new FormData();
      bigForm.append('archive', new Blob([new Uint8Array(1024)], { type: 'application/zip' }), 'too-big.zip');
      const bigRes = await fetch(`${baseUrl}/upload-fail`, { method: 'POST', body: bigForm });
      assert.equal(bigRes.status, 413);

      // 3. Premature client abort cleans any staged partial file
      await new Promise<void>((resolve) => {
        const req = http.request(`${baseUrl}/upload-fail`, {
          method: 'POST',
          headers: { 'Content-Type': 'multipart/form-data; boundary=----TestBoundary' },
        });
        req.on('error', () => resolve());
        req.write('------TestBoundary\r\nContent-Disposition: form-data; name="archive"; filename="abort.zip"\r\nContent-Type: application/zip\r\n\r\npartial');
        setTimeout(() => {
          req.destroy();
          setTimeout(resolve, 250);
        }, 40);
      });

      await cleanupIdleTempPaths();
      const afterFiles = await fs.readdir(UPLOAD_STAGING_DIR);
      const leftover = afterFiles.filter((f) => !beforeFiles.has(f));
      assert.deepEqual(leftover, []);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      resetHeavyJobControllerForTests();
    }
  });

  it('resetHeavyJobControllerForTests clears all tracked browsers, temp paths, and waiters safely', async () => {
    resetHeavyJobControllerForTests();
    registerActiveBrowser({} as Browser, async () => undefined);
    registerTempPath(path.join(os.tmpdir(), 'fake-temp-for-reset'));
    assert.equal(getHeavyJobStats().trackedBrowsers, 1);
    assert.equal(getHeavyJobStats().trackedTempPaths, 1);

    resetHeavyJobControllerForTests();
    const stats = getHeavyJobStats();
    assert.equal(stats.shuttingDown, false);
    assert.equal(stats.activeJob, null);
    assert.equal(stats.queuedCount, 0);
    assert.equal(stats.trackedBrowsers, 0);
    assert.equal(stats.trackedTempPaths, 0);
  });
});

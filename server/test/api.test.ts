import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.ts';
import { isPlaywrightBrowserAvailable } from '../src/workers/accessibilityScanner.ts';

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Failed to bind test server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('AccessAble Express API Foundation', () => {
  it('GET /health honestly reports service configuration status', async () => {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/health`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.apiGateway, 'connected');
      assert.equal(
        body.playwrightWorker,
        isPlaywrightBrowserAvailable() ? 'connected' : 'not_configured',
      );
      assert.ok(typeof body.checkedAt === 'string');
    });
  });

  it('protected routes reject unconfigured or unauthenticated requests rather than returning mock data', async () => {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/projects`);
      assert.ok(res.status === 401 || res.status === 503);
      const body = (await res.json()) as Record<string, unknown>;
      assert.ok(body.code === 'UNAUTHORIZED' || body.code === 'BACKEND_NOT_CONFIGURED');
    });
  });
});

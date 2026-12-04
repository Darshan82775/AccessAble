import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.ts';
import { getAllowedCorsOrigins } from '../src/config/env.ts';
import {
  checkPlaywrightWorkerStatus,
  isPlaywrightBrowserAvailable,
} from '../src/workers/accessibilityScanner.ts';

async function withServer(
  fn: (baseUrl: string) => Promise<void>,
  customOrigins?: string[],
) {
  const app = createApp(customOrigins);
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
    const expectedPlaywright = await checkPlaywrightWorkerStatus({ forceRefresh: true });
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/health`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.apiGateway, 'connected');
      assert.equal(body.playwrightWorker, expectedPlaywright.status);
      if (isPlaywrightBrowserAvailable() && expectedPlaywright.status === 'connected') {
        assert.equal(body.playwrightWorker, 'connected');
      }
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

  it('parses CORS_ORIGIN, CORS_ORIGINS, and FRONTEND_APP_URL cleanly while normalizing slashes, quotes, and rejecting wildcards', () => {
    const origins = getAllowedCorsOrigins({
      CORS_ORIGIN: 'http://localhost:5173/ , http://localhost:5174',
      CORS_ORIGINS: ' "https://accessable-app.vercel.app/" , * , invalid-url , https://staging.example.com ',
      FRONTEND_APP_URL: 'https://accessable-app.vercel.app/',
    });

    assert.deepEqual(origins, [
      'http://localhost:5173',
      'http://localhost:5174',
      'https://accessable-app.vercel.app',
      'https://staging.example.com',
    ]);
    assert.equal(origins.includes('*'), false);
  });

  it('allows exact Vercel and localhost origins on OPTIONS preflight, GET /health, and /api/v1/overview while blocking untrusted origins', async () => {
    const origins = getAllowedCorsOrigins({
      CORS_ORIGIN: 'http://localhost:5173',
      CORS_ORIGINS: 'https://accessable-app.vercel.app',
      FRONTEND_APP_URL: 'https://accessable-app.vercel.app',
    });

    await withServer(async (baseUrl) => {
      // 1. OPTIONS preflight for /health with Authorization + Content-Type
      const healthPreflight = await fetch(`${baseUrl}/health`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://accessable-app.vercel.app',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'authorization, content-type',
        },
      });
      assert.equal(healthPreflight.status, 204);
      assert.equal(
        healthPreflight.headers.get('access-control-allow-origin'),
        'https://accessable-app.vercel.app',
      );
      assert.equal(healthPreflight.headers.get('access-control-allow-credentials'), 'true');
      const allowHeaders = (healthPreflight.headers.get('access-control-allow-headers') ?? '').toLowerCase();
      assert.ok(allowHeaders.includes('authorization'));
      assert.ok(allowHeaders.includes('content-type'));

      // 2. OPTIONS preflight for /api/v1/overview from Vercel origin
      const overviewPreflight = await fetch(`${baseUrl}/api/v1/overview`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://accessable-app.vercel.app',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type',
        },
      });
      assert.equal(overviewPreflight.status, 204);
      assert.equal(
        overviewPreflight.headers.get('access-control-allow-origin'),
        'https://accessable-app.vercel.app',
      );

      // 3. Actual GET /health with Authorization Bearer header from Vercel origin
      const healthGet = await fetch(`${baseUrl}/health`, {
        headers: {
          Origin: 'https://accessable-app.vercel.app',
          Authorization: 'Bearer test-token',
        },
      });
      assert.equal(healthGet.status, 200);
      assert.equal(
        healthGet.headers.get('access-control-allow-origin'),
        'https://accessable-app.vercel.app',
      );

      // 4. Unauthenticated GET /api/v1/overview from Vercel returns 401/503 WITH CORS headers preserved
      const overviewGet = await fetch(`${baseUrl}/api/v1/overview`, {
        headers: {
          Origin: 'https://accessable-app.vercel.app',
        },
      });
      assert.ok(overviewGet.status === 401 || overviewGet.status === 503);
      assert.equal(
        overviewGet.headers.get('access-control-allow-origin'),
        'https://accessable-app.vercel.app',
      );

      // 5. Localhost origin remains allowed
      const localGet = await fetch(`${baseUrl}/health`, {
        headers: { Origin: 'http://localhost:5173' },
      });
      assert.equal(localGet.status, 200);
      assert.equal(localGet.headers.get('access-control-allow-origin'), 'http://localhost:5173');

      // 6. Untrusted origin must NOT receive Access-Control-Allow-Origin
      const evilGet = await fetch(`${baseUrl}/health`, {
        headers: { Origin: 'https://untrusted.example' },
      });
      assert.equal(evilGet.headers.get('access-control-allow-origin'), null);
    }, origins);
  });
});

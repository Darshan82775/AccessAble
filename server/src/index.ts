import { createApp } from './app.ts';
import { getAllowedCorsOrigins, serverEnv } from './config/env.ts';
import {
  formatMemoryForLog,
  initiateGracefulShutdown,
} from './lib/heavyJobController.ts';
import { recoverInterruptedAssessmentsOnStartup } from './lib/startupRecovery.ts';

const app = createApp();
const allowedCorsOrigins = getAllowedCorsOrigins();
const bootCutoffIso = new Date().toISOString();

async function startServer(): Promise<void> {
  // Recover interrupted jobs before accepting new HTTP requests so active jobs cannot be swept.
  await recoverInterruptedAssessmentsOnStartup({ bootCutoffIso });

  const server = app.listen(serverEnv.PORT, () => {
    console.log(
      `AccessAble API server listening on http://localhost:${serverEnv.PORT} (${formatMemoryForLog()})`,
    );
    console.log(
      `Allowed CORS origins: ${allowedCorsOrigins.length > 0 ? allowedCorsOrigins.join(', ') : '(none)'}`,
    );
  });

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      void initiateGracefulShutdown({
        signal,
        server,
        graceMs: 12000,
        exit: (code) => process.exit(code),
      });
    });
  }
}

void startServer();

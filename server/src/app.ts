import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { getAllowedCorsOrigins } from './config/env.ts';
import { errorHandler } from './middleware/errorHandler.ts';
import { assessmentsRouter } from './routes/assessments.ts';
import { githubRouter } from './routes/github.ts';
import { healthRouter } from './routes/health.ts';
import { issuesRouter } from './routes/issues.ts';
import { overviewRouter } from './routes/overview.ts';
import { projectsRouter } from './routes/projects.ts';
import { repairsRouter } from './routes/repairs.ts';
import { reportsRouter } from './routes/reports.ts';
import { verificationRouter } from './routes/verification.ts';

export function createApp(customAllowedOrigins?: string[]) {
  const app = express();
  const allowedOrigins = customAllowedOrigins ?? getAllowedCorsOrigins();
  const corsMiddleware = cors({
    origin: allowedOrigins.length > 0 ? allowedOrigins : false,
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Accept', 'X-Requested-With'],
    optionsSuccessStatus: 204,
  });

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(corsMiddleware);
  app.options('*', corsMiddleware);
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  app.use('/health', healthRouter);
  app.use('/api/v1/overview', overviewRouter);
  app.use('/api/v1/projects', projectsRouter);
  app.use('/api/v1/assessments', assessmentsRouter);
  app.use('/api/v1', issuesRouter);
  app.use('/api/v1/repairs', repairsRouter);
  app.use('/api/v1/verification-runs', verificationRouter);
  app.use('/api/v1/reports', reportsRouter);
  app.use('/api/v1/integrations/github', githubRouter);

  app.use(errorHandler);
  return app;
}

import { randomUUID } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { isGitHubConfigured } from '../config/env.ts';
import { deleteAssessmentPermanently } from '../lib/deletionService.ts';
import {
  getInstallationAccessToken,
  resolveBranchHeadSha,
} from '../lib/githubApp.ts';
import {
  isShuttingDown,
  registerTempPath,
  removePathSafely,
} from '../lib/heavyJobController.ts';
import {
  findOrCreateArchiveProject,
  findOrCreateGitHubProject,
  findOrCreateUrlProject,
} from '../lib/projectIdentity.ts';
import { validatePublicAssessmentUrl } from '../lib/ssrf.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { HttpError } from '../middleware/errorHandler.ts';
import { executeArchiveAssessmentJob } from '../workers/archiveAssessmentRunner.ts';
import { executeAssessmentJob } from '../workers/assessmentRunner.ts';
import { executeGitHubAssessmentJob } from '../workers/githubAssessmentRunner.ts';

export const assessmentsRouter = Router();
assessmentsRouter.use(requireAuth);

const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const ALLOWED_ARCHIVE_EXT = ['.zip', '.tar.gz', '.tgz'];
export const UPLOAD_STAGING_DIR = path.join(os.tmpdir(), 'accessable-upload-staging');

interface UploadTrackedRequest extends AuthenticatedRequest {
  _stagedUploadPath?: string;
  _handedOffToArchiveJob?: boolean;
}

export function createArchiveUploadMiddleware(maxBytes = MAX_ARCHIVE_BYTES) {
  const diskMulter = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        try {
          fsSync.mkdirSync(UPLOAD_STAGING_DIR, { recursive: true, mode: 0o700 });
          cb(null, UPLOAD_STAGING_DIR);
        } catch (err) {
          cb(
            err instanceof Error ? err : new Error('Failed to prepare staging directory.'),
            UPLOAD_STAGING_DIR,
          );
        }
      },
      filename: (req, file, cb) => {
        const safeName = file.originalname.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
        const filename = `${Date.now()}-${randomUUID()}-${safeName}`;
        const fullPath = path.join(UPLOAD_STAGING_DIR, filename);
        (req as UploadTrackedRequest)._stagedUploadPath = fullPath;
        registerTempPath(fullPath);
        cb(null, filename);
      },
    }),
    limits: { fileSize: maxBytes, files: 1 },
  });

  const singleUpload = diskMulter.single('archive');

  return (req: Request, res: Response, next: NextFunction): void => {
    const trackedReq = req as UploadTrackedRequest;
    let clientAborted = false;
    let cleanupInFlight: Promise<boolean> | null = null;

    const runStagedCleanup = (tag: string, targetPath?: string): Promise<boolean> => {
      const p = targetPath ?? trackedReq._stagedUploadPath ?? req.file?.path;
      if (!p || trackedReq._handedOffToArchiveJob) return Promise.resolve(true);
      if (!cleanupInFlight) {
        cleanupInFlight = removePathSafely(p, tag).finally(() => {
          cleanupInFlight = null;
        });
      }
      return cleanupInFlight;
    };

    const cleanupOnPrematureClose = () => {
      clientAborted = true;
      void runStagedCleanup('[assessments-upload-abort]');
    };

    const onResClose = () => {
      if (!res.writableFinished) {
        cleanupOnPrematureClose();
      }
    };

    req.once('aborted', cleanupOnPrematureClose);
    res.once('close', onResClose);

    singleUpload(req, res, async (err?: unknown) => {
      const stagedPath = trackedReq._stagedUploadPath || req.file?.path;
      if (err) {
        req.removeListener('aborted', cleanupOnPrematureClose);
        res.removeListener('close', onResClose);
        await runStagedCleanup('[assessments-upload-error]', stagedPath);
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            next(
              new HttpError(
                413,
                'VALIDATION_ERROR',
                `Archive exceeds maximum upload size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
              ),
            );
            return;
          }
          next(new HttpError(422, 'VALIDATION_ERROR', err.message));
          return;
        }
        next(err);
        return;
      }

      if (clientAborted || res.writableEnded) {
        req.removeListener('aborted', cleanupOnPrematureClose);
        res.removeListener('close', onResClose);
        await runStagedCleanup('[assessments-upload-closed]', stagedPath);
        return;
      }

      next();
    });
  };
}

const handleArchiveUpload = createArchiveUploadMiddleware();

const createUrlOrGithubSchema = z.discriminatedUnion('sourceType', [
  z.object({
    sourceType: z.literal('url'),
    projectId: z.string().uuid().optional(),
    projectName: z.string().trim().min(1).max(120),
    targetUrl: z.string().trim().url(),
    wcagLevel: z.enum(['2.1-AA', '2.2-AA', '2.2-AAA']),
    includeKeyboardAudit: z.boolean().default(true),
    includeScreenReaderSnapshot: z.boolean().default(true),
    viewportPreset: z.enum(['desktop', 'mobile', 'both']).default('both'),
    crawlConfig: z
      .object({
        maxPages: z.number().int().min(1).max(8).default(1),
        crawlDepth: z.number().int().min(1).max(3).default(2),
        respectRobotsTxt: z.boolean().default(true),
      })
      .optional(),
    authConfig: z
      .object({
        loginUrl: z.string().trim().url().optional(),
        username: z.string().min(1).max(200),
        password: z.string().min(1).max(200),
        usernameSelector: z.string().trim().max(200).optional(),
        passwordSelector: z.string().trim().max(200).optional(),
        submitSelector: z.string().trim().max(200).optional(),
        successIndicator: z.string().trim().max(200).optional(),
      })
      .optional(),
  }),
  z.object({
    sourceType: z.literal('github'),
    projectId: z.string().uuid().optional(),
    projectName: z.string().trim().min(1).max(120),
    repositorySlug: z.string().trim().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
    branch: z.string().trim().min(1).max(120),
    wcagLevel: z.enum(['2.1-AA', '2.2-AA', '2.2-AAA']),
    includeKeyboardAudit: z.boolean().default(true),
    includeScreenReaderSnapshot: z.boolean().default(true),
  }),
]);

assessmentsRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    let query = db
      .from('assessments')
      .select('*, projects(name), issues(id), ai_insights(id)')
      .eq('user_id', req.userId!)
      .order('created_at', { ascending: false });

    if (typeof req.query.projectId === 'string' && req.query.projectId) {
      query = query.eq('project_id', req.query.projectId);
    }
    if (typeof req.query.repositorySlug === 'string' && req.query.repositorySlug) {
      query = query.eq('repository_slug', req.query.repositorySlug);
    }
    if (typeof req.query.branch === 'string' && req.query.branch) {
      query = query.eq('branch', req.query.branch);
    }

    const { data, error } = await query;
    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    res.json(
      (data ?? []).map((row) => ({
        id: row.id,
        projectId: row.project_id,
        projectName: (row.projects as { name?: string } | null)?.name ?? 'Project',
        sourceType: row.source_type,
        targetLabel: row.target_label,
        repositorySlug: row.repository_slug ?? undefined,
        branch: row.branch ?? undefined,
        commitSha: row.commit_sha ?? undefined,
        wcagLevel: row.wcag_level,
        status: row.status,
        frameworkDetected: row.framework_detected ?? undefined,
        axeVersion: row.axe_version ?? undefined,
        playwrightVersion: row.playwright_version ?? undefined,
        errorMessage: row.error_message ?? undefined,
        issueCount: Array.isArray(row.issues) ? row.issues.length : 0,
        insightCount: Array.isArray(row.ai_insights) ? row.ai_insights.length : 0,
        createdAt: row.created_at,
        completedAt: row.completed_at ?? undefined,
      })),
    );
  } catch (err) {
    next(err);
  }
});

// Section 3.6: Scheduled accessibility scans & optional email alert preferences
assessmentsRouter.get('/schedules', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const { data, error } = await db
      .from('activity_events')
      .select('id, project_id, summary, metadata, created_at')
      .eq('user_id', req.userId!)
      .eq('event_type', 'assessment')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    const schedules = (data ?? [])
      .map((row) => {
        const meta = (row.metadata ?? {}) as {
          scanSchedule?: {
            id: string;
            projectName: string;
            targetUrl: string;
            wcagLevel: '2.1-AA' | '2.2-AA' | '2.2-AAA';
            frequency: 'daily' | 'weekly';
            alertEmail?: string;
            lastRunAt?: string;
            deleted?: boolean;
          };
        };
        if (!meta.scanSchedule || meta.scanSchedule.deleted) return null;
        return {
          eventId: row.id,
          projectId: row.project_id,
          createdAt: row.created_at,
          executionMode: 'manual_trigger_only',
          automaticSchedulingActive: false,
          emailAlertsOperational: false,
          ...meta.scanSchedule,
        };
      })
      .filter(Boolean);

    res.json(schedules);
  } catch (err) {
    next(err);
  }
});

assessmentsRouter.post('/schedules', async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = z
      .object({
        projectName: z.string().trim().min(1).max(120),
        targetUrl: z.string().trim().url(),
        wcagLevel: z.enum(['2.1-AA', '2.2-AA', '2.2-AAA']).default('2.2-AA'),
        frequency: z.enum(['daily', 'weekly']).default('weekly'),
        alertEmail: z.string().trim().email().optional(),
      })
      .parse(req.body);

    const ssrf = await validatePublicAssessmentUrl(body.targetUrl);
    if (!ssrf.allowed || !ssrf.normalizedUrl) {
      throw new HttpError(422, 'VALIDATION_ERROR', ssrf.reason ?? 'Target URL failed SSRF check.');
    }

    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const project = await findOrCreateUrlProject({
      db,
      userId,
      projectName: body.projectName,
      targetUrl: ssrf.normalizedUrl,
    });

    const scheduleId = randomUUID();
    const { data: ev, error } = await db
      .from('activity_events')
      .insert({
        user_id: userId,
        project_id: project.id,
        event_type: 'assessment',
        summary: `Saved manual monitoring preset (${body.frequency} cadence label, manual trigger only) for ${ssrf.normalizedUrl}`,
        metadata: {
          scanSchedule: {
            id: scheduleId,
            projectName: project.name,
            targetUrl: ssrf.normalizedUrl,
            wcagLevel: body.wcagLevel,
            frequency: body.frequency,
            alertEmail: body.alertEmail,
          },
        },
      })
      .select('id, created_at')
      .single();

    if (error || !ev) {
      throw new HttpError(500, 'SERVER_ERROR', error?.message ?? 'Failed to save schedule.');
    }

    res.status(201).json({
      id: scheduleId,
      eventId: ev.id,
      projectId: project.id,
      projectName: project.name,
      targetUrl: ssrf.normalizedUrl,
      wcagLevel: body.wcagLevel,
      frequency: body.frequency,
      alertEmail: body.alertEmail,
      createdAt: ev.created_at,
    });
  } catch (err) {
    next(err);
  }
});

assessmentsRouter.post('/schedules/:scheduleId/trigger', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const { data: events, error } = await db
      .from('activity_events')
      .select('id, project_id, metadata')
      .eq('user_id', userId)
      .eq('event_type', 'assessment')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    const matched = (events ?? []).find((row) => {
      const meta = row.metadata as { scanSchedule?: { id?: string; deleted?: boolean } } | null;
      return meta?.scanSchedule?.id === req.params.scheduleId && !meta.scanSchedule.deleted;
    });

    const sched = (matched?.metadata as {
      scanSchedule?: {
        id: string;
        projectName: string;
        targetUrl: string;
        wcagLevel: '2.1-AA' | '2.2-AA' | '2.2-AAA';
        frequency: 'daily' | 'weekly';
        alertEmail?: string;
      };
    } | null)?.scanSchedule;

    if (!matched || !sched) {
      throw new HttpError(404, 'NOT_FOUND', 'Scheduled scan not found.');
    }

    const { data: assessment, error: assessErr } = await db
      .from('assessments')
      .insert({
        project_id: matched.project_id,
        user_id: userId,
        source_type: 'url',
        target_label: sched.targetUrl,
        wcag_level: sched.wcagLevel,
        status: 'queued',
      })
      .select()
      .single();

    if (assessErr || !assessment) {
      throw new HttpError(500, 'SERVER_ERROR', assessErr?.message ?? 'Failed to queue scheduled scan.');
    }

    const now = new Date().toISOString();
    await db
      .from('activity_events')
      .update({
        metadata: {
          scanSchedule: {
            ...sched,
            lastRunAt: now,
          },
        },
      })
      .eq('id', matched.id);

    void executeAssessmentJob({
      assessmentId: assessment.id as string,
      projectId: String(matched.project_id),
      userId,
      targetUrl: sched.targetUrl,
      wcagLevel: sched.wcagLevel,
      includeKeyboardAudit: true,
      includeScreenReaderSnapshot: true,
      viewportPreset: 'both',
    });

    res.status(201).json({
      assessmentId: assessment.id,
      projectId: matched.project_id,
      status: assessment.status,
      alertNote: sched.alertEmail
        ? `Scan queued via manual trigger. Automated email delivery to ${sched.alertEmail} is not active; inspect results directly in Reports & History.`
        : 'Scan queued via manual trigger.',
    });
  } catch (err) {
    next(err);
  }
});

assessmentsRouter.delete('/schedules/:scheduleId', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const { data: events, error } = await db
      .from('activity_events')
      .select('id')
      .eq('user_id', req.userId!)
      .eq('event_type', 'assessment')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    // Filter match carefully by querying with metadata first
    const { data: matching } = await db
      .from('activity_events')
      .select('id, metadata')
      .eq('user_id', req.userId!)
      .eq('event_type', 'assessment')
      .in('id', (events ?? []).map((e) => e.id));

    const hit = (matching ?? []).find((row) => {
      const m = row.metadata as { scanSchedule?: { id?: string } } | null;
      return m?.scanSchedule?.id === req.params.scheduleId;
    });
    if (hit) {
      await db.from('activity_events').delete().eq('id', hit.id).eq('user_id', req.userId!);
    }
    res.json({ deleted: Boolean(hit) });
  } catch (err) {
    next(err);
  }
});

assessmentsRouter.get('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const { data, error } = await db
      .from('assessments')
      .select('*, projects(name), issues(id), ai_insights(id)')
      .eq('id', req.params.id)
      .eq('user_id', req.userId!)
      .single();

    if (error || !data) {
      throw new HttpError(404, 'NOT_FOUND', 'Assessment not found.');
    }

    const { data: events } = await db
      .from('activity_events')
      .select('metadata, created_at')
      .eq('project_id', data.project_id)
      .eq('user_id', req.userId!)
      .eq('event_type', 'assessment')
      .order('created_at', { ascending: false })
      .limit(20);

    const matchedCoverageEvent = (events ?? []).find((ev) => {
      const meta = ev.metadata as {
        assessmentId?: string;
        scanCoverage?: unknown;
        keyboardAudit?: unknown;
        keyboardAuditStatus?: unknown;
      } | null;
      return (
        meta?.assessmentId === data.id &&
        (meta?.scanCoverage || meta?.keyboardAudit || meta?.keyboardAuditStatus)
      );
    });
    const matchedMeta = matchedCoverageEvent?.metadata as {
      scanCoverage?: unknown;
      keyboardAudit?: unknown;
      keyboardAuditStatus?: string;
    } | null;
    const scanCoverage = matchedMeta?.scanCoverage;
    const keyboardAudit = matchedMeta?.keyboardAudit;
    const keyboardAuditStatus = matchedMeta?.keyboardAuditStatus;

    res.json({
      id: data.id,
      projectId: data.project_id,
      projectName: (data.projects as { name?: string } | null)?.name ?? 'Project',
      sourceType: data.source_type,
      targetLabel: data.target_label,
      repositorySlug: data.repository_slug ?? undefined,
      branch: data.branch ?? undefined,
      commitSha: data.commit_sha ?? undefined,
      wcagLevel: data.wcag_level,
      status: data.status,
      frameworkDetected: data.framework_detected ?? undefined,
      axeVersion: data.axe_version ?? undefined,
      playwrightVersion: data.playwright_version ?? undefined,
      errorMessage: data.error_message ?? undefined,
      issueCount: Array.isArray(data.issues) ? data.issues.length : 0,
      insightCount: Array.isArray(data.ai_insights) ? data.ai_insights.length : 0,
      scanCoverage: scanCoverage ?? undefined,
      keyboardAudit: keyboardAudit ?? undefined,
      keyboardAuditStatus: keyboardAuditStatus ?? undefined,
      createdAt: data.created_at,
      completedAt: data.completed_at ?? undefined,
    });
  } catch (err) {
    next(err);
  }
});

assessmentsRouter.post('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    if (isShuttingDown()) {
      throw new HttpError(
        503,
        'SERVER_SHUTTING_DOWN',
        'Server is shutting down and cannot accept new assessments. Please retry shortly.',
      );
    }
    const body = createUrlOrGithubSchema.parse(req.body);
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;

    if (body.sourceType === 'github') {
      if (!isGitHubConfigured()) {
        throw new HttpError(
          503,
          'BACKEND_NOT_CONFIGURED',
          'GitHub App credentials are not configured on the server.',
        );
      }

      const { data: connection } = await db
        .from('github_connections')
        .select('*')
        .eq('user_id', userId)
        .eq('status', 'active')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!connection) {
        throw new HttpError(
          401,
          'UNAUTHORIZED',
          'Connect your GitHub App installation on the GitHub Connections page before scanning a repository.',
        );
      }

      const [owner, repo] = body.repositorySlug.split('/');
      const token = await getInstallationAccessToken(db, connection.installation_id as string);
      const commitSha = await resolveBranchHeadSha({
        token,
        owner,
        repo,
        branch: body.branch,
      });

      const project = await findOrCreateGitHubProject({
        db,
        userId,
        projectName: body.projectName,
        repositorySlug: body.repositorySlug,
        defaultBranch: body.branch,
        installationId: connection.installation_id as string,
        explicitProjectId: body.projectId,
      });

      const targetLabel = `${body.repositorySlug}@${body.branch}`;
      const { data: assessment, error: assessErr } = await db
        .from('assessments')
        .insert({
          project_id: project.id,
          user_id: userId,
          source_type: 'github',
          target_label: targetLabel,
          repository_slug: body.repositorySlug,
          branch: body.branch,
          commit_sha: commitSha,
          wcag_level: body.wcagLevel,
          status: 'queued',
        })
        .select()
        .single();

      if (assessErr || !assessment) {
        throw new HttpError(
          500,
          'SERVER_ERROR',
          assessErr?.message ?? 'Failed to queue GitHub repository assessment.',
        );
      }

      await db.from('activity_events').insert({
        user_id: userId,
        project_id: project.id,
        event_type: 'assessment',
        summary: `Queued WCAG ${body.wcagLevel} GitHub assessment for ${targetLabel} (${project.reused ? 'existing project' : 'new project'})`,
        metadata: {
          assessmentId: assessment.id,
          includeScreenReaderSnapshot: body.includeScreenReaderSnapshot,
          includeKeyboardAudit: body.includeKeyboardAudit,
        },
      });

      void executeGitHubAssessmentJob({
        assessmentId: assessment.id as string,
        projectId: project.id,
        userId,
        installationId: connection.installation_id as string,
        repositorySlug: body.repositorySlug,
        branch: body.branch,
        wcagLevel: body.wcagLevel,
        includeKeyboardAudit: body.includeKeyboardAudit,
        includeScreenReaderSnapshot: body.includeScreenReaderSnapshot,
      });

      res.status(201).json({
        id: assessment.id,
        projectId: project.id,
        projectName: project.name,
        projectReused: project.reused,
        sourceType: assessment.source_type,
        targetLabel: assessment.target_label,
        repositorySlug: assessment.repository_slug ?? undefined,
        branch: assessment.branch ?? undefined,
        commitSha: assessment.commit_sha ?? undefined,
        wcagLevel: assessment.wcag_level,
        status: assessment.status,
        createdAt: assessment.created_at,
      });
      return;
    }

    const ssrf = await validatePublicAssessmentUrl(body.targetUrl);
    if (!ssrf.allowed || !ssrf.normalizedUrl) {
      throw new HttpError(422, 'VALIDATION_ERROR', ssrf.reason ?? 'Target URL failed SSRF validation.');
    }

    const project = await findOrCreateUrlProject({
      db,
      userId,
      projectName: body.projectName,
      targetUrl: ssrf.normalizedUrl,
      explicitProjectId: body.projectId,
    });

    const { data: assessment, error: assessErr } = await db
      .from('assessments')
      .insert({
        project_id: project.id,
        user_id: userId,
        source_type: 'url',
        target_label: ssrf.normalizedUrl,
        wcag_level: body.wcagLevel,
        status: 'queued',
      })
      .select()
      .single();

    if (assessErr || !assessment) {
      throw new HttpError(500, 'SERVER_ERROR', assessErr?.message ?? 'Failed to queue assessment.');
    }

    await db.from('activity_events').insert({
      user_id: userId,
      project_id: project.id,
      event_type: 'assessment',
      summary: `Queued WCAG ${body.wcagLevel} URL assessment for ${ssrf.normalizedUrl} (${project.reused ? 'existing project' : 'new project'})`,
      metadata: {
        assessmentId: assessment.id,
        includeScreenReaderSnapshot: body.includeScreenReaderSnapshot,
        includeKeyboardAudit: body.includeKeyboardAudit,
      },
    });

    void executeAssessmentJob({
      assessmentId: assessment.id as string,
      projectId: project.id,
      userId,
      targetUrl: ssrf.normalizedUrl,
      wcagLevel: body.wcagLevel,
      includeKeyboardAudit: body.includeKeyboardAudit,
      includeScreenReaderSnapshot: body.includeScreenReaderSnapshot,
      viewportPreset: body.viewportPreset,
      crawlConfig: body.crawlConfig,
      authConfig: body.authConfig,
    });

    res.status(201).json({
      id: assessment.id,
      projectId: project.id,
      projectName: project.name,
      projectReused: project.reused,
      sourceType: assessment.source_type,
      targetLabel: assessment.target_label,
      wcagLevel: assessment.wcag_level,
      status: assessment.status,
      createdAt: assessment.created_at,
    });
  } catch (err) {
    next(err);
  }
});

assessmentsRouter.post(
  '/upload',
  handleArchiveUpload,
  async (req: AuthenticatedRequest, res, next) => {
    const trackedReq = req as UploadTrackedRequest;
    const uploadedPath = req.file?.path ?? trackedReq._stagedUploadPath;
    let handedOffToJob = false;
    if (uploadedPath) {
      registerTempPath(uploadedPath);
    }

    try {
      if (isShuttingDown()) {
        throw new HttpError(
          503,
          'SERVER_SHUTTING_DOWN',
          'Server is shutting down and cannot accept new archive uploads. Please retry shortly.',
        );
      }

      const file = req.file;
      if (!file || !file.path) {
        throw new HttpError(422, 'VALIDATION_ERROR', 'No source-code archive uploaded.');
      }

      const lower = file.originalname.toLowerCase();
      if (!ALLOWED_ARCHIVE_EXT.some((ext) => lower.endsWith(ext))) {
        throw new HttpError(
          422,
          'VALIDATION_ERROR',
          `Unsupported archive format. Allowed: ${ALLOWED_ARCHIVE_EXT.join(', ')}.`,
        );
      }

      const meta = z
        .object({
          projectId: z.string().uuid().optional(),
          projectName: z.string().trim().min(1).max(120),
          wcagLevel: z.enum(['2.1-AA', '2.2-AA', '2.2-AAA']).default('2.2-AA'),
          includeKeyboardAudit: z
            .union([z.boolean(), z.enum(['true', 'false'])])
            .optional()
            .transform((val) => (val === undefined ? true : val === true || val === 'true')),
          includeScreenReaderSnapshot: z
            .union([z.boolean(), z.enum(['true', 'false'])])
            .optional()
            .transform((val) => (val === undefined ? true : val === true || val === 'true')),
        })
        .parse(req.body);

      const db = getSupabaseServiceClient()!;
      const userId = req.userId!;
      const storagePath = `${userId}/${Date.now()}-${file.originalname.replace(/[^A-Za-z0-9._-]/g, '_')}`;

      // Stream from disk-backed temp file via fs.openAsBlob rather than holding 50 MB in RAM
      const uploadBody =
        typeof fsSync.openAsBlob === 'function'
          ? await fsSync.openAsBlob(file.path, { type: file.mimetype || 'application/zip' })
          : await fs.readFile(file.path);

      const { error: uploadErr } = await db.storage
        .from('project-archives')
        .upload(storagePath, uploadBody, {
          contentType: file.mimetype || 'application/zip',
          upsert: false,
        });

      if (uploadErr) {
        throw new HttpError(500, 'SERVER_ERROR', `Archive upload failed: ${uploadErr.message}`);
      }

      const project = await findOrCreateArchiveProject({
        db,
        userId,
        projectName: meta.projectName,
        explicitProjectId: meta.projectId,
      });

      const { data: assessment, error: assessErr } = await db
        .from('assessments')
        .insert({
          project_id: project.id,
          user_id: userId,
          source_type: 'archive',
          target_label: file.originalname,
          wcag_level: meta.wcagLevel,
          status: 'queued',
          archive_storage_path: storagePath,
        })
        .select()
        .single();

      if (assessErr || !assessment) {
        throw new HttpError(500, 'SERVER_ERROR', assessErr?.message ?? 'Failed to queue archive assessment.');
      }

      await db.from('activity_events').insert({
        user_id: userId,
        project_id: project.id,
        event_type: 'assessment',
        summary: `Queued WCAG ${meta.wcagLevel} archive assessment for ${file.originalname} (${project.reused ? 'existing project' : 'new project'})`,
        metadata: {
          assessmentId: assessment.id,
          includeScreenReaderSnapshot: meta.includeScreenReaderSnapshot,
          includeKeyboardAudit: meta.includeKeyboardAudit,
        },
      });

      if (lower.endsWith('.zip')) {
        handedOffToJob = true;
        trackedReq._handedOffToArchiveJob = true;
        void executeArchiveAssessmentJob({
          assessmentId: assessment.id as string,
          projectId: project.id,
          userId,
          zipFilePath: file.path,
          archiveLabel: file.originalname,
          wcagLevel: meta.wcagLevel,
          includeKeyboardAudit: meta.includeKeyboardAudit,
          includeScreenReaderSnapshot: meta.includeScreenReaderSnapshot,
        });
      }

      res.status(201).json({
        id: assessment.id,
        projectId: project.id,
        projectName: project.name,
        projectReused: project.reused,
        sourceType: assessment.source_type,
        targetLabel: assessment.target_label,
        wcagLevel: assessment.wcag_level,
        status: assessment.status,
        createdAt: assessment.created_at,
      });
    } catch (err) {
      next(err);
    } finally {
      if (uploadedPath && !handedOffToJob) {
        await removePathSafely(uploadedPath, '[assessments-upload]');
      }
    }
  },
);

assessmentsRouter.delete('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const assessmentId = z.string().uuid().parse(req.params.id);
    const db = getSupabaseServiceClient()!;
    const result = await deleteAssessmentPermanently({
      db,
      userId: req.userId!,
      assessmentId,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

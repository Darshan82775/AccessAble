import { Router } from 'express';
import { z } from 'zod';
import { isShuttingDown } from '../lib/heavyJobController.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { HttpError } from '../middleware/errorHandler.ts';
import { executePersistedVerificationRun } from '../workers/verificationRunner.ts';

export const verificationRouter = Router();
verificationRouter.use(requireAuth);

const triggerSchema = z.object({
  assessmentId: z.string().uuid(),
  repairProposalId: z.string().uuid(),
});

verificationRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    let query = db
      .from('verification_runs')
      .select('*')
      .eq('user_id', req.userId!)
      .order('started_at', { ascending: false });

    if (typeof req.query.assessmentId === 'string' && req.query.assessmentId) {
      query = query.eq('assessment_id', req.query.assessmentId);
    }

    const { data, error } = await query;
    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    res.json(
      (data ?? []).map((row) => ({
        id: row.id,
        assessmentId: row.assessment_id,
        repairProposalId: row.proposal_id ?? undefined,
        buildStatus: row.build_status,
        outcome: row.outcome,
        overallStatus:
          row.outcome === 'fixed_and_verified'
            ? 'passed'
            : row.outcome === 'verification_failed' || row.outcome === 'regression_detected'
              ? 'failed'
              : 'not_run',
        startedAt: row.started_at,
        completedAt: row.completed_at ?? undefined,
        checks: row.checks ?? [],
      })),
    );
  } catch (err) {
    next(err);
  }
});

verificationRouter.post('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    if (isShuttingDown()) {
      throw new HttpError(
        503,
        'SERVER_SHUTTING_DOWN',
        'Server is shutting down and cannot run verification checks.',
      );
    }
    const body = triggerSchema.parse(req.body);
    const { id, report } = await executePersistedVerificationRun({
      userId: req.userId!,
      assessmentId: body.assessmentId,
      repairProposalId: body.repairProposalId,
    });

    res.status(201).json({
      id,
      assessmentId: body.assessmentId,
      repairProposalId: body.repairProposalId,
      buildStatus: report.buildStatus,
      outcome: report.outcome,
      overallStatus: report.overallStatus,
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      checks: report.checks,
    });
  } catch (err) {
    next(err);
  }
});

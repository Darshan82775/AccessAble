import { Router } from 'express';
import { z } from 'zod';
import { deleteProjectPermanently } from '../lib/deletionService.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { HttpError } from '../middleware/errorHandler.ts';

export const projectsRouter = Router();
projectsRouter.use(requireAuth);

const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  sourceType: z.enum(['url', 'archive', 'github']),
  targetUrl: z.string().url().optional(),
  repositorySlug: z.string().trim().optional(),
  defaultBranch: z.string().trim().optional(),
});

const renameProjectSchema = z.object({
  name: z.string().trim().min(1, 'Project name cannot be empty.').max(120),
});

const uuidSchema = z.string().uuid();

projectsRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const { data, error } = await db
      .from('projects')
      .select(
        'id, name, source_type, target_url, repository_slug, default_branch, framework, created_at, updated_at, assessments(id, status, created_at, completed_at, issues(id))',
      )
      .eq('user_id', req.userId!)
      .order('updated_at', { ascending: false });

    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    res.json(
      (data ?? []).map((row) => {
        const assessments = Array.isArray(row.assessments)
          ? (
              [...row.assessments] as Array<{
                id: string;
                status: string;
                created_at: string;
                completed_at: string | null;
                issues?: Array<{ id: string }>;
              }>
            ).sort(
              (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
            )
          : [];
        const latest = assessments[0];
        return {
          id: row.id,
          name: row.name,
          sourceType: row.source_type,
          targetUrl: row.target_url ?? undefined,
          repositorySlug: row.repository_slug ?? undefined,
          defaultBranch: row.default_branch ?? undefined,
          framework: row.framework ?? undefined,
          assessmentCount: assessments.length,
          latestAssessmentId: latest?.id,
          latestAssessmentStatus: latest?.status,
          latestIssueCount: latest && Array.isArray(latest.issues) ? latest.issues.length : undefined,
          lastAssessedAt: latest?.created_at,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      }),
    );
  } catch (err) {
    next(err);
  }
});

projectsRouter.get('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const { data, error } = await db
      .from('projects')
      .select('*, assessments(*, issues(id), ai_insights(id))')
      .eq('id', req.params.id)
      .eq('user_id', req.userId!)
      .single();

    if (error || !data) {
      throw new HttpError(404, 'NOT_FOUND', 'Project not found.');
    }

    const assessments = Array.isArray(data.assessments)
      ? (
          [...data.assessments] as Array<{
            id: string;
            source_type: string;
            target_label: string;
            repository_slug: string | null;
            branch: string | null;
            commit_sha: string | null;
            wcag_level: string;
            status: string;
            framework_detected: string | null;
            axe_version: string | null;
            error_message: string | null;
            created_at: string;
            completed_at: string | null;
            issues?: Array<{ id: string }>;
            ai_insights?: Array<{ id: string }>;
          }>
        )
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
          .map((a) => ({
            id: a.id,
            projectId: data.id as string,
            projectName: data.name as string,
            sourceType: a.source_type,
            targetLabel: a.target_label,
            repositorySlug: a.repository_slug ?? undefined,
            branch: a.branch ?? undefined,
            commitSha: a.commit_sha ?? undefined,
            wcagLevel: a.wcag_level,
            status: a.status,
            frameworkDetected: a.framework_detected ?? undefined,
            axeVersion: a.axe_version ?? undefined,
            errorMessage: a.error_message ?? undefined,
            issueCount: Array.isArray(a.issues) ? a.issues.length : 0,
            insightCount: Array.isArray(a.ai_insights) ? a.ai_insights.length : 0,
            createdAt: a.created_at,
            completedAt: a.completed_at ?? undefined,
          }))
      : [];

    const latest = assessments[0];

    res.json({
      id: data.id,
      name: data.name,
      sourceType: data.source_type,
      targetUrl: data.target_url ?? undefined,
      repositorySlug: data.repository_slug ?? undefined,
      defaultBranch: data.default_branch ?? undefined,
      framework: data.framework ?? undefined,
      assessmentCount: assessments.length,
      latestAssessmentId: latest?.id,
      latestAssessmentStatus: latest?.status,
      latestIssueCount: latest?.issueCount,
      lastAssessedAt: latest?.createdAt,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
      assessments,
    });
  } catch (err) {
    next(err);
  }
});

projectsRouter.post('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = createProjectSchema.parse(req.body);
    const db = getSupabaseServiceClient()!;
    const { data, error } = await db
      .from('projects')
      .insert({
        user_id: req.userId!,
        name: body.name,
        source_type: body.sourceType,
        target_url: body.targetUrl ?? null,
        repository_slug: body.repositorySlug ?? null,
        default_branch: body.defaultBranch ?? null,
      })
      .select()
      .single();

    if (error || !data) {
      throw new HttpError(500, 'SERVER_ERROR', error?.message ?? 'Failed to create project.');
    }

    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
});

projectsRouter.patch('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const projectId = uuidSchema.parse(req.params.id);
    const body = renameProjectSchema.parse(req.body);
    const db = getSupabaseServiceClient()!;

    const { data, error } = await db
      .from('projects')
      .update({
        name: body.name,
        updated_at: new Date().toISOString(),
      })
      .eq('id', projectId)
      .eq('user_id', req.userId!)
      .select('id, name, updated_at')
      .maybeSingle();

    if (error) {
      throw new HttpError(500, 'SERVER_ERROR', error.message);
    }
    if (!data) {
      throw new HttpError(404, 'NOT_FOUND', 'Project not found.');
    }

    res.json({
      id: data.id,
      name: data.name,
      updatedAt: data.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

projectsRouter.delete('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const projectId = uuidSchema.parse(req.params.id);
    const db = getSupabaseServiceClient()!;
    const result = await deleteProjectPermanently({
      db,
      userId: req.userId!,
      projectId,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

import { Router } from 'express';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';

export const overviewRouter = Router();
overviewRouter.use(requireAuth);

overviewRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;

    const [
      projectsRes,
      assessmentsCountRes,
      assessmentsRes,
      pendingRepairsRes,
      verifiedRepairsRes,
      activityRes,
      completedHistoryRes,
      allIssuesRes,
    ] = await Promise.all([
      db.from('projects').select('id', { count: 'exact', head: true }).eq('user_id', userId),
      db.from('assessments').select('id', { count: 'exact', head: true }).eq('user_id', userId),
      db
        .from('assessments')
        .select('id, project_id, source_type, target_label, wcag_level, status, created_at, completed_at, projects(name)')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(5),
      db
        .from('repair_proposals')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('lifecycle_status', 'PENDING'),
      db
        .from('repair_proposals')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('lifecycle_status', 'VERIFICATION_PASSED'),
      db
        .from('activity_events')
        .select('id, event_type, summary, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(10),
      db
        .from('assessments')
        .select('id, project_id, target_label, created_at, completed_at, projects(name)')
        .eq('user_id', userId)
        .eq('status', 'completed')
        .order('created_at', { ascending: true })
        .limit(20),
      db
        .from('issues')
        .select('assessment_id, severity')
        .eq('user_id', userId),
    ]);

    const issueCountsByAssessment = new Map<
      string,
      { total: number; critical: number; serious: number; moderate: number; minor: number }
    >();
    for (const row of allIssuesRes.data ?? []) {
      const aid = String(row.assessment_id);
      const bucket = issueCountsByAssessment.get(aid) ?? {
        total: 0,
        critical: 0,
        serious: 0,
        moderate: 0,
        minor: 0,
      };
      bucket.total += 1;
      const sev = String(row.severity);
      if (sev === 'critical') bucket.critical += 1;
      else if (sev === 'serious') bucket.serious += 1;
      else if (sev === 'moderate') bucket.moderate += 1;
      else bucket.minor += 1;
      issueCountsByAssessment.set(aid, bucket);
    }

    const trends = (completedHistoryRes.data ?? []).map((row) => {
      const counts = issueCountsByAssessment.get(String(row.id)) ?? {
        total: 0,
        critical: 0,
        serious: 0,
        moderate: 0,
        minor: 0,
      };
      return {
        assessmentId: row.id as string,
        projectId: row.project_id as string,
        projectName: (row.projects as { name?: string } | null)?.name ?? 'Project',
        targetLabel: row.target_label as string,
        date: (row.completed_at as string | null) ?? (row.created_at as string),
        issueCount: counts.total,
        criticalCount: counts.critical,
        seriousCount: counts.serious,
      };
    });

    const recentAssessments = (assessmentsRes.data ?? []).map((row) => ({
      id: row.id as string,
      projectId: row.project_id as string,
      projectName:
        ((row.projects as { name?: string } | null)?.name ?? 'Project'),
      sourceType: row.source_type as string,
      targetLabel: row.target_label as string,
      wcagLevel: row.wcag_level as string,
      status: row.status as string,
      createdAt: row.created_at as string,
      completedAt: (row.completed_at as string | null) ?? undefined,
    }));

    const recentActivity = (activityRes.data ?? []).map((row) => ({
      id: row.id as string,
      type: row.event_type as string,
      summary: row.summary as string,
      actor: req.userEmail ?? 'User',
      timestamp: row.created_at as string,
    }));

    res.json({
      projectsCount: projectsRes.count ?? 0,
      assessmentsCount: assessmentsCountRes.count ?? recentAssessments.length,
      pendingRepairApprovals: pendingRepairsRes.count ?? 0,
      verifiedRepairsCount: verifiedRepairsRes.count ?? 0,
      recentAssessments,
      recentActivity,
      trends,
    });
  } catch (err) {
    next(err);
  }
});

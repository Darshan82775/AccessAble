import { Router } from 'express';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { HttpError } from '../middleware/errorHandler.ts';
import { generateEvidenceGroundedInsight } from '../services/geminiInsightsService.ts';

export const issuesRouter = Router();

issuesRouter.get('/issues', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    let query = db
      .from('issues')
      .select('*')
      .eq('user_id', req.userId!);

    if (typeof req.query.assessmentId === 'string' && req.query.assessmentId) {
      query = query.eq('assessment_id', req.query.assessmentId);
    }
    if (typeof req.query.severity === 'string' && req.query.severity) {
      query = query.eq('severity', req.query.severity);
    }
    if (typeof req.query.wcagCriterion === 'string' && req.query.wcagCriterion) {
      query = query.eq('wcag_criterion', req.query.wcagCriterion);
    }
    if (typeof req.query.category === 'string' && req.query.category) {
      query = query.eq('category', req.query.category);
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim();
      query = query.or(`title.ilike.%${term}%,selector.ilike.%${term}%`);
    }

    const sortBy = req.query.sortBy;
    if (sortBy === 'criterion') {
      query = query.order('wcag_criterion', { ascending: true });
    } else if (sortBy === 'detectedAt') {
      query = query.order('detected_at', { ascending: false });
    } else {
      query = query.order('priority_score', { ascending: false });
    }

    const { data, error } = await query;
    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    res.json(
      (data ?? []).map((row) => ({
        id: row.id,
        assessmentId: row.assessment_id,
        projectId: row.project_id,
        title: row.title,
        severity: row.severity,
        priorityScore: Number(row.priority_score ?? 0),
        priorityRationale: row.priority_rationale ?? [],
        blocksCriticalTask: Boolean(row.blocks_critical_task),
        frequencyCount: Number(row.frequency_count ?? 1),
        findingConfidence: Number(row.finding_confidence ?? 1),
        category: row.category,
        wcagCriterion: row.wcag_criterion,
        wcagLevel: row.wcag_level,
        origin: row.origin,
        resolutionStatus: row.resolution_status,
        selector: row.selector,
        domSnippet: row.dom_snippet,
        pageUrl: row.page_url ?? undefined,
        filePath: row.file_path ?? undefined,
        lineNumber: row.line_number ?? undefined,
        humanImpactSummary: row.human_impact_summary,
        affectedUserGroups: row.affected_user_groups ?? [],
        detectedAt: row.detected_at,
      })),
    );
  } catch (err) {
    next(err);
  }
});

issuesRouter.get('/insights', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    let query = db
      .from('ai_insights')
      .select('*, issues(rule_id, title, severity, wcag_criterion, selector, project_id)')
      .eq('user_id', req.userId!)
      .order('generated_at', { ascending: false });

    if (typeof req.query.assessmentId === 'string' && req.query.assessmentId) {
      query = query.eq('assessment_id', req.query.assessmentId);
    }

    const { data, error } = await query;
    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    res.json(
      (data ?? []).map((row) => {
        const linkedIssue = row.issues as {
          rule_id?: string;
          title?: string;
          severity?: string;
          wcag_criterion?: string;
          selector?: string;
          project_id?: string;
        } | null;
        return {
          id: row.id,
          issueId: row.issue_id,
          assessmentId: row.assessment_id,
          projectId: linkedIssue?.project_id,
          ruleId: linkedIssue?.rule_id,
          issueTitle: linkedIssue?.title,
          issueSeverity: linkedIssue?.severity,
          wcagCriterion: linkedIssue?.wcag_criterion,
          selector: linkedIssue?.selector,
          modelName: row.model_name,
          confidenceScore: Number(row.confidence_score),
          isDeterministicFinding: false,
          barrierExplanation: row.barrier_explanation,
          affectedUserNeeds: row.affected_user_needs ?? [],
          recommendedApproach: row.recommended_approach,
          caveats: row.caveats ?? [],
          generatedAt: row.generated_at,
        };
      }),
    );
  } catch (err) {
    next(err);
  }
});

issuesRouter.post('/issues/:issueId/explain', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const { data: issue, error } = await db
      .from('issues')
      .select('*')
      .eq('id', req.params.issueId)
      .eq('user_id', userId)
      .single();

    if (error || !issue) {
      throw new HttpError(404, 'NOT_FOUND', 'Issue not found.');
    }

    const aiRes = await generateEvidenceGroundedInsight({
      ruleId: issue.rule_id as string,
      title: issue.title as string,
      severity: issue.severity as string,
      wcagCriterion: issue.wcag_criterion as string,
      selector: issue.selector as string,
      domSnippet: issue.dom_snippet as string,
      pageUrl: (issue.page_url as string | null) ?? undefined,
    });

    if (!aiRes.ok || !aiRes.insight || !aiRes.modelName) {
      throw new HttpError(
        503,
        'BACKEND_NOT_CONFIGURED',
        aiRes.error ?? 'Gemini insight generation unavailable.',
      );
    }

    const { data: saved, error: saveErr } = await db
      .from('ai_insights')
      .insert({
        issue_id: issue.id,
        assessment_id: issue.assessment_id,
        user_id: userId,
        model_name: aiRes.modelName,
        confidence_score: aiRes.insight.confidenceScore,
        barrier_explanation: aiRes.insight.barrierExplanation,
        affected_user_needs: aiRes.insight.affectedUserNeeds,
        recommended_approach: aiRes.insight.recommendedApproach,
        caveats: aiRes.insight.caveats,
        supporting_evidence_refs: [issue.selector],
      })
      .select()
      .single();

    if (saveErr || !saved) {
      throw new HttpError(500, 'SERVER_ERROR', saveErr?.message ?? 'Failed to save AI insight.');
    }

    res.status(201).json(saved);
  } catch (err) {
    next(err);
  }
});

issuesRouter.get('/assessments/:id/screen-reader-snapshot', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const { data: assessment, error: assessErr } = await db
      .from('assessments')
      .select('id, project_id, status, target_label, error_message')
      .eq('id', req.params.id)
      .eq('user_id', req.userId!)
      .maybeSingle();

    if (assessErr) throw new HttpError(500, 'SERVER_ERROR', assessErr.message);
    if (!assessment) {
      throw new HttpError(404, 'NOT_FOUND', 'Assessment not found.');
    }

    const { data, error } = await db
      .from('screen_reader_results')
      .select('*')
      .eq('assessment_id', req.params.id)
      .eq('user_id', req.userId!)
      .order('captured_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    if (data) {
      const tree = Array.isArray(data.tree_snapshot) ? data.tree_snapshot : [];
      const landmarks = Array.isArray(data.landmarks) ? data.landmarks : [];
      const headings = Array.isArray(data.headings) ? data.headings : [];
      const focusOrder = Array.isArray(data.focus_order) ? data.focus_order : [];
      const liveRegions = Array.isArray(data.live_regions) ? data.live_regions : [];
      const legacyEmptyTree =
        tree.length === 0 &&
        (landmarks.length > 0 || headings.length > 0 || focusOrder.length > 0 || liveRegions.length > 0);

      res.json({
        assessmentId: data.assessment_id,
        status: 'ready',
        assessmentStatus: assessment.status,
        includeScreenReaderSnapshot: true,
        legacyEmptyTree,
        capturedAt: data.captured_at,
        pageUrl: data.page_url,
        tree,
        landmarks,
        headings,
        focusOrder,
        liveRegions,
        errorMessage: null,
      });
      return;
    }

    // Check queued activity metadata to distinguish disabled capture from genuine failures
    let includeScreenReaderSnapshot = true;
    const { data: events } = await db
      .from('activity_events')
      .select('metadata')
      .eq('user_id', req.userId!)
      .eq('project_id', assessment.project_id)
      .eq('event_type', 'assessment')
      .order('created_at', { ascending: false })
      .limit(25);

    const configEvent = (events ?? []).find((ev) => {
      const meta = ev.metadata as {
        assessmentId?: string;
        includeScreenReaderSnapshot?: unknown;
      } | null;
      return (
        meta?.assessmentId === assessment.id &&
        typeof meta?.includeScreenReaderSnapshot === 'boolean'
      );
    });
    const metaInclude = (configEvent?.metadata as { includeScreenReaderSnapshot?: boolean } | null)
      ?.includeScreenReaderSnapshot;
    if (typeof metaInclude === 'boolean') {
      includeScreenReaderSnapshot = metaInclude;
    }

    if (!includeScreenReaderSnapshot) {
      res.json({
        assessmentId: assessment.id,
        status: 'disabled',
        assessmentStatus: assessment.status,
        includeScreenReaderSnapshot: false,
        capturedAt: null,
        pageUrl: assessment.target_label,
        tree: [],
        landmarks: [],
        headings: [],
        focusOrder: [],
        liveRegions: [],
        errorMessage: null,
      });
      return;
    }

    if (assessment.status === 'queued' || assessment.status === 'running') {
      res.json({
        assessmentId: assessment.id,
        status: 'pending',
        assessmentStatus: assessment.status,
        includeScreenReaderSnapshot: true,
        capturedAt: null,
        pageUrl: assessment.target_label,
        tree: [],
        landmarks: [],
        headings: [],
        focusOrder: [],
        liveRegions: [],
        errorMessage: null,
      });
      return;
    }

    res.json({
      assessmentId: assessment.id,
      status: 'failed',
      assessmentStatus: assessment.status,
      includeScreenReaderSnapshot: true,
      capturedAt: null,
      pageUrl: assessment.target_label,
      tree: [],
      landmarks: [],
      headings: [],
      focusOrder: [],
      liveRegions: [],
      errorMessage:
        (assessment.error_message as string | null) ??
        'Screen reader snapshot was enabled, but no accessibility tree snapshot was saved for this assessment.',
    });
  } catch (err) {
    next(err);
  }
});

issuesRouter.get('/interaction-contracts', requireAuth, async (_req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const { data, error } = await db
      .from('interaction_contracts')
      .select('*')
      .order('is_builtin', { ascending: false });

    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    res.json(
      (data ?? []).map((row) => ({
        id: row.id,
        componentType: row.component_type,
        name: row.name,
        initialState: row.initial_state,
        userAction: row.user_action,
        expectedTransition: row.expected_transition,
        expectedFocus: row.expected_focus,
        expectedFeedback: row.expected_feedback,
      })),
    );
  } catch (err) {
    next(err);
  }
});

issuesRouter.get('/assessments/:id/interaction-runs', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const { data, error } = await db
      .from('interaction_test_runs')
      .select('*, interaction_contracts(*)')
      .eq('assessment_id', req.params.id)
      .eq('user_id', req.userId!)
      .order('executed_at', { ascending: false });

    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);
    res.json(
      (data ?? []).map((row) => {
        const c = row.interaction_contracts as Record<string, unknown> | null;
        return {
          id: row.id,
          assessmentId: row.assessment_id,
          contractId: row.contract_id,
          issueId: row.issue_id ?? undefined,
          status: row.status,
          observedBehavior: row.observed_behavior,
          evidence: row.evidence ?? { steps: [] },
          executedAt: row.executed_at,
          contract: c
            ? {
                id: c.id as string,
                componentType: c.component_type as string,
                name: c.name as string,
                initialState: c.initial_state as string,
                userAction: c.user_action as string,
                expectedTransition: c.expected_transition as string,
                expectedFocus: c.expected_focus as string,
                expectedFeedback: c.expected_feedback as string,
              }
            : undefined,
        };
      }),
    );
  } catch (err) {
    next(err);
  }
});

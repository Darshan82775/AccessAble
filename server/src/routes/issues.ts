import fs from 'node:fs/promises';
import { Router } from 'express';
import { z } from 'zod';
import {
  createIsolatedTempDir,
  extractZipSafely,
  findProjectRoot,
  inspectExtractedProject,
  startEphemeralStaticServer,
} from '../lib/archiveSandbox.ts';
import {
  mapWcagToIndianStandards,
  suggestAccessibleContrastFix,
} from '../lib/indianStandardsMapping.ts';
import { registerTempPath, removePathSafely, withHeavyJobLock } from '../lib/heavyJobController.ts';
import { buildInsightSignatureKey } from '../lib/issueNormalization.ts';
import {
  buildScreenshotStoragePath,
  SCREENSHOT_BUCKET,
} from '../lib/screenshotStorage.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { isPrivateOrReservedIp, validatePublicAssessmentUrl } from '../lib/ssrf.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { HttpError } from '../middleware/errorHandler.ts';
import {
  generateAltTextSuggestionWithGemini,
  generateEvidenceGroundedInsight,
} from '../services/geminiInsightsService.ts';
import {
  closeBrowserSafely,
  installPublicSsrfRouteGuard,
  launchAuditBrowser,
} from '../workers/accessibilityScanner.ts';
import {
  discoverInteractiveElements,
  executeUserDirectedInteractionTest,
  executeUserJourneyTest,
} from '../workers/interactionContractRunner.ts';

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
        ruleId: row.rule_id,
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
        evidence: row.evidence ?? {},
        standardsMapping: mapWcagToIndianStandards(String(row.wcag_criterion ?? '')),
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

    // Deduplicate recurring insights sharing the same normalized barrier signature within an assessment
    const mergedMap = new Map<
      string,
      {
        id: string;
        issueId: string;
        assessmentId: string;
        projectId?: string;
        ruleId?: string;
        issueTitle?: string;
        issueSeverity?: string;
        wcagCriterion?: string;
        selector?: string;
        modelName: string;
        confidenceScore: number;
        isDeterministicFinding: false;
        barrierExplanation: string;
        affectedUserNeeds: string[];
        recommendedApproach: string;
        caveats: string[];
        generatedAt: string;
        mergedOccurrenceCount: number;
        affectedSelectors: string[];
        supportingEvidenceRefs: Array<Record<string, unknown>>;
      }
    >();

    for (const row of data ?? []) {
      const linkedIssue = row.issues as {
        rule_id?: string;
        title?: string;
        severity?: string;
        wcag_criterion?: string;
        selector?: string;
        project_id?: string;
      } | null;

      const refs = Array.isArray(row.supporting_evidence_refs)
        ? (row.supporting_evidence_refs as Array<Record<string, unknown>>)
        : [];
      const selectorsFromRefs = refs
        .map((r) => (typeof r.selector === 'string' ? r.selector : null))
        .filter((s): s is string => Boolean(s));
      const dedupSummaryRef = refs.find((r) => r.type === 'deduplication_summary');
      const baseOccurrenceCount =
        typeof dedupSummaryRef?.mergedOccurrenceCount === 'number'
          ? Math.max(1, dedupSummaryRef.mergedOccurrenceCount)
          : 1;

      const sig = `${row.assessment_id}::${buildInsightSignatureKey({
        ruleId: linkedIssue?.rule_id,
        wcagCriterion: linkedIssue?.wcag_criterion,
        issueTitle: linkedIssue?.title,
        barrierExplanation: row.barrier_explanation,
        selector: linkedIssue?.selector,
      })}`;

      const itemSelectors = Array.from(
        new Set(
          [linkedIssue?.selector, ...selectorsFromRefs].filter((s): s is string => Boolean(s)),
        ),
      );

      const existing = mergedMap.get(sig);
      if (!existing) {
        mergedMap.set(sig, {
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
          mergedOccurrenceCount: baseOccurrenceCount,
          affectedSelectors: itemSelectors,
          supportingEvidenceRefs: refs,
        });
      } else {
        const combinedSelectors = Array.from(
          new Set([...existing.affectedSelectors, ...itemSelectors]),
        ).slice(0, 30);
        existing.affectedSelectors = combinedSelectors;
        existing.mergedOccurrenceCount = Math.max(
          existing.mergedOccurrenceCount + baseOccurrenceCount,
          combinedSelectors.length,
        );
        for (const r of refs) {
          if (existing.supportingEvidenceRefs.length < 30) {
            existing.supportingEvidenceRefs.push(r);
          }
        }
      }
    }

    res.json(Array.from(mergedMap.values()));
  } catch (err) {
    next(err);
  }
});

issuesRouter.post('/issues/:issueId/explain', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { language } = z
      .object({
        language: z.enum(['en', 'kn', 'hi']).default('en'),
      })
      .parse(req.body ?? {});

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
      language,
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
        supporting_evidence_refs: [
          issue.selector,
          { type: 'explanation_language', language },
        ],
      })
      .select()
      .single();

    if (saveErr || !saved) {
      throw new HttpError(500, 'SERVER_ERROR', saveErr?.message ?? 'Failed to save AI insight.');
    }

    res.status(201).json({ ...saved, language });
  } catch (err) {
    next(err);
  }
});

// Section 3.4: AI-generated alt-text suggestion with human approval
issuesRouter.post('/issues/:issueId/alt-text', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = z.object({ guidance: z.string().trim().max(400).optional() }).parse(req.body ?? {});
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const { data: issue, error } = await db
      .from('issues')
      .select('*')
      .eq('id', req.params.issueId)
      .eq('user_id', userId)
      .single();

    if (error || !issue) throw new HttpError(404, 'NOT_FOUND', 'Issue not found.');

    const aiRes = await generateAltTextSuggestionWithGemini({
      selector: String(issue.selector),
      domSnippet: String(issue.dom_snippet),
      pageUrl: (issue.page_url as string | null) ?? undefined,
      guidance: body.guidance,
    });
    if (!aiRes.ok || !aiRes.suggestion) {
      throw new HttpError(503, 'AI_UNAVAILABLE', aiRes.error ?? 'Gemini alt-text generation unavailable.');
    }

    const prevEvidence =
      issue.evidence && typeof issue.evidence === 'object'
        ? (issue.evidence as Record<string, unknown>)
        : {};
    const proposal = { ...aiRes.suggestion, modelName: aiRes.modelName, approved: false };
    await db
      .from('issues')
      .update({ evidence: { ...prevEvidence, altTextProposal: proposal } })
      .eq('id', issue.id)
      .eq('user_id', userId);

    res.status(201).json(proposal);
  } catch (err) {
    next(err);
  }
});

issuesRouter.post('/issues/:issueId/alt-text/approve', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = z.object({ approvedAltText: z.string().max(300) }).parse(req.body);
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const { data: issue, error } = await db
      .from('issues')
      .select('*')
      .eq('id', req.params.issueId)
      .eq('user_id', userId)
      .single();
    if (error || !issue) throw new HttpError(404, 'NOT_FOUND', 'Issue not found.');

    const prevEvidence =
      issue.evidence && typeof issue.evidence === 'object'
        ? (issue.evidence as Record<string, unknown>)
        : {};
    const approvedRecord = {
      approvedAltText: body.approvedAltText,
      approvedAt: new Date().toISOString(),
      approvedBy: userId,
    };
    await db
      .from('issues')
      .update({
        evidence: {
          ...prevEvidence,
          approvedAltText: approvedRecord,
        },
      })
      .eq('id', issue.id)
      .eq('user_id', userId);

    res.json(approvedRecord);
  } catch (err) {
    next(err);
  }
});

// Section 3.5: Deterministic contrast correction suggestion with human approval
issuesRouter.post('/issues/:issueId/contrast-fix', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = z
      .object({
        foregroundColor: z.string().trim().max(40).optional(),
        backgroundColor: z.string().trim().max(40).optional(),
        minRatio: z.number().min(3).max(7).default(4.5),
      })
      .parse(req.body ?? {});

    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const { data: issue, error } = await db
      .from('issues')
      .select('*')
      .eq('id', req.params.issueId)
      .eq('user_id', userId)
      .single();
    if (error || !issue) throw new HttpError(404, 'NOT_FOUND', 'Issue not found.');

    const suggestion = suggestAccessibleContrastFix({
      foregroundColor: body.foregroundColor,
      backgroundColor: body.backgroundColor,
      minRatio: body.minRatio,
    });
    const prevEvidence =
      issue.evidence && typeof issue.evidence === 'object'
        ? (issue.evidence as Record<string, unknown>)
        : {};
    await db
      .from('issues')
      .update({ evidence: { ...prevEvidence, contrastSuggestion: suggestion } })
      .eq('id', issue.id)
      .eq('user_id', userId);

    res.json(suggestion);
  } catch (err) {
    next(err);
  }
});

issuesRouter.post('/issues/:issueId/contrast-fix/approve', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = z
      .object({
        foregroundHex: z.string().trim().min(4).max(20),
        backgroundHex: z.string().trim().min(4).max(20),
        ratio: z.number().min(1).max(21),
      })
      .parse(req.body);
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const { data: issue, error } = await db
      .from('issues')
      .select('*')
      .eq('id', req.params.issueId)
      .eq('user_id', userId)
      .single();
    if (error || !issue) throw new HttpError(404, 'NOT_FOUND', 'Issue not found.');

    const prevEvidence =
      issue.evidence && typeof issue.evidence === 'object'
        ? (issue.evidence as Record<string, unknown>)
        : {};
    const approvedContrastFix = {
      ...body,
      approvedAt: new Date().toISOString(),
      approvedBy: userId,
    };
    await db
      .from('issues')
      .update({ evidence: { ...prevEvidence, approvedContrastFix } })
      .eq('id', issue.id)
      .eq('user_id', userId);

    res.json(approvedContrastFix);
  } catch (err) {
    next(err);
  }
});

// Section 4C: Multi-Step User-Journey Accessibility Testing
issuesRouter.post(
  '/assessments/:id/user-journeys',
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const assessmentId = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          journeyName: z.string().trim().min(2).max(160),
          steps: z
            .array(
              z.object({
                stepDescription: z.string().trim().min(2).max(250),
                selector: z.string().trim().min(1).max(240),
                action: z.enum(['keyboard_activate', 'click', 'type', 'press_escape']),
                inputText: z.string().max(200).optional(),
                expectedBehavior: z.string().trim().min(2).max(300),
                expectedSelector: z.string().trim().max(240).optional(),
              }),
            )
            .min(1)
            .max(10),
        })
        .parse(req.body);

      const journeyRes = await withAssessmentPlaywrightPage(
        { assessmentId, userId: req.userId! },
        async (page) => executeUserJourneyTest(page, body),
      );

      const db = getSupabaseServiceClient()!;
      const { data: contractRow, error: contractErr } = await db
        .from('interaction_contracts')
        .insert({
          user_id: req.userId!,
          is_builtin: false,
          component_type: 'dynamic_form',
          name: `User Journey: ${body.journeyName}`,
          initial_state: `${body.steps.length}-step keyboard & functional journey`,
          user_action: body.steps.map((s) => s.stepDescription).join(' → '),
          expected_transition: body.steps[body.steps.length - 1].expectedBehavior,
          expected_focus: 'Keyboard focus progresses sequentially with visible focus rings',
          expected_feedback: journeyRes.disclaimer,
        })
        .select('*')
        .single();

      if (contractErr || !contractRow) {
        throw new HttpError(500, 'SERVER_ERROR', contractErr?.message ?? 'Failed to save journey contract.');
      }

      const { data: runRow, error: runErr } = await db
        .from('interaction_test_runs')
        .insert({
          assessment_id: assessmentId,
          contract_id: contractRow.id,
          user_id: req.userId!,
          status: journeyRes.overallStatus,
          observed_behavior: journeyRes.observedBehavior,
          evidence: {
            steps: journeyRes.evidenceSteps,
            journeySteps: journeyRes.stepResults,
            disclaimer: journeyRes.disclaimer,
          },
        })
        .select('*')
        .single();

      if (runErr || !runRow) {
        throw new HttpError(500, 'SERVER_ERROR', runErr?.message ?? 'Failed to save journey run.');
      }

      res.status(201).json({
        id: runRow.id,
        journeyName: body.journeyName,
        status: journeyRes.overallStatus,
        observedBehavior: journeyRes.observedBehavior,
        stepResults: journeyRes.stepResults,
        disclaimer: journeyRes.disclaimer,
        executedAt: runRow.executed_at,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Section 4D: Human Feedback from Users with Disabilities (consent-gated, PII-free)
issuesRouter.get(
  '/assessments/:id/human-feedback',
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const assessmentId = z.string().uuid().parse(req.params.id);
      const db = getSupabaseServiceClient()!;
      const { data: events, error } = await db
        .from('activity_events')
        .select('id, metadata, created_at')
        .eq('user_id', req.userId!)
        .eq('event_type', 'assessment')
        .order('created_at', { ascending: false })
        .limit(80);

      if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

      const items = (events ?? [])
        .map((row) => {
          const meta = row.metadata as {
            assessmentId?: string;
            humanFeedback?: Record<string, unknown>;
          } | null;
          if (meta?.assessmentId !== assessmentId || !meta?.humanFeedback) return null;
          return {
            id: row.id,
            createdAt: row.created_at,
            ...meta.humanFeedback,
          };
        })
        .filter(Boolean);

      res.json(items);
    } catch (err) {
      next(err);
    }
  },
);

issuesRouter.post(
  '/assessments/:id/human-feedback',
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const assessmentId = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          consentConfirmed: z.literal(true, {
            errorMap: () => ({
              message: 'Explicit participant consent is required before recording accessibility feedback.',
            }),
          }),
          assistiveTechGroup: z.enum([
            'Screen Reader (NVDA/JAWS/VoiceOver)',
            'Keyboard-Only / Switch Device',
            'Low Vision / Magnifier',
            'Deaf / Hard of Hearing',
            'Cognitive / Neurodivergent',
            'Motor Impairment / Voice Input',
          ]),
          taskOutcome: z.enum(['completed_easily', 'completed_with_difficulty', 'blocked']),
          barrierSeverity: z.enum(['critical', 'serious', 'moderate', 'minor']),
          pageOrStep: z.string().trim().min(1).max(200),
          feedbackNotes: z.string().trim().min(5).max(1200),
        })
        .parse(req.body);

      const db = getSupabaseServiceClient()!;
      const { data: assessment } = await db
        .from('assessments')
        .select('id, project_id')
        .eq('id', assessmentId)
        .eq('user_id', req.userId!)
        .single();
      if (!assessment) throw new HttpError(404, 'NOT_FOUND', 'Assessment not found.');

      const feedbackPayload = {
        assistiveTechGroup: body.assistiveTechGroup,
        taskOutcome: body.taskOutcome,
        barrierSeverity: body.barrierSeverity,
        pageOrStep: body.pageOrStep,
        feedbackNotes: body.feedbackNotes,
        consentConfirmed: true,
        piiStored: false,
      };

      const { data: ev, error } = await db
        .from('activity_events')
        .insert({
          user_id: req.userId!,
          project_id: assessment.project_id,
          event_type: 'assessment',
          summary: `Recorded human usability feedback (${body.assistiveTechGroup} · ${body.taskOutcome})`,
          metadata: {
            assessmentId,
            humanFeedback: feedbackPayload,
          },
        })
        .select('id, created_at')
        .single();

      if (error || !ev) {
        throw new HttpError(500, 'SERVER_ERROR', error?.message ?? 'Failed to save human feedback.');
      }

      res.status(201).json({
        id: ev.id,
        createdAt: ev.created_at,
        ...feedbackPayload,
      });
    } catch (err) {
      next(err);
    }
  },
);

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

async function withAssessmentPlaywrightPage<T>(
  params: { assessmentId: string; userId: string },
  fn: (page: Awaited<ReturnType<Awaited<ReturnType<typeof launchAuditBrowser>>['newPage']>>, targetUrl: string) => Promise<T>,
): Promise<T> {
  const db = getSupabaseServiceClient()!;
  const { data: assessment, error } = await db
    .from('assessments')
    .select('id, source_type, target_label, archive_storage_path')
    .eq('id', params.assessmentId)
    .eq('user_id', params.userId)
    .single();

  if (error || !assessment) {
    throw new HttpError(404, 'NOT_FOUND', 'Assessment not found.');
  }

  return withHeavyJobLock(
    {
      type: 'url_assessment',
      id: `interaction-${params.assessmentId}`,
      label: String(assessment.target_label ?? params.assessmentId),
    },
    async () => {
      let tempDir: string | null = null;
      let staticServer: { url: string; close: () => Promise<void> } | null = null;
      let browser: Awaited<ReturnType<typeof launchAuditBrowser>> | null = null;
      let context: Awaited<ReturnType<Awaited<ReturnType<typeof launchAuditBrowser>>['newContext']>> | null = null;
      let page: Awaited<ReturnType<Awaited<ReturnType<typeof launchAuditBrowser>>['newPage']>> | null = null;

      try {
        let targetUrl: string;
        const isPublicUrlMode = assessment.source_type === 'url';
        if (isPublicUrlMode) {
          const ssrf = await validatePublicAssessmentUrl(String(assessment.target_label));
          if (!ssrf.allowed || !ssrf.normalizedUrl) {
            throw new HttpError(422, 'VALIDATION_ERROR', ssrf.reason ?? 'Target URL failed SSRF validation.');
          }
          targetUrl = ssrf.normalizedUrl;
        } else {
          if (!assessment.archive_storage_path) {
            throw new HttpError(422, 'VALIDATION_ERROR', 'No archive snapshot stored for this assessment.');
          }
          const { data: blob, error: dlErr } = await db.storage
            .from('project-archives')
            .download(String(assessment.archive_storage_path));
          if (dlErr || !blob) {
            throw new HttpError(404, 'NOT_FOUND', 'Assessment archive unavailable.');
          }
          tempDir = await createIsolatedTempDir('accessable-interact-');
          registerTempPath(tempDir);
          await extractZipSafely(new Uint8Array(await blob.arrayBuffer()), tempDir);
          const root = await findProjectRoot(tempDir);
          const inspection = await inspectExtractedProject(root);
          const hasNodeModules = await fs
            .stat(`${root}/node_modules`)
            .then((s) => s.isDirectory())
            .catch(() => false);
          if (!inspection.entryHtmlPath || (inspection.usesUnbuiltModuleEntry && !inspection.hasCompiledDist && !hasNodeModules)) {
            throw new HttpError(
              422,
              'VALIDATION_ERROR',
              'This repository does not include a pre-built static dist/ bundle, so interactive component replay requires a live URL or built archive.',
            );
          }
          staticServer = await startEphemeralStaticServer(inspection.serveRoot);
          targetUrl = staticServer.url;
        }

        browser = await launchAuditBrowser();
        context = await browser.newContext({
          viewport: { width: 1440, height: 900 },
          serviceWorkers: 'block',
        });
        if (isPublicUrlMode) {
          await installPublicSsrfRouteGuard(context);
        }
        page = await context.newPage();
        page.setDefaultTimeout(12000);
        const navRes = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        if (isPublicUrlMode) {
          const remote = await navRes?.serverAddr().catch(() => null);
          if (remote?.ipAddress && isPrivateOrReservedIp(remote.ipAddress)) {
            throw new HttpError(422, 'VALIDATION_ERROR', 'Blocked navigation to private/internal resolved socket IP.');
          }
          const finalCheck = await validatePublicAssessmentUrl(page.url());
          if (!finalCheck.allowed) {
            throw new HttpError(422, 'VALIDATION_ERROR', finalCheck.reason ?? 'Redirected destination blocked by SSRF guard.');
          }
        }
        await page.waitForTimeout(600);
        return await fn(page, targetUrl);
      } finally {
        await closeBrowserSafely(browser, context, page, {
          closeTimeoutMs: 1500,
          label: `[interaction:${params.assessmentId}]`,
        });
        if (staticServer) await staticServer.close().catch(() => undefined);
        if (tempDir) await removePathSafely(tempDir, `[interaction:${params.assessmentId}]`);
      }
    },
  );
}

issuesRouter.post(
  '/assessments/:id/interactive-elements',
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const assessmentId = z.string().uuid().parse(req.params.id);
      const result = await withAssessmentPlaywrightPage(
        { assessmentId, userId: req.userId! },
        async (page, pageUrl) => {
          const elements = await discoverInteractiveElements(page);
          return { pageUrl, elements };
        },
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

issuesRouter.post(
  '/assessments/:id/interaction-tests',
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const assessmentId = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          name: z.string().trim().min(2).max(120),
          componentType: z.enum([
            'modal_dialog',
            'dropdown_menu',
            'dynamic_form',
            'expandable_section',
            'interactive_button',
            'navigation_menu',
            'dynamic_status_message',
          ]),
          selector: z.string().trim().min(1).max(240),
          action: z.enum(['keyboard_activate', 'click', 'escape']).default('keyboard_activate'),
          expectedBehavior: z.string().trim().min(3).max(400),
          expectedTargetSelector: z.string().trim().max(240).optional(),
        })
        .parse(req.body);

      const testResult = await withAssessmentPlaywrightPage(
        { assessmentId, userId: req.userId! },
        async (page) =>
          executeUserDirectedInteractionTest(page, {
            name: body.name,
            componentType: body.componentType,
            selector: body.selector,
            action: body.action,
            expectedBehavior: body.expectedBehavior,
            expectedTargetSelector: body.expectedTargetSelector || undefined,
          }),
      );

      const db = getSupabaseServiceClient()!;
      const { data: contractRow, error: contractErr } = await db
        .from('interaction_contracts')
        .insert({
          user_id: req.userId!,
          is_builtin: false,
          component_type: body.componentType,
          name: body.name,
          initial_state: testResult.initialState,
          user_action: testResult.userAction,
          expected_transition: body.expectedBehavior,
          expected_focus: testResult.expectedFocus,
          expected_feedback: testResult.expectedFeedback,
        })
        .select('*')
        .single();

      if (contractErr || !contractRow) {
        throw new HttpError(
          500,
          'SERVER_ERROR',
          `Failed to store interaction contract: ${contractErr?.message ?? 'unknown'}`,
        );
      }

      const { data: runRow, error: runErr } = await db
        .from('interaction_test_runs')
        .insert({
          assessment_id: assessmentId,
          contract_id: contractRow.id,
          user_id: req.userId!,
          status: testResult.status,
          observed_behavior: testResult.observedBehavior,
          evidence: testResult.evidence,
        })
        .select('*')
        .single();

      if (runErr || !runRow) {
        throw new HttpError(
          500,
          'SERVER_ERROR',
          `Failed to save interaction test run: ${runErr?.message ?? 'unknown'}`,
        );
      }

      res.status(201).json({
        id: runRow.id,
        assessmentId: runRow.assessment_id,
        contractId: runRow.contract_id,
        status: runRow.status,
        observedBehavior: runRow.observed_behavior,
        evidence: runRow.evidence,
        executedAt: runRow.executed_at,
        contract: {
          id: contractRow.id,
          componentType: contractRow.component_type,
          name: contractRow.name,
          initialState: contractRow.initial_state,
          userAction: contractRow.user_action,
          expectedTransition: contractRow.expected_transition,
          expectedFocus: contractRow.expected_focus,
          expectedFeedback: contractRow.expected_feedback,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

issuesRouter.get(
  '/issues/screenshots/:assessmentId/:filename',
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const assessmentId = z.string().uuid().parse(req.params.assessmentId);
      const rawFilename = String(req.params.filename ?? '');
      if (!/^[a-zA-Z0-9._-]{4,80}\.jpg$/.test(rawFilename)) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid screenshot filename.');
      }

      const db = getSupabaseServiceClient()!;
      const userId = req.userId!;
      const { data: assessment } = await db
        .from('assessments')
        .select('id')
        .eq('id', assessmentId)
        .eq('user_id', userId)
        .maybeSingle();

      if (!assessment) {
        throw new HttpError(404, 'NOT_FOUND', 'Assessment not found or access denied.');
      }

      const storagePath = buildScreenshotStoragePath(userId, assessmentId, rawFilename);
      const { data: blob, error } = await db.storage
        .from(SCREENSHOT_BUCKET)
        .download(storagePath);

      if (error || !blob) {
        throw new HttpError(404, 'NOT_FOUND', 'Screenshot evidence not found in storage.');
      }

      const bytes = Buffer.from(await blob.arrayBuffer());
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Content-Length', String(bytes.byteLength));
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(bytes);
    } catch (err) {
      next(err);
    }
  },
);

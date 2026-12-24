import { Router } from 'express';
import { isShuttingDown } from '../lib/heavyJobController.ts';
import { computeResearchEvaluationMetrics } from '../lib/researchEvaluation.ts';
import { resolveScreenshotDataUrlForReport } from '../lib/screenshotStorage.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { HttpError } from '../middleware/errorHandler.ts';
import {
  generateAuditReportPdf,
  type AuditReportPayload,
  type PdfAssessmentData,
  type PdfInsightData,
  type PdfInteractionRunData,
  type PdfIssueData,
  type PdfProjectData,
  type PdfRepairProposalData,
  type PdfScreenReaderData,
  type PdfVerificationRunData,
} from '../services/pdfReportService.ts';

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

reportsRouter.get('/evaluation', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const metrics = await computeResearchEvaluationMetrics(db, req.userId!);
    res.json(metrics);
  } catch (err) {
    next(err);
  }
});

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

reportsRouter.get('/compare', async (req: AuthenticatedRequest, res, next) => {
  try {
    const baseline = req.query.baseline;
    const current = req.query.current;
    if (typeof baseline !== 'string' || typeof current !== 'string' || !baseline || !current) {
      throw new HttpError(422, 'VALIDATION_ERROR', 'Both baseline and current assessment IDs are required.');
    }

    const db = getSupabaseServiceClient()!;
    const [baseRes, currRes] = await Promise.all([
      db.from('issues').select('*').eq('assessment_id', baseline).eq('user_id', req.userId!),
      db.from('issues').select('*').eq('assessment_id', current).eq('user_id', req.userId!),
    ]);

    if (baseRes.error) throw new HttpError(500, 'SERVER_ERROR', baseRes.error.message);
    if (currRes.error) throw new HttpError(500, 'SERVER_ERROR', currRes.error.message);

    const baseIssues = baseRes.data ?? [];
    const currIssues = currRes.data ?? [];
    const keyOf = (i: { rule_id: string; selector: string }) => `${i.rule_id}::${i.selector}`;

    const baseKeys = new Set(baseIssues.map(keyOf));
    const currKeys = new Set(currIssues.map(keyOf));

    res.json({
      baselineAssessmentId: baseline,
      currentAssessmentId: current,
      resolvedIssues: baseIssues.filter((i) => !currKeys.has(keyOf(i))),
      persistentIssues: currIssues.filter((i) => baseKeys.has(keyOf(i))),
      newlyIntroducedIssues: currIssues.filter((i) => !baseKeys.has(keyOf(i))),
    });
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/:assessmentId/export', async (req: AuthenticatedRequest, res, next) => {
  try {
    const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'json';
    if (format !== 'pdf' && format !== 'json' && format !== 'csv') {
      throw new HttpError(422, 'VALIDATION_ERROR', 'Supported export formats are pdf, json, and csv.');
    }

    const db = getSupabaseServiceClient()!;
    const assessmentId = req.params.assessmentId;
    const requestedProjectId =
      typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;

    let assessQuery = db
      .from('assessments')
      .select('*, projects(*)')
      .eq('id', assessmentId)
      .eq('user_id', req.userId!);

    if (requestedProjectId) {
      assessQuery = assessQuery.eq('project_id', requestedProjectId);
    }

    const { data: assessmentRow, error: assessmentErr } = await assessQuery.maybeSingle();

    if (assessmentErr || !assessmentRow) {
      throw new HttpError(404, 'NOT_FOUND', 'Assessment not found.');
    }

    const [
      issuesRes,
      insightsRes,
      contractsRes,
      screenReaderRes,
      proposalsRes,
      verificationRes,
    ] = await Promise.all([
      db
        .from('issues')
        .select('*')
        .eq('assessment_id', assessmentId)
        .eq('user_id', req.userId!)
        .order('priority_score', { ascending: false }),
      db
        .from('ai_insights')
        .select('*, issues(title, rule_id, wcag_criterion, selector)')
        .eq('assessment_id', assessmentId)
        .eq('user_id', req.userId!)
        .order('generated_at', { ascending: true }),
      db
        .from('interaction_test_runs')
        .select('*, interaction_contracts(*)')
        .eq('assessment_id', assessmentId)
        .eq('user_id', req.userId!)
        .order('executed_at', { ascending: true }),
      db
        .from('screen_reader_results')
        .select('*')
        .eq('assessment_id', assessmentId)
        .eq('user_id', req.userId!)
        .order('captured_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from('repair_proposals')
        .select('*, repair_decisions(decision, reason_or_guidance, created_at)')
        .eq('assessment_id', assessmentId)
        .eq('user_id', req.userId!)
        .order('created_at', { ascending: true }),
      db
        .from('verification_runs')
        .select('*')
        .eq('assessment_id', assessmentId)
        .eq('user_id', req.userId!)
        .order('started_at', { ascending: false }),
    ]);

    const issues = (issuesRes.data ?? []) as PdfIssueData[];

    if (format === 'csv') {
      const header = [
        'Issue ID',
        'Rule ID',
        'Title',
        'Severity',
        'Priority Score',
        'WCAG Criterion',
        'Resolution Status',
        'Selector',
        'File Path',
      ].join(',');

      const rows = issues.map((i) =>
        [
          i.id,
          i.rule_id,
          i.title,
          i.severity,
          i.priority_score,
          i.wcag_criterion,
          i.resolution_status,
          i.selector,
          i.file_path ?? '',
        ]
          .map(escapeCsvCell)
          .join(','),
      );

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="accessable-report-${assessmentId}.csv"`,
      );
      res.send([header, ...rows].join('\n'));
      return;
    }

    const exportedAt = new Date().toISOString();
    const projectObj = (assessmentRow.projects as PdfProjectData | null) ?? {
      id: assessmentRow.project_id as string,
      name: 'AccessAble Project',
      source_type: assessmentRow.source_type as string,
    };

    const { data: coverageEvents } = await db
      .from('activity_events')
      .select('metadata, created_at')
      .eq('project_id', assessmentRow.project_id as string)
      .eq('user_id', req.userId!)
      .eq('event_type', 'assessment')
      .order('created_at', { ascending: false })
      .limit(20);

    const matchedCoverageEvent = (coverageEvents ?? []).find((ev) => {
      const meta = ev.metadata as { assessmentId?: string; scanCoverage?: unknown; keyboardAudit?: unknown } | null;
      return meta?.assessmentId === assessmentId && (meta?.scanCoverage || meta?.keyboardAudit);
    });
    const matchedMeta = matchedCoverageEvent?.metadata as {
      scanCoverage?: unknown;
      keyboardAudit?: unknown;
    } | null;
    const scanCoverage =
      (matchedMeta?.scanCoverage as AuditReportPayload['scanCoverage']) ?? null;
    const keyboardAudit =
      (matchedMeta?.keyboardAudit as AuditReportPayload['keyboardAudit']) ?? null;

    const reportPayload: AuditReportPayload = {
      exportedAt,
      project: projectObj,
      assessment: assessmentRow as unknown as PdfAssessmentData,
      issues,
      aiInsights: (insightsRes.data ?? []) as PdfInsightData[],
      interactionRuns: (contractsRes.data ?? []) as PdfInteractionRunData[],
      screenReaderSnapshot: (screenReaderRes.data as PdfScreenReaderData | null) ?? null,
      repairProposals: (proposalsRes.data ?? []) as PdfRepairProposalData[],
      verificationRuns: (verificationRes.data ?? []) as PdfVerificationRunData[],
      scanCoverage,
      keyboardAudit,
    };

    if (format === 'pdf') {
      if (isShuttingDown()) {
        throw new HttpError(
          503,
          'SERVER_SHUTTING_DOWN',
          'Server is shutting down and cannot render PDF reports.',
        );
      }
      const pdfIssues: PdfIssueData[] = await Promise.all(
        issues.map(async (issue) => {
          const dataUrl = await resolveScreenshotDataUrlForReport({
            db,
            userId: req.userId!,
            evidence: issue.evidence as Record<string, unknown> | null,
          });
          if (!dataUrl) return issue;
          return {
            ...issue,
            evidence: {
              ...(issue.evidence ?? {}),
              screenshotDataUrl: dataUrl,
            },
          };
        }),
      );
      const pdfVerificationRuns: PdfVerificationRunData[] = await Promise.all(
        reportPayload.verificationRuns.map(async (run) => {
          if (!Array.isArray(run.checks) || run.checks.length === 0) return run;
          const hydratedChecks = await Promise.all(
            run.checks.map(async (chk) => {
              const beforeUrl = chk.beforeScreenshot?.storagePath
                ? await resolveScreenshotDataUrlForReport({
                    db,
                    userId: req.userId!,
                    evidence: { screenshot: chk.beforeScreenshot },
                  })
                : null;
              const afterUrl = chk.afterScreenshot?.storagePath
                ? await resolveScreenshotDataUrlForReport({
                    db,
                    userId: req.userId!,
                    evidence: { screenshot: chk.afterScreenshot },
                  })
                : null;
              return {
                ...chk,
                beforeScreenshotDataUrl: beforeUrl,
                afterScreenshotDataUrl: afterUrl,
              };
            }),
          );
          return { ...run, checks: hydratedChecks };
        }),
      );
      const pdfBuffer = await generateAuditReportPdf({
        ...reportPayload,
        issues: pdfIssues,
        verificationRuns: pdfVerificationRuns,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', String(pdfBuffer.length));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="accessable-audit-report-${assessmentId}.pdf"`,
      );
      res.send(pdfBuffer);
      return;
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="accessable-report-${assessmentId}.json"`,
    );
    res.json(reportPayload);
  } catch (err) {
    next(err);
  }
});

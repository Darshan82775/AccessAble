import { Router } from 'express';
import { isShuttingDown } from '../lib/heavyJobController.ts';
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
    };

    if (format === 'pdf') {
      if (isShuttingDown()) {
        throw new HttpError(
          503,
          'SERVER_SHUTTING_DOWN',
          'Server is shutting down and cannot render PDF reports.',
        );
      }
      const pdfBuffer = await generateAuditReportPdf(reportPayload);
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

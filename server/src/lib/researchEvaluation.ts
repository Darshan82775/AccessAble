import type { SupabaseClient } from '@supabase/supabase-js';
import { buildInsightSignatureKey, buildNormalizedIssueKey } from './issueNormalization.ts';

export interface ResearchEvaluationMetrics {
  generatedAt: string;
  dataSourceNote: string;
  counts: {
    projectsCount: number;
    assessmentsTotal: number;
    assessmentsCompleted: number;
    issuesRawStored: number;
    issuesNormalizedUnique: number;
    duplicateIssuesMergedPct: number;
    aiInsightsStored: number;
    aiInsightsUniqueSignatures: number;
    duplicateInsightsReducedPct: number;
    repairProposalsTotal: number;
    repairDecisionsApproved: number;
    repairDecisionsRejected: number;
    repairAcceptanceRatePct: number | null;
    verificationRunsTotal: number;
    verificationPassedCount: number;
    verificationSuccessRatePct: number | null;
    regressionsIntroducedCount: number;
    falsePositiveCount: number;
    falsePositiveRatePct: number | null;
    keyboardFailuresDetected: number;
    screenReaderAvgTreeNodes: number | null;
    pagesScannedTotal: number;
    avgAssessmentDurationMs: number | null;
  };
  beforeAfterComparisons: Array<{
    projectId: string;
    projectName: string;
    baselineAssessmentId: string;
    latestAssessmentId: string;
    baselineIssuesCount: number;
    latestIssuesCount: number;
    resolvedCount: number;
    netReductionPct: number;
  }>;
}

export async function computeResearchEvaluationMetrics(
  db: SupabaseClient,
  userId: string,
): Promise<ResearchEvaluationMetrics> {
  const [
    projectsRes,
    assessmentsRes,
    issuesRes,
    insightsRes,
    proposalsRes,
    decisionsRes,
    verificationsRes,
    srRes,
    eventsRes,
  ] = await Promise.all([
    db.from('projects').select('id, name').eq('user_id', userId),
    db
      .from('assessments')
      .select('id, project_id, status, created_at, completed_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: true }),
    db
      .from('issues')
      .select('id, assessment_id, project_id, rule_id, wcag_criterion, page_url, file_path, title, selector, category, evidence')
      .eq('user_id', userId),
    db
      .from('ai_insights')
      .select('id, assessment_id, barrier_explanation, issues(rule_id, wcag_criterion, title)')
      .eq('user_id', userId),
    db
      .from('repair_proposals')
      .select('id, lifecycle_status')
      .eq('user_id', userId),
    db
      .from('repair_decisions')
      .select('id, decision, reason_or_guidance')
      .eq('decided_by', userId),
    db
      .from('verification_runs')
      .select('id, outcome')
      .eq('user_id', userId),
    db
      .from('screen_reader_results')
      .select('id, tree_snapshot')
      .eq('user_id', userId),
    db
      .from('activity_events')
      .select('metadata')
      .eq('user_id', userId)
      .eq('event_type', 'assessment')
      .limit(100),
  ]);

  const projects = projectsRes.data ?? [];
  const assessments = assessmentsRes.data ?? [];
  const issues = issuesRes.data ?? [];
  const insights = insightsRes.data ?? [];
  const proposals = proposalsRes.data ?? [];
  const decisions = decisionsRes.data ?? [];
  const verifications = verificationsRes.data ?? [];
  const srResults = srRes.data ?? [];
  const events = eventsRes.data ?? [];

  // Raw vs normalized issues
  let totalRawOccurrences = 0;
  const uniqueIssueKeys = new Set<string>();
  for (const issue of issues) {
    const ev = (issue.evidence ?? {}) as { mergedCount?: number };
    totalRawOccurrences += Math.max(1, Number(ev.mergedCount ?? 1));
    uniqueIssueKeys.add(
      `${issue.assessment_id}::${buildNormalizedIssueKey({
        ruleId: String(issue.rule_id),
        wcagCriterion: String(issue.wcag_criterion),
        pageUrl: (issue.page_url as string | null) ?? undefined,
        filePath: (issue.file_path as string | null) ?? undefined,
        title: String(issue.title),
        selector: String(issue.selector),
      })}`,
    );
  }
  const issuesRawStored = Math.max(issues.length, totalRawOccurrences);
  const duplicateIssuesMergedPct =
    issuesRawStored > 0
      ? Number((((issuesRawStored - uniqueIssueKeys.size) / issuesRawStored) * 100).toFixed(1))
      : 0;

  // Insights dedup rate
  const uniqueInsightSigs = new Set<string>();
  for (const ins of insights) {
    const joined = ins.issues as { rule_id?: string; wcag_criterion?: string; title?: string } | null;
    uniqueInsightSigs.add(
      `${ins.assessment_id}::${buildInsightSignatureKey({
        ruleId: joined?.rule_id,
        wcagCriterion: joined?.wcag_criterion,
        issueTitle: joined?.title,
        barrierExplanation: String(ins.barrier_explanation ?? ''),
      })}`,
    );
  }
  const duplicateInsightsReducedPct =
    insights.length > 0
      ? Number((((insights.length - uniqueInsightSigs.size) / insights.length) * 100).toFixed(1))
      : 0;

  // Repair acceptance & verification rates
  const approvedDecisions = decisions.filter((d) => d.decision === 'APPROVED').length;
  const rejectedDecisions = decisions.filter((d) => d.decision === 'REJECTED').length;
  const decidedTotal = approvedDecisions + rejectedDecisions;
  const repairAcceptanceRatePct =
    decidedTotal > 0 ? Number(((approvedDecisions / decidedTotal) * 100).toFixed(1)) : null;

  const passedVerifications = verifications.filter((v) => v.outcome === 'fixed_and_verified').length;
  const verificationSuccessRatePct =
    verifications.length > 0
      ? Number(((passedVerifications / verifications.length) * 100).toFixed(1))
      : null;
  const regressionsIntroducedCount = verifications.filter(
    (v) => v.outcome === 'regression_detected',
  ).length;

  // False-positive rate only from explicit human feedback or rejection labels mentioning false positive
  let falsePositiveCount = 0;
  for (const d of decisions) {
    if (d.decision === 'REJECTED' && /false[\s-]?positive/i.test(String(d.reason_or_guidance ?? ''))) {
      falsePositiveCount += 1;
    }
  }
  const falsePositiveRatePct =
    issues.length > 0 && decidedTotal > 0
      ? Number(((falsePositiveCount / issues.length) * 100).toFixed(1))
      : null;

  // Keyboard failures & SR nodes & pages scanned
  const keyboardFailuresDetected = issues.filter(
    (i) => i.category === 'keyboard' || String(i.rule_id).includes('keyboard'),
  ).length;

  const srNodeCounts = srResults.map((r) =>
    Array.isArray(r.tree_snapshot) ? r.tree_snapshot.length : 0,
  );
  const screenReaderAvgTreeNodes =
    srNodeCounts.length > 0
      ? Number((srNodeCounts.reduce((a, b) => a + b, 0) / srNodeCounts.length).toFixed(1))
      : null;

  let pagesScannedTotal = 0;
  for (const ev of events) {
    const meta = (ev.metadata ?? {}) as { scanCoverage?: { pagesScanned?: number } };
    if (typeof meta.scanCoverage?.pagesScanned === 'number') {
      pagesScannedTotal += meta.scanCoverage.pagesScanned;
    }
  }
  const completedAssessments = assessments.filter((a) => a.status === 'completed');
  if (pagesScannedTotal === 0) {
    pagesScannedTotal = completedAssessments.length;
  }

  const durations = completedAssessments
    .map((a) => {
      if (!a.completed_at || !a.created_at) return null;
      const ms = new Date(a.completed_at as string).getTime() - new Date(a.created_at as string).getTime();
      return ms > 0 ? ms : null;
    })
    .filter((ms): ms is number => ms !== null);
  const avgAssessmentDurationMs =
    durations.length > 0
      ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
      : null;

  // Before-and-after comparison across multi-assessment projects
  const issuesByAssessment = new Map<string, typeof issues>();
  for (const issue of issues) {
    const arr = issuesByAssessment.get(String(issue.assessment_id)) ?? [];
    arr.push(issue);
    issuesByAssessment.set(String(issue.assessment_id), arr);
  }

  const beforeAfterComparisons: ResearchEvaluationMetrics['beforeAfterComparisons'] = [];
  for (const project of projects) {
    const projCompleted = completedAssessments.filter((a) => a.project_id === project.id);
    if (projCompleted.length < 2) continue;
    const baseline = projCompleted[0];
    const latest = projCompleted[projCompleted.length - 1];
    const baseIssues = issuesByAssessment.get(String(baseline.id)) ?? [];
    const latestIssues = issuesByAssessment.get(String(latest.id)) ?? [];

    const baseKeys = new Set(baseIssues.map((i) => `${i.rule_id}::${i.selector}`));
    const latestKeys = new Set(latestIssues.map((i) => `${i.rule_id}::${i.selector}`));
    let resolvedCount = 0;
    for (const k of baseKeys) {
      if (!latestKeys.has(k)) resolvedCount += 1;
    }

    const netReductionPct =
      baseIssues.length > 0
        ? Number((((baseIssues.length - latestIssues.length) / baseIssues.length) * 100).toFixed(1))
        : 0;

    beforeAfterComparisons.push({
      projectId: String(project.id),
      projectName: String(project.name),
      baselineAssessmentId: String(baseline.id),
      latestAssessmentId: String(latest.id),
      baselineIssuesCount: baseIssues.length,
      latestIssuesCount: latestIssues.length,
      resolvedCount,
      netReductionPct,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    dataSourceNote:
      'Computed strictly from live PostgreSQL assessments, issues, repairs, verification runs, and human decisions recorded in this workspace.',
    counts: {
      projectsCount: projects.length,
      assessmentsTotal: assessments.length,
      assessmentsCompleted: completedAssessments.length,
      issuesRawStored,
      issuesNormalizedUnique: uniqueIssueKeys.size,
      duplicateIssuesMergedPct,
      aiInsightsStored: insights.length,
      aiInsightsUniqueSignatures: uniqueInsightSigs.size,
      duplicateInsightsReducedPct,
      repairProposalsTotal: proposals.length,
      repairDecisionsApproved: approvedDecisions,
      repairDecisionsRejected: rejectedDecisions,
      repairAcceptanceRatePct,
      verificationRunsTotal: verifications.length,
      verificationPassedCount: passedVerifications,
      verificationSuccessRatePct,
      regressionsIntroducedCount,
      falsePositiveCount,
      falsePositiveRatePct,
      keyboardFailuresDetected,
      screenReaderAvgTreeNodes,
      pagesScannedTotal,
      avgAssessmentDurationMs,
    },
    beforeAfterComparisons,
  };
}

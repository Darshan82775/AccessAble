import { isGeminiConfigured } from '../config/env.ts';
import { generateEvidenceGroundedInsight } from '../services/geminiInsightsService.ts';
import { buildInsightSignatureKey, type AffectedElementEvidence } from './issueNormalization.ts';
import { getSupabaseServiceClient } from './supabase.ts';

export interface PersistedIssueRow {
  id: string;
  rule_id: string;
  title: string;
  severity: string;
  wcag_criterion: string;
  selector: string;
  dom_snippet: string;
  page_url?: string | null;
  file_path?: string | null;
  line_number?: number | null;
  evidence?: Record<string, unknown> | null;
}

export interface GroupedInsightCandidate {
  signatureKey: string;
  representative: PersistedIssueRow;
  mergedIssueIds: string[];
  affectedElements: AffectedElementEvidence[];
  occurrenceCount: number;
}

const SEVERITY_RANK: Record<string, number> = {
  critical: 4,
  serious: 3,
  moderate: 2,
  minor: 1,
};

export function groupIssuesForInsights(issues: PersistedIssueRow[]): GroupedInsightCandidate[] {
  const groups = new Map<string, PersistedIssueRow[]>();
  for (const issue of issues) {
    const key = buildInsightSignatureKey({
      ruleId: issue.rule_id,
      wcagCriterion: issue.wcag_criterion,
      issueTitle: issue.title,
      pageUrl: issue.page_url,
      selector: issue.selector,
    });
    const list = groups.get(key) ?? [];
    list.push(issue);
    groups.set(key, list);
  }

  const candidates: GroupedInsightCandidate[] = [];
  for (const [signatureKey, groupIssues] of groups.entries()) {
    const sorted = [...groupIssues].sort(
      (a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0),
    );
    const representative = sorted[0];
    const seen = new Set<string>();
    const affectedElements: AffectedElementEvidence[] = [];

    for (const issue of sorted) {
      const nested = Array.isArray(issue.evidence?.affectedElements)
        ? (issue.evidence?.affectedElements as AffectedElementEvidence[])
        : [];
      const items: AffectedElementEvidence[] =
        nested.length > 0
          ? nested
          : [
              {
                selector: issue.selector,
                domSnippet: issue.dom_snippet,
                pageUrl: issue.page_url ?? null,
                filePath: issue.file_path ?? null,
                lineNumber: issue.line_number ?? null,
              },
            ];

      for (const el of items) {
        const k = `${el.selector}::${el.pageUrl ?? ''}::${el.filePath ?? ''}::${el.lineNumber ?? ''}`;
        if (!seen.has(k) && affectedElements.length < 30) {
          seen.add(k);
          affectedElements.push(el);
        }
      }
    }

    candidates.push({
      signatureKey,
      representative,
      mergedIssueIds: sorted.map((i) => i.id),
      affectedElements,
      occurrenceCount: Math.max(sorted.length, affectedElements.length),
    });
  }

  candidates.sort(
    (a, b) =>
      (SEVERITY_RANK[b.representative.severity] ?? 0) -
      (SEVERITY_RANK[a.representative.severity] ?? 0),
  );
  return candidates;
}

export async function persistAssessmentAIInsights(params: {
  assessmentId: string;
  userId: string;
  issues: PersistedIssueRow[];
}): Promise<{ generatedCount: number; deduplicatedCount: number; lastError?: string }> {
  if (!isGeminiConfigured() || params.issues.length === 0) {
    return { generatedCount: 0, deduplicatedCount: 0 };
  }

  const db = getSupabaseServiceClient();
  if (!db) {
    return {
      generatedCount: 0,
      deduplicatedCount: 0,
      lastError: 'Supabase client unavailable.',
    };
  }

  const grouped = groupIssuesForInsights(params.issues);
  const targetGroups = grouped.slice(0, 10);

  // Skip generating duplicate insights for signatures already recorded in this assessment
  const { data: existingInsights } = await db
    .from('ai_insights')
    .select('id, barrier_explanation, issues(rule_id, title, wcag_criterion)')
    .eq('assessment_id', params.assessmentId)
    .eq('user_id', params.userId);

  const existingSignatures = new Set<string>();
  for (const row of existingInsights ?? []) {
    const joined = row.issues as
      | { rule_id?: string; title?: string; wcag_criterion?: string }
      | null;
    existingSignatures.add(
      buildInsightSignatureKey({
        ruleId: joined?.rule_id,
        wcagCriterion: joined?.wcag_criterion,
        issueTitle: joined?.title,
        barrierExplanation: String(row.barrier_explanation ?? ''),
      }),
    );
  }

  let generatedCount = 0;
  let lastError: string | undefined;

  for (const group of targetGroups) {
    if (existingSignatures.has(group.signatureKey)) {
      continue;
    }

    const issue = group.representative;
    const selectorSummary = group.affectedElements
      .slice(0, 5)
      .map((e) => e.selector)
      .filter(Boolean)
      .join(', ');

    const contextSnippet =
      group.occurrenceCount > 1
        ? `${issue.dom_snippet}\n/* Affected selectors (${group.occurrenceCount} total): ${selectorSummary} */`
        : issue.dom_snippet;

    try {
      const result = await generateEvidenceGroundedInsight({
        ruleId: issue.rule_id,
        title: issue.title,
        severity: issue.severity,
        wcagCriterion: issue.wcag_criterion,
        selector: issue.selector,
        domSnippet: contextSnippet,
        pageUrl: issue.page_url ?? undefined,
      });

      if (!result.ok || !result.insight || !result.modelName) {
        if (result.error) lastError = result.error;
        continue;
      }

      const caveats = [...result.insight.caveats];
      if (group.occurrenceCount > 1) {
        caveats.push(
          `Synthesized across ${group.occurrenceCount} normalized occurrences sharing rule "${issue.rule_id}" and WCAG ${issue.wcag_criterion}.`,
        );
      }

      const supportingRefs = [
        ...group.affectedElements.map((el) => ({
          type: 'affected_element',
          selector: el.selector,
          domSnippet: el.domSnippet.slice(0, 300),
          pageUrl: el.pageUrl ?? null,
          filePath: el.filePath ?? null,
          lineNumber: el.lineNumber ?? null,
        })),
        {
          type: 'deduplication_summary',
          signatureKey: group.signatureKey,
          mergedIssueIds: group.mergedIssueIds,
          mergedOccurrenceCount: group.occurrenceCount,
        },
      ];

      const { error: insertErr } = await db.from('ai_insights').insert({
        issue_id: issue.id,
        assessment_id: params.assessmentId,
        user_id: params.userId,
        model_name: result.modelName,
        confidence_score: result.insight.confidenceScore,
        barrier_explanation: result.insight.barrierExplanation,
        affected_user_needs: result.insight.affectedUserNeeds,
        recommended_approach: result.insight.recommendedApproach,
        caveats,
        supporting_evidence_refs: supportingRefs,
      });

      if (!insertErr) {
        generatedCount += 1;
        existingSignatures.add(group.signatureKey);
      } else {
        lastError = insertErr.message;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Unexpected Gemini insight error.';
    }
  }

  return {
    generatedCount,
    deduplicatedCount: Math.max(0, params.issues.length - grouped.length),
    lastError,
  };
}

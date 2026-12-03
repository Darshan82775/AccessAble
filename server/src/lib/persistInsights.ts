import { isGeminiConfigured } from '../config/env.ts';
import { getSupabaseServiceClient } from './supabase.ts';
import { generateEvidenceGroundedInsight } from '../services/geminiInsightsService.ts';

export interface PersistedIssueRow {
  id: string;
  rule_id: string;
  title: string;
  severity: string;
  wcag_criterion: string;
  selector: string;
  dom_snippet: string;
  page_url: string | null;
}

export async function persistAssessmentAIInsights(params: {
  assessmentId: string;
  userId: string;
  issues: PersistedIssueRow[];
}): Promise<{ generatedCount: number; lastError?: string }> {
  if (!isGeminiConfigured() || params.issues.length === 0) {
    return { generatedCount: 0 };
  }

  const db = getSupabaseServiceClient();
  if (!db) return { generatedCount: 0, lastError: 'Supabase client unavailable.' };

  let generatedCount = 0;
  let lastError: string | undefined;

  const targetIssues = params.issues.slice(0, 8);
  const BATCH_SIZE = 3;

  for (let i = 0; i < targetIssues.length; i += BATCH_SIZE) {
    const batch = targetIssues.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (row) => {
        const aiRes = await generateEvidenceGroundedInsight({
          ruleId: row.rule_id,
          title: row.title,
          severity: row.severity,
          wcagCriterion: row.wcag_criterion,
          selector: row.selector,
          domSnippet: row.dom_snippet,
          pageUrl: row.page_url ?? undefined,
        });

        if (aiRes.ok && aiRes.insight && aiRes.modelName) {
          const { error } = await db.from('ai_insights').insert({
            issue_id: row.id,
            assessment_id: params.assessmentId,
            user_id: params.userId,
            model_name: aiRes.modelName,
            confidence_score: aiRes.insight.confidenceScore,
            barrier_explanation: aiRes.insight.barrierExplanation,
            affected_user_needs: aiRes.insight.affectedUserNeeds,
            recommended_approach: aiRes.insight.recommendedApproach,
            caveats: aiRes.insight.caveats,
            supporting_evidence_refs: [row.selector],
          });
          if (error) {
            console.warn('[ai_insights] Insert failed:', error.message);
            return { ok: false, error: error.message };
          }
          return { ok: true };
        }

        console.warn('[ai_insights] Gemini error:', aiRes.error);
        return { ok: false, error: aiRes.error };
      }),
    );

    for (const r of results) {
      if (r.ok) {
        generatedCount += 1;
      } else if (r.error) {
        lastError = r.error;
      }
    }
  }

  return { generatedCount, lastError };
}

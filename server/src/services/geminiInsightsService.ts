import { z } from 'zod';
import { callGeminiStructuredJson } from '../lib/geminiClient.ts';

export interface IssueEvidenceForAI {
  ruleId: string;
  title: string;
  severity: string;
  wcagCriterion: string;
  selector: string;
  domSnippet: string;
  pageUrl?: string;
}

const geminiInsightSchema = z.object({
  barrierExplanation: z.string().min(10),
  affectedUserNeeds: z.array(z.string().min(2)).min(1),
  recommendedApproach: z.string().min(10),
  caveats: z.array(z.string().min(5)).min(1),
  confidenceScore: z.number().min(0).max(1),
});

export type GeneratedAIInsight = z.infer<typeof geminiInsightSchema>;

export interface GeminiGenerationResult {
  ok: boolean;
  modelName?: string;
  insight?: GeneratedAIInsight;
  error?: string;
}

export async function generateEvidenceGroundedInsight(
  evidence: IssueEvidenceForAI,
): Promise<GeminiGenerationResult> {
  const prompt = [
    'You are an accessibility engineering assistant for AccessAble.',
    'Explain the confirmed accessibility finding below using ONLY the provided evidence.',
    'Do NOT invent additional violations, file paths, or claim that a fix passes tests.',
    '',
    `Rule ID: ${evidence.ruleId}`,
    `Title: ${evidence.title}`,
    `Severity: ${evidence.severity}`,
    `WCAG Criterion: ${evidence.wcagCriterion}`,
    `Page URL: ${evidence.pageUrl ?? 'N/A'}`,
    `DOM Selector: ${evidence.selector}`,
    `DOM Snippet:\n${evidence.domSnippet.slice(0, 1200)}`,
  ].join('\n');

  const res = await callGeminiStructuredJson({
    prompt,
    temperature: 0.2,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        barrierExplanation: { type: 'STRING' },
        affectedUserNeeds: { type: 'ARRAY', items: { type: 'STRING' } },
        recommendedApproach: { type: 'STRING' },
        caveats: { type: 'ARRAY', items: { type: 'STRING' } },
        confidenceScore: { type: 'NUMBER' },
      },
      required: [
        'barrierExplanation',
        'affectedUserNeeds',
        'recommendedApproach',
        'caveats',
        'confidenceScore',
      ],
    },
  });

  if (!res.ok || !res.rawText) {
    return { ok: false, error: res.error };
  }

  try {
    const parsed = geminiInsightSchema.parse(JSON.parse(res.rawText));
    return {
      ok: true,
      modelName: res.modelName,
      insight: parsed,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to validate Gemini insight JSON.',
    };
  }
}

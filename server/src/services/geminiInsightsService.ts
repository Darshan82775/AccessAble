import { z } from 'zod';
import { callGeminiStructuredJson } from '../lib/geminiClient.ts';

export type InsightLanguage = 'en' | 'kn' | 'hi';

export interface IssueEvidenceForAI {
  ruleId: string;
  title: string;
  severity: string;
  wcagCriterion: string;
  selector: string;
  domSnippet: string;
  pageUrl?: string;
  language?: InsightLanguage;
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
  const lang = evidence.language ?? 'en';
  const languageDirective =
    lang === 'kn'
      ? 'Write barrierExplanation, affectedUserNeeds, recommendedApproach, and caveats in clear, natural Kannada (ಕನ್ನಡ) understandable to website owners while keeping HTML selectors, ARIA attributes, and WCAG criteria accurate.'
      : lang === 'hi'
        ? 'Write barrierExplanation, affectedUserNeeds, recommendedApproach, and caveats in clear, natural Hindi (हिन्दी) understandable to website owners while keeping HTML selectors, ARIA attributes, and WCAG criteria accurate.'
        : 'Write clearly and concisely in English.';

  const prompt = [
    'You are an accessibility engineering assistant for AccessAble.',
    'Explain the confirmed accessibility finding below using ONLY the provided evidence.',
    'Do NOT invent additional violations, file paths, or claim that a fix passes tests.',
    languageDirective,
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

const altTextSuggestionSchema = z.object({
  suggestedAltText: z.string(),
  isDecorativeCandidate: z.boolean(),
  rationale: z.string().min(8),
  caveats: z.array(z.string().min(4)).min(1),
});

export interface AltTextSuggestionResult {
  ok: boolean;
  modelName?: string;
  suggestion?: {
    suggestedAltText: string;
    isDecorativeCandidate: boolean;
    rationale: string;
    caveats: string[];
    generatedAt: string;
  };
  error?: string;
}

export async function generateAltTextSuggestionWithGemini(input: {
  selector: string;
  domSnippet: string;
  pageUrl?: string;
  guidance?: string;
}): Promise<AltTextSuggestionResult> {
  const prompt = [
    'You are an accessibility specialist generating concise WCAG 1.1.1 alt text for an image element.',
    'Base your suggestion strictly on the provided selector, DOM snippet/filename/attributes, and developer guidance.',
    'Never guess unverified visual facts as certain—note uncertainty cleanly in caveats so a human reviewer can approve or refine.',
    '',
    `Selector: ${input.selector}`,
    input.pageUrl ? `Page URL: ${input.pageUrl}` : '',
    input.guidance ? `Human Context / Guidance: ${input.guidance}` : '',
    `DOM Snippet:\n${input.domSnippet.slice(0, 1500)}`,
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callGeminiStructuredJson({
    prompt,
    temperature: 0.2,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        suggestedAltText: { type: 'STRING' },
        isDecorativeCandidate: { type: 'BOOLEAN' },
        rationale: { type: 'STRING' },
        caveats: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: ['suggestedAltText', 'isDecorativeCandidate', 'rationale', 'caveats'],
    },
  });

  if (!res.ok || !res.rawText) {
    return { ok: false, error: res.error };
  }

  try {
    const parsed = altTextSuggestionSchema.parse(JSON.parse(res.rawText));
    return {
      ok: true,
      modelName: res.modelName,
      suggestion: {
        suggestedAltText: parsed.suggestedAltText,
        isDecorativeCandidate: parsed.isDecorativeCandidate,
        rationale: parsed.rationale,
        caveats: parsed.caveats,
        generatedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to parse Gemini alt-text suggestion.',
    };
  }
}

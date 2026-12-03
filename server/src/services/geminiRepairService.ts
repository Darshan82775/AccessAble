import { z } from 'zod';
import { callGeminiStructuredJson } from '../lib/geminiClient.ts';

export interface RepairRequestInput {
  issueTitle: string;
  ruleId: string;
  wcagCriterion: string;
  severity: string;
  selector: string;
  domSnippet: string;
  filePath: string;
  originalSource: string;
  revisionGuidance?: string;
}

const geminiRepairSchema = z.object({
  proposedSource: z.string().min(1),
  aiExplanation: z.string().min(15),
  expectedImprovement: z.string().min(10),
  potentialSideEffects: z.array(z.string().min(3)).min(1),
  verificationPlan: z.array(z.string().min(3)).min(1),
  aiConfidence: z.number().min(0).max(1),
});

export type GeneratedRepairPayload = z.infer<typeof geminiRepairSchema>;

export interface RepairGenerationResult {
  ok: boolean;
  proposal?: GeneratedRepairPayload & { diffPatch: string };
  error?: string;
}

export function computeUnifiedDiff(
  originalSource: string,
  proposedSource: string,
  filePath: string,
): string {
  const origLines = originalSource.split('\n');
  const propLines = proposedSource.split('\n');
  const header = [`--- a/${filePath}`, `+++ b/${filePath}`];
  const body: string[] = [];

  const maxLen = Math.max(origLines.length, propLines.length);
  for (let i = 0; i < maxLen; i += 1) {
    const a = origLines[i];
    const b = propLines[i];
    if (a === b && a !== undefined) {
      body.push(` ${a}`);
    } else {
      if (a !== undefined) body.push(`-${a}`);
      if (b !== undefined) body.push(`+${b}`);
    }
  }

  return [...header, ...body].join('\n');
}

export async function generateRepairProposalWithGemini(
  input: RepairRequestInput,
): Promise<RepairGenerationResult> {
  const prompt = [
    'You are an accessibility code repair assistant for AccessAble.',
    'Generate a minimal, safe, standards-compliant code patch to fix the confirmed issue below.',
    'Return the complete updated file contents in "proposedSource".',
    'Preserve existing behavior and visual layout unless required for accessibility.',
    'Do NOT claim the fix passes tests; describe what must be verified.',
    '',
    `Issue: ${input.issueTitle} (${input.ruleId})`,
    `Severity: ${input.severity} | WCAG: ${input.wcagCriterion}`,
    `Target Selector: ${input.selector}`,
    `DOM Snippet: ${input.domSnippet}`,
    `Source File: ${input.filePath}`,
    input.revisionGuidance ? `Developer Revision Guidance: ${input.revisionGuidance}` : '',
    '',
    'Original Source Code:',
    input.originalSource.slice(0, 12000),
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callGeminiStructuredJson({
    prompt,
    temperature: 0.15,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        proposedSource: { type: 'STRING' },
        aiExplanation: { type: 'STRING' },
        expectedImprovement: { type: 'STRING' },
        potentialSideEffects: { type: 'ARRAY', items: { type: 'STRING' } },
        verificationPlan: { type: 'ARRAY', items: { type: 'STRING' } },
        aiConfidence: { type: 'NUMBER' },
      },
      required: [
        'proposedSource',
        'aiExplanation',
        'expectedImprovement',
        'potentialSideEffects',
        'verificationPlan',
        'aiConfidence',
      ],
    },
  });

  if (!res.ok || !res.rawText) {
    return { ok: false, error: res.error };
  }

  try {
    const parsed = geminiRepairSchema.parse(JSON.parse(res.rawText));
    const diffPatch = computeUnifiedDiff(input.originalSource, parsed.proposedSource, input.filePath);

    return {
      ok: true,
      proposal: { ...parsed, diffPatch },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to parse Gemini repair proposal.',
    };
  }
}

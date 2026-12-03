import { isGeminiConfigured, serverEnv } from '../config/env.ts';

const CANDIDATE_MODELS = [
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
];

export interface GeminiStructuredCallResult {
  ok: boolean;
  modelName?: string;
  rawText?: string;
  error?: string;
}

export async function callGeminiStructuredJson(params: {
  prompt: string;
  responseSchema: Record<string, unknown>;
  temperature?: number;
}): Promise<GeminiStructuredCallResult> {
  if (!isGeminiConfigured()) {
    return { ok: false, error: 'GEMINI_API_KEY is not configured on the server.' };
  }

  const configuredOverride = process.env.GEMINI_MODEL?.trim();
  const modelsToTry = configuredOverride
    ? [configuredOverride, ...CANDIDATE_MODELS.filter((m) => m !== configuredOverride)]
    : CANDIDATE_MODELS;

  let lastError = 'Gemini request failed.';

  for (const model of modelsToTry) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent?key=${encodeURIComponent(serverEnv.GEMINI_API_KEY)}`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: params.prompt }] }],
          generationConfig: {
            temperature: params.temperature ?? 0.2,
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema,
          },
        }),
        signal: AbortSignal.timeout(12000),
      });

      if (!response.ok) {
        const text = await response.text();
        lastError = `Model ${model} returned HTTP ${response.status}: ${text.slice(0, 200)}`;
        if (response.status === 404 || response.status === 429 || response.status === 503) {
          continue;
        }
        return { ok: false, error: lastError };
      }

      const payload = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        lastError = `Model ${model} returned no candidate JSON text.`;
        continue;
      }

      return { ok: true, modelName: model, rawText };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Gemini request error.';
    }
  }

  return { ok: false, error: lastError };
}

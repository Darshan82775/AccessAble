import type { ScannedIssue } from '../workers/accessibilityScanner.ts';

export interface AffectedElementEvidence {
  selector: string;
  domSnippet: string;
  pageUrl?: string | null;
  filePath?: string | null;
  lineNumber?: number | null;
  failureSummary?: string;
}

export function normalizePageUrlForKey(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin.toLowerCase()}${parsed.pathname.replace(/\/+$/, '') || '/'}`;
  } catch {
    return trimmed.toLowerCase().split('?')[0].split('#')[0];
  }
}

export function normalizeIssueDescription(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[`'".,:;!?()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildNormalizedIssueKey(issue: {
  ruleId: string;
  wcagCriterion: string;
  pageUrl?: string | null;
  filePath?: string | null;
  title: string;
  selector: string;
}): string {
  const rule = issue.ruleId.trim().toLowerCase();
  const wcag = issue.wcagCriterion.trim().toLowerCase();
  const location = issue.filePath
    ? `file:${issue.filePath.trim().toLowerCase()}`
    : `url:${normalizePageUrlForKey(issue.pageUrl)}`;
  const desc = normalizeIssueDescription(issue.title);
  // Keep genuinely distinct rule/WCAG/location/component findings separate while merging identical recurring patterns
  return `${rule}::${wcag}::${location}::${desc}`;
}

export function normalizeAndDeduplicateIssues(issues: ScannedIssue[]): Array<
  ScannedIssue & { filePath?: string; lineNumber?: number }
> {
  type AugmentedIssue = ScannedIssue & { filePath?: string; lineNumber?: number };
  const merged = new Map<string, AugmentedIssue>();

  for (const item of issues as AugmentedIssue[]) {
    const key = buildNormalizedIssueKey({
      ruleId: item.ruleId,
      wcagCriterion: item.wcagCriterion,
      pageUrl: item.pageUrl,
      filePath: item.filePath,
      title: item.title,
      selector: item.selector,
    });

    const existingAffected: AffectedElementEvidence[] = Array.isArray(item.evidence?.affectedElements)
      ? (item.evidence.affectedElements as AffectedElementEvidence[])
      : [
          {
            selector: item.selector,
            domSnippet: item.domSnippet,
            pageUrl: item.pageUrl,
            filePath: item.filePath,
            lineNumber: item.lineNumber,
            failureSummary:
              typeof item.evidence?.failureSummary === 'string'
                ? item.evidence.failureSummary
                : undefined,
          },
        ];

    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, {
        ...item,
        evidence: {
          ...item.evidence,
          normalizedKey: key,
          affectedElements: existingAffected,
          mergedCount: 1,
        },
      });
      continue;
    }

    const prevAffected: AffectedElementEvidence[] = Array.isArray(prev.evidence?.affectedElements)
      ? (prev.evidence.affectedElements as AffectedElementEvidence[])
      : [];

    const seenElemKeys = new Set(
      prevAffected.map((e) => `${e.selector}::${e.filePath ?? ''}::${e.lineNumber ?? ''}`),
    );
    const combinedAffected = [...prevAffected];
    for (const el of existingAffected) {
      const elemKey = `${el.selector}::${el.filePath ?? ''}::${el.lineNumber ?? ''}`;
      if (!seenElemKeys.has(elemKey) && combinedAffected.length < 30) {
        seenElemKeys.add(elemKey);
        combinedAffected.push(el);
      }
    }

    const prevCount = Number(prev.frequencyCount ?? 1);
    const nextCount = Number(item.frequencyCount ?? 1);
    const prevMerged = Number(prev.evidence?.mergedCount ?? 1);

    merged.set(key, {
      ...prev,
      priorityScore: Math.max(prev.priorityScore, item.priorityScore),
      frequencyCount: Math.max(prevCount + nextCount, combinedAffected.length),
      evidence: {
        ...prev.evidence,
        normalizedKey: key,
        nodeCount: Math.max(
          Number(prev.evidence?.nodeCount ?? 0),
          combinedAffected.length,
        ),
        affectedElements: combinedAffected,
        mergedCount: prevMerged + 1,
      },
    });
  }

  return Array.from(merged.values());
}

export function buildInsightSignatureKey(item: {
  ruleId?: string | null;
  wcagCriterion?: string | null;
  issueTitle?: string | null;
  barrierExplanation?: string | null;
  pageUrl?: string | null;
  selector?: string | null;
}): string {
  const rule = (item.ruleId ?? '').trim().toLowerCase();
  const wcag = (item.wcagCriterion ?? '').trim().toLowerCase();
  const title = normalizeIssueDescription(item.issueTitle ?? '');
  if (rule) {
    return `${rule}::${wcag}::${title}`;
  }
  const explanation = normalizeIssueDescription((item.barrierExplanation ?? '').slice(0, 120));
  return `${wcag}::${title}::${explanation}`;
}

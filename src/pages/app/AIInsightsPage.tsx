import { useCallback } from 'react';
import { Info, ShieldCheck, Sparkles } from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { AssessmentContextBar } from '@/components/layout/AssessmentContextBar';
import { PageHeader } from '@/components/layout/PageHeader';
import { BackendNotice } from '@/components/ui/BackendNotice';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { isArrayEmpty, useBackendResource } from '@/hooks/useBackendResource';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { issuesService } from '@/services/issuesService';
import { useAppState } from '@/state/AppStateContext';
import type { AIInsightRecord } from '@/types/accessibility';

export function AIInsightsPage() {
  useDocumentTitle('AI Insights');
  const { activeAssessmentId } = useAppState();

  const fetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: [] as AIInsightRecord[] };
    }
    return issuesService.listAIInsights(activeAssessmentId);
  }, [activeAssessmentId]);
  const insights = useBackendResource<AIInsightRecord[]>(fetcher, isArrayEmpty);

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="AI Insights"
        description="Explore server-side Gemini barrier explanations, user-impact framing, and heuristic confidence metadata—strictly separated from deterministic rule findings."
        badge={<Badge tone="violet">AI Hypothesis Layer</Badge>}
      />

      <AssessmentContextBar />

      {/* Explicit Epistemic Separation Banner */}
      <div
        role="note"
        className="grid gap-4 rounded-xl border border-violet-500/30 bg-violet-500/10 p-4 md:grid-cols-2"
      >
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
          <div>
            <p className="text-xs font-semibold text-slate-100">
              Verified Deterministic Findings (axe-core / Playwright)
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
              Produced directly by rule execution and browser DOM inspection. Managed in Issue
              Explorer and Verification Centre.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
          <div>
            <p className="text-xs font-semibold text-slate-100">
              AI Suggestions &amp; Explanations (Gemini API)
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
              Probabilistic guidance with confidence estimates and caveats. Never treated as proof
              of WCAG compliance without human review and test verification.
            </p>
          </div>
        </div>
      </div>

      {(insights.status === 'not_configured' || insights.status === 'error') && (
        <BackendNotice
          title="AI Insights service not connected"
          description="AI explanations are synthesized server-side via the Gemini API using verified DOM evidence. Gemini API keys are never exposed in the browser."
          integrationTarget="Express (/api/v1/insights) + Server-side Gemini API"
          error={insights.error}
          onRetry={() => void insights.reload()}
        />
      )}

      {insights.status === 'loading' && (
        <div className="space-y-4">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      )}

      {insights.status === 'ready' && insights.data?.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {insights.data.map((item) => (
            <Card key={item.id}>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <Badge tone="violet">AI Suggestion — Not Verified Proof</Badge>
                  <span className="font-mono text-[11px] text-slate-400">
                    Confidence: {Math.round(item.confidenceScore * 100)}% · {item.modelName}
                  </span>
                </div>
                <CardTitle className="pt-2">
                  {item.issueTitle ?? `Issue ${item.issueId}`}
                </CardTitle>
                {(item.issueSeverity ||
                  item.wcagCriterion ||
                  item.selector ||
                  (item.mergedOccurrenceCount ?? 1) > 1) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-slate-400">
                    {item.issueSeverity && <Badge tone="rose">{item.issueSeverity}</Badge>}
                    {item.wcagCriterion && (
                      <Badge tone="indigo">WCAG {item.wcagCriterion}</Badge>
                    )}
                    {(item.mergedOccurrenceCount ?? 1) > 1 && (
                      <Badge tone="amber">
                        Merged {item.mergedOccurrenceCount} occurrences
                      </Badge>
                    )}
                    {item.selector && <code className="truncate font-mono">{item.selector}</code>}
                  </div>
                )}
                {item.affectedSelectors && item.affectedSelectors.length > 1 && (
                  <div className="pt-1 text-[11px] text-slate-400">
                    <span className="font-medium text-slate-300">Affected elements: </span>
                    <span className="font-mono">
                      {item.affectedSelectors.slice(0, 4).join(', ')}
                      {item.affectedSelectors.length > 4
                        ? ` +${item.affectedSelectors.length - 4} more`
                        : ''}
                    </span>
                  </div>
                )}
                <CardDescription className="pt-1">{item.barrierExplanation}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs text-slate-300">
                <div>
                  <p className="font-semibold text-slate-100">Recommended Approach</p>
                  <p className="mt-1 leading-relaxed text-slate-300">{item.recommendedApproach}</p>
                </div>
                {item.affectedUserNeeds && item.affectedUserNeeds.length > 0 && (
                  <div>
                    <p className="font-semibold text-slate-100">Affected User Needs</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {item.affectedUserNeeds.map((need) => (
                        <Badge key={need} tone="neutral">
                          {need}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                {item.caveats.length > 0 && (
                  <div className="rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
                    <p className="flex items-center gap-1.5 font-semibold text-amber-300">
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                      Model Caveats
                    </p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-400">
                      {item.caveats.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        insights.status !== 'loading' && (
          <EmptyState
            icon={Sparkles}
            title={activeAssessmentId ? 'No AI insights generated for this assessment' : 'No assessment selected'}
            description={
              activeAssessmentId
                ? 'This assessment either produced 0 rule findings or Gemini insights were not generated yet. You can also click "Explain with Gemini" on any issue in Issue Explorer.'
                : 'Select a project and assessment from the selector bar above to inspect Gemini barrier explanations.'
            }
          />
        )
      )}
    </PageTransition>
  );
}

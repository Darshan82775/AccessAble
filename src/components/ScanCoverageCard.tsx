import { CheckCircle2, FileCode2, Info, SkipForward } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import type { ScanCoverageTelemetry } from '@/types/accessibility';

export function ScanCoverageCard({
  coverage,
  frameworkDetected,
  issueCount = 0,
}: {
  coverage?: ScanCoverageTelemetry | null;
  frameworkDetected?: string;
  issueCount?: number;
}) {
  if (!coverage) return null;

  const statusTone =
    coverage.completionStatus === 'complete'
      ? 'emerald'
      : coverage.completionStatus === 'partial_static_source'
        ? 'amber'
        : 'indigo';

  const statusLabel =
    coverage.completionStatus === 'complete'
      ? 'Complete Scan Coverage'
      : coverage.completionStatus === 'partial_static_source'
        ? 'Static Source + Shell Coverage'
        : '0 Issues Detected in Covered Scope';

  return (
    <Card className="border-slate-800 bg-slate-900/60">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileCode2 className="h-4 w-4 text-indigo-400" aria-hidden="true" />
            <CardTitle className="text-sm">Scan Coverage & Inspection Telemetry</CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {frameworkDetected && frameworkDetected !== 'unknown' && (
              <Badge tone="neutral">{frameworkDetected}</Badge>
            )}
            <Badge tone={statusTone}>{statusLabel}</Badge>
          </div>
        </div>
        <CardDescription className="text-xs">
          {coverage.repositorySlug
            ? `Repository ${coverage.repositorySlug}${coverage.branch ? ` (branch: ${coverage.branch})` : ''}`
            : coverage.archiveLabel
              ? `Source target: ${coverage.archiveLabel}`
              : 'Inspected runtime and source scope.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
            <p className="text-[11px] text-slate-400">Files Discovered</p>
            <p className="mt-0.5 text-base font-semibold text-slate-100">
              {coverage.filesDiscovered}
            </p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
            <p className="text-[11px] text-slate-400">Source Files Scanned</p>
            <p className="mt-0.5 text-base font-semibold text-emerald-300">
              {coverage.filesScanned}
            </p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
            <p className="text-[11px] text-slate-400">Files Skipped</p>
            <p className="mt-0.5 text-base font-semibold text-slate-300">
              {coverage.filesSkippedCount}
            </p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
            <p className="text-[11px] text-slate-400">Pages Scanned</p>
            <p className="mt-0.5 text-base font-semibold text-slate-100">
              {coverage.pagesScanned} / {coverage.pagesDiscovered}
            </p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
            <p className="text-[11px] text-slate-400">Elements Inspected</p>
            <p className="mt-0.5 text-base font-semibold text-slate-100">
              {coverage.elementsInspected}
            </p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
            <p className="text-[11px] text-slate-400">Rules Executed</p>
            <p className="mt-0.5 text-base font-semibold text-slate-100">
              {coverage.rulesExecuted.length}
            </p>
          </div>
        </div>

        {issueCount === 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-200">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <p>
              0 automated accessibility violations were detected across{' '}
              <strong>{coverage.filesScanned}</strong> source file(s),{' '}
              <strong>{coverage.pagesScanned}</strong> rendered page(s), and{' '}
              <strong>{coverage.elementsInspected}</strong> inspected element(s). Automated checks do
              not guarantee full WCAG compliance; manual keyboard &amp; screen-reader verification is
              still required.
            </p>
          </div>
        )}

        {coverage.limitations.length > 0 && (
          <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-200">
            <div className="flex items-center gap-1.5 font-medium">
              <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Scope Notes & Limitations</span>
            </div>
            <ul className="list-disc space-y-0.5 pl-4 text-[11px]">
              {coverage.limitations.map((lim, idx) => (
                <li key={idx}>{lim}</li>
              ))}
            </ul>
          </div>
        )}

        {coverage.pageResults && coverage.pageResults.length > 0 && (
          <details className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2" open={coverage.pageResults.length > 1}>
            <summary className="cursor-pointer text-[11px] font-medium text-slate-300">
              Page-Level Crawl Summary ({coverage.pageResults.length} scanned
              {coverage.pagesSkipped?.length ? `, ${coverage.pagesSkipped.length} skipped` : ''}
              {coverage.failedPages?.length ? `, ${coverage.failedPages.length} failed` : ''})
            </summary>
            <div className="mt-2 space-y-2 text-[11px]">
              <ul className="divide-y divide-slate-800/80">
                {coverage.pageResults.map((pg, idx) => (
                  <li key={idx} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                    <span className="truncate font-mono text-slate-200">{pg.url}</span>
                    <span className="text-slate-400">
                      {pg.issuesCount} finding(s) · {pg.elementsInspected} element(s)
                    </span>
                  </li>
                ))}
              </ul>
              {coverage.pagesSkipped && coverage.pagesSkipped.length > 0 && (
                <div className="pt-1 text-[10px] text-slate-400">
                  Skipped: {coverage.pagesSkipped.slice(0, 5).map((s) => `${s.url} (${s.reason})`).join('; ')}
                </div>
              )}
              {coverage.failedPages && coverage.failedPages.length > 0 && (
                <div className="pt-1 text-[10px] text-rose-300">
                  Failed: {coverage.failedPages.map((f) => `${f.url} (${f.error})`).join('; ')}
                </div>
              )}
            </div>
          </details>
        )}

        {coverage.modeCapabilities && coverage.modeCapabilities.length > 0 && (
          <details className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2" open>
            <summary className="cursor-pointer text-[11px] font-medium text-slate-300">
              Mode Capability Boundaries ({coverage.modeCapabilities.length} checks classified)
            </summary>
            <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {coverage.modeCapabilities.map((cap) => {
                const tone =
                  cap.status === 'executed'
                    ? 'emerald'
                    : cap.status === 'partial'
                      ? 'amber'
                      : cap.status === 'advisory_only'
                        ? 'indigo'
                        : 'neutral';
                return (
                  <li
                    key={cap.capability}
                    className="rounded border border-slate-800/80 bg-slate-900/60 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-200">{cap.capability}</span>
                      <Badge tone={tone}>{cap.status.replace(/_/g, ' ')}</Badge>
                    </div>
                    <p className="mt-0.5 text-[10px] text-slate-400">{cap.detail}</p>
                  </li>
                );
              })}
            </ul>
          </details>
        )}

        {coverage.filesSkipped.length > 0 && (
          <details className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2">
            <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-300">
              <SkipForward className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>
                View skipped files ({coverage.filesSkippedCount} total, showing up to{' '}
                {coverage.filesSkipped.length}) & executed rules ({coverage.rulesExecuted.length})
              </span>
            </summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-[11px] font-semibold text-slate-300">Skipped Files</p>
                <ul className="max-h-36 space-y-0.5 overflow-y-auto font-mono text-[10px] text-slate-400">
                  {coverage.filesSkipped.slice(0, 20).map((f, idx) => (
                    <li key={idx}>
                      {f.path} — <span className="text-slate-500">{f.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="mb-1 text-[11px] font-semibold text-slate-300">Rules Executed</p>
                <div className="flex max-h-36 flex-wrap gap-1 overflow-y-auto">
                  {coverage.rulesExecuted.slice(0, 40).map((rule) => (
                    <Badge key={rule} tone="neutral">
                      {rule}
                    </Badge>
                  ))}
                </div>
              </div>
            </div>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

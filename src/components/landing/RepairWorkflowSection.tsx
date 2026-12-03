import { Link } from 'react-router-dom';
import { Check, GitCommitHorizontal, RotateCcw, Sparkles, X } from 'lucide-react';
import { RevealSection } from '@/components/motion/MotionPrimitives';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CodeDiffViewer } from '@/components/ui/CodeDiffViewer';

const EXAMPLE_ORIGINAL = `<button className="icon-btn" onClick={handleClose}>
  <CloseIcon />
</button>`;

const EXAMPLE_PROPOSED = `<button
  type="button"
  className="icon-btn"
  aria-label="Close modal dialog"
  onClick={handleClose}
>
  <CloseIcon aria-hidden="true" />
</button>`;

export function RepairWorkflowSection() {
  return (
    <section id="repair-workflow" className="border-b border-slate-800/80 py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <RevealSection className="space-y-8">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div className="max-w-2xl">
              <Badge tone="violet" className="mb-4">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                AI-Assisted Repair Workspace
              </Badge>
              <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Transparent code diffs. Explicit human authority.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-300">
                AccessAble never silently mutates your codebase. Every AI-proposed remediation
                surfaces its rationale, expected WCAG improvement, potential side effects, and a
                verification plan—leaving final approval in developer hands.
              </p>
            </div>
            <Button variant="secondary" asChild>
              <Link to="/app/repairs">Inspect Repair Workspace</Link>
            </Button>
          </div>

          <div className="rounded-2xl border border-slate-800/90 bg-[#0B1020]/85 p-4 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge tone="violet">Illustrative Diff Pattern</Badge>
                <span className="text-xs text-slate-400">
                  Example remediation structure for WCAG 4.1.2 (Name, Role, Value)
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <GitCommitHorizontal className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                Lifecycle: Proposed → Approved / Rejected / Revision Requested → Verified
              </div>
            </div>

            <CodeDiffViewer
              filePath="src/components/ModalHeader.tsx (Illustrative)"
              originalSource={EXAMPLE_ORIGINAL}
              proposedSource={EXAMPLE_PROPOSED}
            />

            <div className="mt-5 grid gap-4 md:grid-cols-3">
              <div className="rounded-xl border border-slate-800 bg-[#060913]/80 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                  <Check className="h-4 w-4" aria-hidden="true" />
                  Approve Repair
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  Commits the candidate diff to the remediation queue and schedules Playwright +
                  axe-core verification.
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#060913]/80 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-300">
                  <X className="h-4 w-4" aria-hidden="true" />
                  Reject Repair
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  Preserves original source code untouched, records the rejection rationale, and
                  keeps the issue open.
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#060913]/80 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Request Revision
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  Feeds architectural constraints back to the repair generator without altering
                  working code.
                </p>
              </div>
            </div>
          </div>
        </RevealSection>
      </div>
    </section>
  );
}

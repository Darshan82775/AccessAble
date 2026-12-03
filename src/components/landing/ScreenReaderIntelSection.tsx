import { Link } from 'react-router-dom';
import { AudioWaveform, Eye, Focus, Heading, Info, Layers } from 'lucide-react';
import { RevealSection } from '@/components/motion/MotionPrimitives';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

const INSPECTION_DIMENSIONS = [
  {
    icon: Eye,
    title: 'Accessible Name & Role Computation',
    description:
      'Inspect computed accessible names, implicit vs explicit ARIA roles, descriptions, and live interactive states directly from the rendered browser tree.',
  },
  {
    icon: Layers,
    title: 'Landmarks & Heading Hierarchy',
    description:
      'Surface skipped heading levels, unlabelled <nav> or <section> landmarks, and missing bypass links that fragment non-visual page navigation.',
  },
  {
    icon: Focus,
    title: 'Keyboard Focus & Live Regions',
    description:
      'Trace tab order, focus traps, invisible focus indicators, and aria-live polite/assertive status regions across dynamic React state changes.',
  },
];

export function ScreenReaderIntelSection() {
  return (
    <section id="screen-reader-intelligence" className="border-b border-slate-800/80 py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <RevealSection className="grid items-center gap-12 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <Badge tone="electric" className="mb-4">
              <AudioWaveform className="h-3.5 w-3.5" aria-hidden="true" />
              Screen Reader Intelligence
            </Badge>
            <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              See what assistive technology actually receives from your DOM.
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-slate-300">
              Visual layout alone hides broken semantics. AccessAble&apos;s Screen Reader Lab
              maps your application&apos;s computed accessibility tree so engineers can spot missing
              labels, ambiguous landmarks, and unreachable controls before shipping.
            </p>

            <div className="mt-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
              <div className="flex items-start gap-2.5">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                <p className="text-xs leading-relaxed text-amber-100">
                  <strong>Engineering honesty:</strong> A computed semantic preview helps catch
                  structural defects early, but it is <strong>not equivalent</strong> to manual
                  testing with NVDA, JAWS, or VoiceOver.
                </p>
              </div>
            </div>

            <div className="mt-6">
              <Button variant="secondary" asChild>
                <Link to="/app/screen-reader-lab">Open Screen Reader Lab</Link>
              </Button>
            </div>
          </div>

          <div className="space-y-4 lg:col-span-7">
            <div className="grid gap-4 sm:grid-cols-1">
              {INSPECTION_DIMENSIONS.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="flex items-start gap-4 rounded-xl border border-slate-800/90 bg-[#0B1020]/90 p-5"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-300">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-100">{item.title}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">
                        {item.description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#060913] p-4 font-mono text-xs text-slate-300">
              <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
                <span className="flex items-center gap-1.5">
                  <Heading className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                  Tree Inspection Schema (Populated from Playwright Accessibility Snapshot)
                </span>
                <span>Awaiting Scan</span>
              </div>
              <div className="space-y-1 text-slate-400">
                <div>banner -&gt; navigation[&quot;Primary&quot;] -&gt; link[&quot;Overview&quot;]</div>
                <div>main -&gt; heading[level=1] -&gt; region[&quot;Issue Filters&quot;]</div>
                <div>status[aria-live=&quot;polite&quot;] -&gt; route announcements</div>
              </div>
            </div>
          </div>
        </RevealSection>
      </div>
    </section>
  );
}

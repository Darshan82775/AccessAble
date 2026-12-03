import {
  FileCode2,
  FolderGit2,
  History,
  ListFilter,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { InteractiveCard, RevealSection } from '@/components/motion/MotionPrimitives';

const FEATURES = [
  {
    icon: UploadCloud,
    title: 'Multi-Source Assessment',
    description:
      'Audit live staging URLs, uploaded source-code archives (.zip / .tar.gz), or connected GitHub repositories under configurable WCAG targets.',
  },
  {
    icon: ListFilter,
    title: 'Evidence-Backed Issue Explorer',
    description:
      'Filter findings by severity, WCAG criterion, and category with full DOM selectors, affected element metadata, and human impact summaries.',
  },
  {
    icon: Sparkles,
    title: 'Separated AI Insights',
    description:
      'AI-generated explanations and confidence estimates are strictly separated from deterministic axe-core and Playwright findings.',
  },
  {
    icon: FileCode2,
    title: 'Side-by-Side Repair Workspace',
    description:
      'Compare original and proposed source code, inspect side effects and verification plans, and enforce approve, reject, or revision decisions.',
  },
  {
    icon: History,
    title: 'Scan Deltas & Reports',
    description:
      'Track resolved, persistent, and newly introduced issues across historical scans with exportable audit summaries.',
  },
  {
    icon: FolderGit2,
    title: 'GitHub Pull-Request Ready',
    description:
      'Track connected repositories, branch state, and verification-gated pull requests without leaving your remediation workflow.',
  },
];

export function FeatureGridSection() {
  return (
    <section id="how-it-works" className="border-b border-slate-800/80 py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <RevealSection>
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-widest text-indigo-300">
              Built for Engineering Teams
            </p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              One cohesive workspace from discovery to verified fix.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              Every module in AccessAble is designed around real developer workflows—no black-box
              overlays or superficial scorecards.
            </p>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <InteractiveCard key={feature.title} className="p-6">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-slate-100">{feature.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400">
                    {feature.description}
                  </p>
                </InteractiveCard>
              );
            })}
          </div>
        </RevealSection>
      </div>
    </section>
  );
}

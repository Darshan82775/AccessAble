import { Link } from 'react-router-dom';
import { ArrowRight, Cpu, Database, GitBranch, Globe, Server, Shield } from 'lucide-react';
import { RevealSection } from '@/components/motion/MotionPrimitives';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

const ARCHITECTURE_LAYERS = [
  {
    layer: 'Presentation Layer',
    title: 'React + TypeScript Workspace',
    icon: Globe,
    items: ['Public Landing & Docs', '11 Dedicated App Views', 'Accessible Radix + Framer UI'],
  },
  {
    layer: 'API & Orchestration',
    title: 'Node.js + Express Gateway',
    icon: Server,
    items: ['Typed REST Endpoints', 'Job Queue & Lifecycle Guards', 'Zero Client-Side Secrets'],
  },
  {
    layer: 'Persistence & Identity',
    title: 'Supabase Platform',
    icon: Database,
    items: ['PostgreSQL Audit History', 'Supabase Auth JWT', 'Encrypted Archive Storage'],
  },
  {
    layer: 'Audit & Intelligence',
    title: 'Playwright, axe-core & Gemini',
    icon: Cpu,
    items: ['Headless Chromium Runner', 'Accessibility Tree Snapshots', 'Server-Side Gemini Diffs'],
  },
];

export function ArchitectureSection() {
  return (
    <section id="architecture" className="py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <RevealSection>
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div className="max-w-2xl">
              <Badge tone="indigo" className="mb-4">
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                System Architecture
              </Badge>
              <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Engineered for real audits, persistence, and CI-grade verification.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-300">
                AccessAble separates deterministic rule execution, AI remediation synthesis, and
                persistent storage behind strict API boundaries.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <GitBranch className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              GitHub API + Supabase + Express ready
            </div>
          </div>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {ARCHITECTURE_LAYERS.map((node, index) => {
              const Icon = node.icon;
              return (
                <div
                  key={node.title}
                  className="relative flex flex-col justify-between rounded-xl border border-slate-800/90 bg-[#0B1020]/90 p-5"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] text-indigo-300">0{index + 1}</span>
                      <Icon className="h-4 w-4 text-sky-300" aria-hidden="true" />
                    </div>
                    <p className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      {node.layer}
                    </p>
                    <h3 className="mt-1 text-sm font-semibold text-slate-100">{node.title}</h3>
                  </div>

                  <ul className="mt-4 space-y-1.5 border-t border-slate-800/80 pt-3 text-xs text-slate-300">
                    {node.items.map((item) => (
                      <li key={item} className="flex items-center gap-2">
                        <span className="h-1 w-1 rounded-full bg-indigo-400" aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>

          {/* Final Call to Action Band */}
          <div className="mt-14 flex flex-col items-start justify-between gap-6 rounded-2xl border border-indigo-500/30 bg-gradient-to-r from-indigo-500/12 via-violet-500/10 to-sky-500/10 p-6 sm:flex-row sm:items-center sm:p-8">
            <div>
              <h3 className="text-xl font-bold text-white">
                Make every interaction accessible.
              </h3>
              <p className="mt-1.5 max-w-xl text-sm text-slate-300">
                Explore the AccessAble workspace, configure your target assessment, and inspect how
                every audit, repair, and verification flow works end-to-end.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button size="lg" asChild>
                <Link to="/app/assessments/new">
                  Start Free Assessment
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button variant="secondary" size="lg" asChild>
                <Link to="/app/overview">Enter Application</Link>
              </Button>
            </div>
          </div>
        </RevealSection>
      </div>
    </section>
  );
}

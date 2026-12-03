import { Link } from 'react-router-dom';
import { CheckCircle2, Keyboard, ScanLine, ShieldAlert, Terminal } from 'lucide-react';
import { RevealSection } from '@/components/motion/MotionPrimitives';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

const VERIFICATION_GATES = [
  {
    icon: ScanLine,
    title: 'Accessibility Re-Audit (axe-core)',
    detail: 'Verifies that the targeted WCAG violation no longer fires on the patched DOM.',
  },
  {
    icon: Keyboard,
    title: 'Keyboard Interaction Suite',
    detail: 'Asserts Tab/Shift+Tab traversal, Escape dismissal, and visible focus indicators.',
  },
  {
    icon: Terminal,
    title: 'Semantic & Screen Reader Checks',
    detail: 'Confirms expected accessible name, role, and live-region state transitions.',
  },
  {
    icon: ShieldAlert,
    title: 'Functional Regression Guard',
    detail: 'Ensures accessibility attributes never break click handlers, forms, or layout flows.',
  },
];

export function VerificationApprovalSection() {
  return (
    <section id="verification" className="border-b border-slate-800/80 py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <RevealSection className="grid items-center gap-12 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <Badge tone="emerald" className="mb-4">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Verification &amp; Evidence
            </Badge>
            <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Zero fabricated passes. Every fix earns its status.
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-slate-300">
              In AccessAble, a repair cannot be marked resolved simply because code changed. The
              Verification Centre executes real Playwright and axe-core checks against before and
              after states and surfaces full failure evidence if anything regresses.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button variant="secondary" asChild>
                <Link to="/app/verification">View Verification Centre</Link>
              </Button>
              <Button variant="outline" asChild>
                <Link to="/app/reports">Explore Reports &amp; History</Link>
              </Button>
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2 lg:col-span-6">
            {VERIFICATION_GATES.map((gate) => {
              const Icon = gate.icon;
              return (
                <div
                  key={gate.title}
                  className="rounded-xl border border-slate-800/90 bg-[#0B1020]/90 p-5"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <h3 className="mt-3.5 text-sm font-semibold text-slate-100">{gate.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{gate.detail}</p>
                </div>
              );
            })}
          </div>
        </RevealSection>
      </div>
    </section>
  );
}

import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, FlaskConical, Layers, ShieldAlert } from 'lucide-react';
import { LandingFooter } from '@/components/landing/LandingFooter';
import { LandingNavbar } from '@/components/landing/LandingNavbar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

const ACADEMIC_REFERENCES = [
  { name: 'GenA11y (2025)', focus: 'LLM-based accessibility issue detection.' },
  {
    name: 'A11YRepair (ASE 2026)',
    focus: 'LLM-based accessibility repair, coordinated patches, and evaluation of repair side effects.',
  },
  {
    name: 'A11y-Bench (2025)',
    focus: 'Real-world accessibility repair evaluation and limitations of automated patch generation.',
  },
  {
    name: 'A11ySmart (2026)',
    focus: 'Context-aware accessibility explanations and repair assistance.',
  },
  { name: 'CodeA11y (CHI 2025)', focus: 'Developer-facing accessibility assistance.' },
  { name: 'AXNav (CHI 2024)', focus: 'Natural-language-guided accessibility testing.' },
  {
    name: 'A11yLTLNav (2026)',
    focus: 'Temporal-property-based analysis of navigation and interaction failures.',
  },
  { name: 'AccessGuru (2025)', focus: 'Real-world accessibility violation dataset.' },
];

const COMMERCIAL_TOOLS = [
  {
    name: 'BrowserStack Accessibility',
    role: 'Cloud accessibility scanning, assisted testing, and monitoring.',
  },
  {
    name: 'Deque axe DevTools',
    role: 'Deterministic rule engine, guided issue flows, and developer browser/CI tooling.',
  },
  {
    name: 'Silktide',
    role: 'Automated accessibility monitoring, content insights, and governance dashboards.',
  },
];

export function ResearchMethodologyPage() {
  useDocumentTitle('Research & Methodology');

  return (
    <div className="min-h-screen bg-[#060913] text-slate-100">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <LandingNavbar />

      <main id="main-content" tabIndex={-1} className="mx-auto max-w-6xl space-y-14 px-4 py-14 sm:px-6 lg:px-8">
        {/* Header */}
        <section className="space-y-4">
          <Badge tone="indigo">
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Research &amp; Engineering Methodology
          </Badge>
          <h1 className="max-w-3xl text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Grounded in prior accessibility research. Honest about what remains under validation.
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-slate-300 sm:text-base">
            AccessAble builds on established automated rule engines, developer assistance research,
            and interaction testing literature. We explicitly separate proven engineering capabilities
            from our ongoing research hypothesis.
          </p>
        </section>

        {/* Prior Art Acknowledgment */}
        <section className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-7">
            <CardHeader>
              <CardTitle>Investigated Academic Literature</CardTitle>
              <CardDescription>
                Capabilities such as LLM detection, automated patch previews, and guided navigation
                testing already exist in academic literature and are not claimed as novel by
                AccessAble.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-slate-800/80 text-xs">
                {ACADEMIC_REFERENCES.map((item) => (
                  <li key={item.name} className="py-2.5">
                    <span className="font-semibold text-indigo-300">{item.name}:</span>{' '}
                    <span className="text-slate-300">{item.focus}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <div className="space-y-6 lg:col-span-5">
            <Card>
              <CardHeader>
                <CardTitle>Commercial Ecosystem Context</CardTitle>
                <CardDescription>
                  Commercial platforms investigated during problem framing.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {COMMERCIAL_TOOLS.map((tool) => (
                  <div
                    key={tool.name}
                    className="rounded-lg border border-slate-800 bg-[#060913]/80 p-3"
                  >
                    <p className="font-semibold text-slate-100">{tool.name}</p>
                    <p className="mt-1 text-slate-400">{tool.role}</p>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border-amber-500/30 bg-amber-500/10">
              <CardContent className="flex items-start gap-3 p-4 text-xs text-amber-100">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                <p className="leading-relaxed">
                  <strong>Scope discipline:</strong> Automated scans and semantic previews support
                  human engineering review; they do not replace real testing with NVDA, JAWS,
                  VoiceOver, or disabled users.
                </p>
              </CardContent>
            </Card>
          </div>
        </section>

        {/* Candidate Research Direction */}
        <section className="rounded-2xl border border-indigo-500/30 bg-gradient-to-br from-indigo-500/10 via-[#0B1020] to-violet-500/10 p-6 sm:p-8">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="violet">
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              Candidate Research Direction (Under Validation)
            </Badge>
          </div>
          <h2 className="mt-4 text-xl font-bold text-white sm:text-2xl">
            Executable Interaction Contracts for Reliable AI Remediation
          </h2>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-300">
            <strong>Core question:</strong> Can reproducible interaction-level accessibility
            failures—represented as executable interaction contracts—improve the reliability of
            AI-generated accessibility repairs by verifying both the intended behavioural correction
            and the preservation of existing functionality?
          </p>

          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {[
              {
                title: '1. Failure Contract',
                body: 'Captures initial state, keyboard/user action, expected transition, focus target, and accessible announcement.',
              },
              {
                title: '2. Explicit Repair Objective',
                body: 'Grounds Gemini patch generation in observed DOM and interaction failures with mandatory developer diff sign-off.',
              },
              {
                title: '3. Post-Repair Replay',
                body: 'Re-executes project build, axe-core, the interaction contract, and regression checks before marking anything fixed.',
              },
            ].map((step) => (
              <div key={step.title} className="rounded-xl border border-slate-800 bg-[#060913]/85 p-4">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  {step.title}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{step.body}</p>
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild>
              <Link to="/app/assessments/new">
                Open Assessment Workspace
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
            <Button variant="secondary" asChild>
              <Link to="/signin">Sign In to Workspace</Link>
            </Button>
          </div>
        </section>
      </main>

      <LandingFooter />
    </div>
  );
}

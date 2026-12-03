import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  AudioWaveform,
  CheckCircle2,
  Code2,
  GitPullRequest,
  ScanSearch,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { useEffectiveReducedMotion } from '@/components/motion/MotionPrimitives';
import { cn } from '@/lib/utils';

interface PipelineStage {
  id: string;
  step: string;
  label: string;
  engine: string;
  icon: typeof ScanSearch;
  accent: string;
  summary: string;
  codeLabel: string;
  snippet: string[];
  badgeText: string;
}

const PIPELINE_STAGES: PipelineStage[] = [
  {
    id: 'assess',
    step: '01',
    label: 'Deterministic Audit',
    engine: 'Playwright + axe-core',
    icon: ScanSearch,
    accent: 'text-sky-300 border-sky-500/35 bg-sky-500/10',
    summary:
      'Headless Chromium executes deterministic WCAG 2.2 AA rules, focus-order traversal, and DOM evidence capture.',
    codeLabel: 'Stage 01 — Evidence Capture Pattern',
    snippet: [
      'target: URL | Archive (.zip) | GitHub Repo',
      'engine: playwright-chromium + axe-core',
      'output: DOM node selector, WCAG 4.1.2 rule, barrier evidence',
    ],
    badgeText: 'Deterministic Finding',
  },
  {
    id: 'screen-reader',
    step: '02',
    label: 'Screen Reader Intelligence',
    engine: 'Accessibility Tree Inspector',
    icon: AudioWaveform,
    accent: 'text-indigo-300 border-indigo-500/35 bg-indigo-500/10',
    summary:
      'Maps computed accessible names, ARIA roles, landmarks, heading hierarchy, and live-region announcements.',
    codeLabel: 'Stage 02 — Computed Accessibility Node',
    snippet: [
      'role: "button"  |  accessibleName: null (missing)',
      'focusable: true  |  tabIndex: 0  |  landmark: "<main>"',
      'note: semantic preview assists review; verify in NVDA / VoiceOver',
    ],
    badgeText: 'Semantic Inspection',
  },
  {
    id: 'repair',
    step: '03',
    label: 'AI Repair & Approval Gate',
    engine: 'Gemini Remediation + Human Diff',
    icon: Sparkles,
    accent: 'text-violet-300 border-violet-500/35 bg-violet-500/10',
    summary:
      'Generates a candidate patch with human-impact rationale and side-effect notes. Developers approve, reject, or revise.',
    codeLabel: 'Stage 03 — Proposed Patch Pattern',
    snippet: [
      '- <button onClick={onClose}><XIcon /></button>',
      '+ <button type="button" aria-label="Close dialog" onClick={onClose}>',
      '+   <XIcon aria-hidden="true" /></button>',
    ],
    badgeText: 'Awaiting Developer Approval',
  },
  {
    id: 'verify',
    step: '04',
    label: 'Automated Verification',
    engine: 'Re-Audit + Regression Gate',
    icon: ShieldCheck,
    accent: 'text-emerald-300 border-emerald-500/35 bg-emerald-500/10',
    summary:
      'Applies approved patches to an isolated branch and re-runs axe-core, keyboard checks, and functional tests before PR.',
    codeLabel: 'Stage 04 — Verification Gate Policy',
    snippet: [
      'rule: pass status emitted ONLY after real test execution',
      'checks: [axe_core, keyboard_tab_order, semantic_tree, regression]',
      'handoff: open GitHub Pull Request on verified pass',
    ],
    badgeText: 'Gate Enforced',
  },
];

export function HeroPipelineVisual() {
  const [activeIndex, setActiveIndex] = useState(0);
  const reduced = useEffectiveReducedMotion();
  const activeStage = PIPELINE_STAGES[activeIndex];
  const ActiveIcon = activeStage.icon;

  return (
    <div
      aria-label="Interactive architectural preview of the AccessAble workflow"
      className="relative overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0B1020]/95 shadow-[0_24px_80px_-24px_rgba(79,70,229,0.45)]"
    >
      {/* Top window bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-[#060913]/90 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-700" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-slate-700" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-slate-700" aria-hidden="true" />
          <span className="ml-2 font-mono text-[11px] text-slate-400">
            accessable-pipeline.workflow
          </span>
        </div>
        <Badge tone="indigo">Illustrative Workflow Preview</Badge>
      </div>

      {/* Stage selector tabs */}
      <div
        role="tablist"
        aria-label="AccessAble workflow stages"
        className="grid grid-cols-2 gap-1.5 border-b border-slate-800/90 bg-[#0B1020] p-3 sm:grid-cols-4"
      >
        {PIPELINE_STAGES.map((stage, idx) => {
          const Icon = stage.icon;
          const isSelected = idx === activeIndex;
          return (
            <button
              key={stage.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveIndex(idx)}
              className={cn(
                'relative flex flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-indigo-400',
                isSelected
                  ? 'border-indigo-500/50 bg-[#17203A] text-white'
                  : 'border-slate-800/80 bg-[#060913]/60 text-slate-400 hover:border-slate-700 hover:text-slate-200',
              )}
            >
              <div className="flex w-full items-center justify-between">
                <span className="font-mono text-[10px] text-indigo-300">{stage.step}</span>
                <Icon className="h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
              </div>
              <span className="text-xs font-semibold leading-tight">{stage.label}</span>
            </button>
          );
        })}
      </div>

      {/* Stage detail body */}
      <motion.div
        key={activeStage.id}
        initial={reduced ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        role="tabpanel"
        className="space-y-4 p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border',
                activeStage.accent,
              )}
            >
              <ActiveIcon className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-medium text-indigo-300">{activeStage.engine}</p>
              <h3 className="text-base font-semibold text-slate-100">{activeStage.label}</h3>
            </div>
          </div>
          <Badge tone="violet">{activeStage.badgeText}</Badge>
        </div>

        <p className="text-xs leading-relaxed text-slate-300">{activeStage.summary}</p>

        <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#060913]">
          <div className="flex items-center justify-between border-b border-slate-800/90 px-3.5 py-2">
            <span className="flex items-center gap-1.5 font-mono text-[11px] text-slate-400">
              <Code2 className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
              {activeStage.codeLabel}
            </span>
            <span className="font-mono text-[10px] text-slate-500">Conceptual Spec</span>
          </div>
          <div className="space-y-1 p-3.5 font-mono text-xs leading-6">
            {activeStage.snippet.map((line) => (
              <div
                key={line}
                className={cn(
                  'rounded px-2',
                  line.startsWith('- ')
                    ? 'bg-rose-500/10 text-rose-200'
                    : line.startsWith('+ ')
                      ? 'bg-emerald-500/10 text-emerald-200'
                      : 'text-slate-300',
                )}
              >
                {line}
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
            Human-in-the-loop approval required before source changes
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-slate-300">
            <GitPullRequest className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
            Ready for PR workflow
          </span>
        </div>
      </motion.div>
    </div>
  );
}

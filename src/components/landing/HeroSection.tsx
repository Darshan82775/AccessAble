import { Link } from 'react-router-dom';
import { ArrowRight, Compass, ShieldCheck } from 'lucide-react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { HeroPipelineVisual } from './HeroPipelineVisual';
import { useEffectiveReducedMotion } from '@/components/motion/MotionPrimitives';

export function HeroSection() {
  const reduced = useEffectiveReducedMotion();

  return (
    <section className="relative overflow-hidden border-b border-slate-800/80 pt-14 pb-20 sm:pt-20 sm:pb-24">
      {/* Subtle midnight radial ambient glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_70%_50%_at_50%_-10%,rgba(99,102,241,0.22),transparent_70%),radial-gradient(ellipse_45%_40%_at_85%_20%,rgba(56,189,248,0.12),transparent_65%)]"
      />
      <div aria-hidden="true" className="bg-grid-midnight pointer-events-none absolute inset-0 opacity-60" />

      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-10">
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="lg:col-span-6"
          >
            <Badge tone="indigo" className="mb-5">
              <ShieldCheck className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
              AccessAble — Understand Accessibility. Repair with Confidence.
            </Badge>

            <h1 className="text-3xl font-bold tracking-tight text-white sm:text-5xl sm:leading-[1.1]">
              Accessibility isn&apos;t an option.{' '}
              <span className="bg-gradient-to-r from-indigo-300 via-violet-300 to-sky-300 bg-clip-text text-transparent">
                It&apos;s the foundation of the web.
              </span>
            </h1>

            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">
              AccessAble pairs deterministic Playwright and axe-core audits with AI-assisted repair
              proposals, screen-reader tree inspection, developer code-diff approval, and repeatable
              verification—so teams ship inclusive software with engineering proof.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Button size="lg" asChild>
                <Link to="/app/assessments/new">
                  Start Free Assessment
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button variant="secondary" size="lg" asChild>
                <a href="#how-it-works">
                  <Compass className="h-4 w-4 text-sky-300" aria-hidden="true" />
                  Explore How It Works
                </a>
              </Button>
            </div>

            <dl className="mt-10 grid grid-cols-1 gap-4 border-t border-slate-800/80 pt-6 sm:grid-cols-3">
              <div>
                <dt className="text-xs font-medium text-slate-400">Audit Standard</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-100">WCAG 2.1 &amp; 2.2 AA</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-400">Repair Control</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-100">Explicit Diff Approval</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-400">Verification Gate</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-100">Playwright + axe-core</dd>
              </div>
            </dl>
          </motion.div>

          <motion.div
            initial={reduced ? false : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="lg:col-span-6"
          >
            <HeroPipelineVisual />
          </motion.div>
        </div>
      </div>
    </section>
  );
}

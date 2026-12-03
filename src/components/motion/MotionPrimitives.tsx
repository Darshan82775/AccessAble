import { motion, useReducedMotion } from 'framer-motion';
import type { ReactNode } from 'react';
import { useAppState } from '@/state/AppStateContext';
import { cn } from '@/lib/utils';

export function useEffectiveReducedMotion(): boolean {
  const systemReduced = useReducedMotion();
  const { preferences } = useAppState();
  return Boolean(systemReduced || preferences.reducedMotionOverride);
}

export function PageTransition({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduced = useEffectiveReducedMotion();

  if (reduced) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function RevealSection({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduced = useEffectiveReducedMotion();

  if (reduced) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.45, delay, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function InteractiveCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduced = useEffectiveReducedMotion();

  return (
    <motion.div
      whileHover={reduced ? undefined : { y: -2 }}
      transition={{ duration: 0.18 }}
      className={cn(
        'rounded-xl border border-slate-800/90 bg-[#0B1020]/90 transition-colors hover:border-indigo-500/35',
        className,
      )}
    >
      {children}
    </motion.div>
  );
}

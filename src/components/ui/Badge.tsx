import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-wide',
  {
    variants: {
      tone: {
        neutral: 'border-slate-700/80 bg-slate-800/70 text-slate-300',
        indigo: 'border-indigo-500/35 bg-indigo-500/12 text-indigo-200',
        violet: 'border-violet-500/35 bg-violet-500/12 text-violet-200',
        electric: 'border-sky-500/35 bg-sky-500/12 text-sky-200',
        emerald: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-200',
        amber: 'border-amber-500/35 bg-amber-500/12 text-amber-200',
        rose: 'border-rose-500/35 bg-rose-500/12 text-rose-200',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

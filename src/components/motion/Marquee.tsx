import { cn } from '@/lib/utils';

interface MarqueeProps {
  items: string[];
  className?: string;
}

/**
 * Accessible horizontal capability marquee:
 * - Pauses on hover and keyboard focus-within
 * - Disables animation under prefers-reduced-motion
 */
export function Marquee({ items, className }: MarqueeProps) {
  return (
    <div
      className={cn(
        'marquee-container relative overflow-hidden border-y border-slate-800/80 bg-[#0B1020]/70 py-3.5',
        className,
      )}
      aria-label="AccessAble platform capabilities"
    >
      <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-20 bg-gradient-to-r from-[#060913] to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-20 bg-gradient-to-l from-[#060913] to-transparent" />

      <div className="animate-marquee flex w-max items-center gap-8">
        {[0, 1].map((dupIndex) => (
          <ul
            key={dupIndex}
            aria-hidden={dupIndex === 1 || undefined}
            className="flex shrink-0 items-center gap-8"
          >
            {items.map((item) => (
              <li
                key={`${dupIndex}-${item}`}
                className="flex items-center gap-3 text-xs font-medium tracking-wide text-slate-300 whitespace-nowrap"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}

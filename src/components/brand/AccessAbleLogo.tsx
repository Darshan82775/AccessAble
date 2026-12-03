import { cn } from '@/lib/utils';

interface AccessAbleLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  showTagline?: boolean;
  className?: string;
}

export function AccessAbleLogo({
  size = 'md',
  showWordmark = true,
  showTagline = false,
  className,
}: AccessAbleLogoProps) {
  const iconDimensions =
    size === 'sm' ? 'h-7 w-7' : size === 'lg' ? 'h-10 w-10' : 'h-8 w-8';
  const wordmarkSize =
    size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-xl' : 'text-base';

  return (
    <span className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      <svg
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
        className={cn(iconDimensions, 'shrink-0')}
      >
        <defs>
          <linearGradient id="accessable-mark" x1="3" y1="3" x2="33" y2="33" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#8B5CF6" />
            <stop offset="55%" stopColor="#6366F1" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
        </defs>
        <rect
          x="2"
          y="2"
          width="32"
          height="32"
          rx="9"
          fill="#0B1020"
          stroke="url(#accessable-mark)"
          strokeWidth="1.75"
        />
        <path
          d="M18 8.5L10.5 26.5H13.9L15.6 22.2H20.4L22.1 26.5H25.5L18 8.5ZM16.6 19.4L18 15.6L19.4 19.4H16.6Z"
          fill="url(#accessable-mark)"
        />
        <circle cx="18" cy="10.2" r="1.4" fill="#38BDF8" />
      </svg>

      {showWordmark && (
        <span className="flex flex-col leading-none">
          <span className={cn('font-semibold tracking-tight text-slate-100', wordmarkSize)}>
            Access<span className="text-indigo-400">Able</span>
          </span>
          {showTagline && (
            <span className="mt-1 text-[11px] font-normal tracking-wide text-slate-400">
              Make every interaction accessible.
            </span>
          )}
        </span>
      )}
    </span>
  );
}

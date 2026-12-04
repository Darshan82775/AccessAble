import { useId } from 'react';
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
  const uid = useId().replace(/:/g, '');
  const letterGradId = `aa-letter-${uid}`;
  const orbitGradId = `aa-orbit-${uid}`;
  const starGradId = `aa-star-${uid}`;
  const maskId = `aa-mask-${uid}`;

  const iconDimensions =
    size === 'sm' ? 'h-8 w-8' : size === 'lg' ? 'h-11 w-11' : 'h-9 w-9';
  const wordmarkSize =
    size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-2xl' : 'text-lg';
  const starAccentSize =
    size === 'sm' ? 'h-2.5 w-2.5' : size === 'lg' ? 'h-3.5 w-3.5' : 'h-3 w-3';

  return (
    <span className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      <svg
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className={cn(iconDimensions, 'shrink-0 overflow-visible')}
      >
        <defs>
          <linearGradient id={letterGradId} x1="14" y1="8" x2="52" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F0ABFC" />
            <stop offset="30%" stopColor="#C084FC" />
            <stop offset="65%" stopColor="#6366F1" />
            <stop offset="100%" stopColor="#22D3EE" />
          </linearGradient>
          <linearGradient id={orbitGradId} x1="3" y1="47" x2="60" y2="20" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F5D0FE" />
            <stop offset="32%" stopColor="#A855F7" />
            <stop offset="70%" stopColor="#6366F1" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
          <mask id={maskId}>
            <rect width="64" height="64" fill="#FFFFFF" />
            <g transform="rotate(-24 32 34)">
              <path
                d="M 2 36 C 14 44.5, 49 44.5, 60 33.5"
                stroke="#000000"
                strokeWidth="5.8"
                strokeLinecap="round"
                fill="none"
              />
            </g>
          </mask>
        </defs>

        {/* Back orbital loop wrapping cleanly behind upper-right shoulder */}
        <g transform="rotate(-24 32 34)">
          <path
            d="M 10 29 C 20 22.8, 46 22.8, 57.5 29.5 C 59.8 31, 59.5 33.4, 56.6 34.8 C 58.6 32.8, 58 30.8, 54.8 29.4 C 44.5 25.2, 21.5 25.2, 11.2 30.2 Z"
            fill={`url(#${orbitGradId})`}
            opacity="0.92"
          />
        </g>

        {/* Transparent-background orbital A letterform */}
        <path
          mask={`url(#${maskId})`}
          fillRule="evenodd"
          clipRule="evenodd"
          d="M 10 52 C 15.5 39.5, 21.4 24.5, 26.6 13.8 C 28.8 9.2, 35.2 9.2, 37.4 13.8 C 42.6 24.5, 48.5 39.5, 54 52 L 42.8 52 C 40.4 45.6, 36.8 43.2, 32 43.2 C 27.2 43.2, 23.6 45.6, 21.2 52 Z M 32 21.2 L 24.5 37.8 C 29.2 36.4, 34.8 36.4, 39.5 37.8 Z"
          fill={`url(#${letterGradId})`}
        />

        {/* Front sweeping purple-to-cyan orbital crescent */}
        <g transform="rotate(-24 32 34)">
          <path
            d="M 3.8 31.6 C 1.8 40.2, 18 45.5, 36.2 44 C 50.5 42.8, 59.8 37, 59.4 31 C 58.2 35.2, 48.2 39.2, 35.2 39.8 C 19 40.4, 8 36.6, 7.8 31.2 C 7.7 29.5, 9.2 28, 11.8 26.8 C 7.2 28, 4.5 29.5, 3.8 31.6 Z"
            fill={`url(#${orbitGradId})`}
          />
        </g>

        {/* Center 4-point sparkle star: white in dark UI, deep indigo in light UI */}
        <path
          d="M 32 24.8 C 32.4 29.2, 34 30.8, 38.4 31.2 C 34 31.6, 32.4 33.2, 32 37.6 C 31.6 33.2, 30 31.6, 25.6 31.2 C 30 30.8, 31.6 29.2, 32 24.8 Z"
          fill="currentColor"
          className="text-indigo-700 [.dark_&]:text-white"
        />
      </svg>

      {showWordmark && (
        <span className="flex flex-col leading-none">
          <span className="inline-flex items-start gap-0.5">
            <span
              className={cn(
                'font-bold tracking-tight text-slate-900 [.dark_&]:text-white',
                wordmarkSize,
              )}
            >
              Access
              <span className="bg-gradient-to-r from-[#C084FC] via-[#8B5CF6] to-[#38BDF8] bg-clip-text text-transparent">
                Able
              </span>
            </span>
            <svg
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
              className={cn(starAccentSize, '-mt-0.5 shrink-0')}
            >
              <defs>
                <linearGradient id={starGradId} x1="2" y1="2" x2="14" y2="14" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#C084FC" />
                  <stop offset="100%" stopColor="#818CF8" />
                </linearGradient>
              </defs>
              <path
                d="M 8 1 C 8.5 5.8, 10.2 7.5, 15 8 C 10.2 8.5, 8.5 10.2, 8 15 C 7.5 10.2, 5.8 8.5, 1 8 C 5.8 7.5, 7.5 5.8, 8 1 Z"
                fill={`url(#${starGradId})`}
              />
            </svg>
          </span>
          {showTagline && (
            <span className="mt-1 text-[11px] font-normal tracking-wide text-slate-500 [.dark_&]:text-slate-400">
              Make every interaction accessible.
            </span>
          )}
        </span>
      )}
    </span>
  );
}

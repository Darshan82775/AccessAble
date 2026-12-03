import * as React from 'react';
import { cn } from '@/lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, hasError, ...props }, ref) => (
    <input
      ref={ref}
      aria-invalid={hasError || undefined}
      className={cn(
        'h-9 w-full rounded-lg border bg-[#060913]/90 px-3 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-50',
        hasError
          ? 'border-rose-500/60 focus-visible:outline-rose-400'
          : 'border-slate-700/80 hover:border-slate-600',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  hasError?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, hasError, ...props }, ref) => (
    <textarea
      ref={ref}
      aria-invalid={hasError || undefined}
      className={cn(
        'w-full rounded-lg border bg-[#060913]/90 p-3 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-50',
        hasError
          ? 'border-rose-500/60 focus-visible:outline-rose-400'
          : 'border-slate-700/80 hover:border-slate-600',
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = 'Textarea';

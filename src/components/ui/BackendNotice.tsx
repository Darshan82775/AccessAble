import { Link } from 'react-router-dom';
import { RefreshCw, ServerOff, Settings } from 'lucide-react';
import { Button } from './Button';
import { Badge } from './Badge';
import type { ApiErrorPayload } from '@/types/api';

interface BackendNoticeProps {
  title: string;
  description: string;
  integrationTarget: string;
  error?: ApiErrorPayload | null;
  onRetry?: () => void;
}

/**
 * Displays an honest, non-fabricated state whenever backend APIs, database
 * connections, or scanning/AI workers are not yet connected or unreachable.
 */
export function BackendNotice({
  title,
  description,
  integrationTarget,
  error,
  onRetry,
}: BackendNoticeProps) {
  const isUnreachable = error?.code === 'BACKEND_UNREACHABLE' || error?.code === 'SERVER_ERROR';

  return (
    <div
      role="status"
      className="rounded-xl border border-dashed border-slate-700/90 bg-[#0B1020]/70 p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
            <ServerOff className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
              <Badge tone={isUnreachable ? 'rose' : 'amber'}>
                {isUnreachable ? 'Backend Unreachable' : 'Not Connected'}
              </Badge>
            </div>
            <p className="max-w-2xl text-xs leading-relaxed text-slate-400">
              {description}
            </p>
            <p className="text-[11px] text-slate-400">
              <span className="font-medium text-slate-300">Required integration:</span>{' '}
              {integrationTarget}
            </p>
            {error?.details && (
              <p className="font-mono text-[11px] text-slate-400">Detail: {error.details}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {onRetry && (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Check Connection
            </Button>
          )}
          <Button variant="outline" size="sm" asChild>
            <Link to="/app/settings">
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              Integration Settings
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Clock, LockKeyhole, MailCheck, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { useResendConfirmation } from '@/hooks/useResendConfirmation';
import { maskEmail } from '@/lib/authUtils';

interface EmailConfirmationPanelProps {
  email: string;
  onUseDifferentEmail?: () => void;
}

export function EmailConfirmationPanel({
  email,
  onUseDifferentEmail,
}: EmailConfirmationPanelProps) {
  const { resending, cooldownSeconds, successMessage, errorMessage, triggerResend } =
    useResendConfirmation(email);

  const maskedEmail = maskEmail(email);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <MailCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            Confirm your email address
          </CardTitle>
          <Badge tone="amber">Verification Required</Badge>
        </div>
        <CardDescription>
          Complete email verification before signing in to your AccessAble workspace.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          role="status"
          className="rounded-lg border border-indigo-500/35 bg-indigo-500/10 p-3.5 text-xs text-slate-200 space-y-2"
        >
          <p className="font-medium text-white">
            A confirmation email has been sent to{' '}
            <span className="font-mono text-indigo-200">{maskedEmail}</span>.
          </p>
          <p className="leading-relaxed text-slate-300">
            Open the message from AccessAble and click the verification link to activate your
            account. If you do not see it within a minute, check your spam or junk folder.
          </p>
        </div>

        {successMessage && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{successMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="space-y-2.5 pt-1">
          <Button
            type="button"
            variant="secondary"
            className="w-full"
            loading={resending}
            disabled={resending || cooldownSeconds > 0}
            onClick={() => void triggerResend(email)}
          >
            {cooldownSeconds > 0 ? (
              <>
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                Resend available in {cooldownSeconds}s
              </>
            ) : (
              <>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Resend Confirmation Email
              </>
            )}
          </Button>

          <Button className="w-full" asChild>
            <Link to="/signin" state={{ fromConfirmation: true }}>
              <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
              Return to Sign In
            </Link>
          </Button>
        </div>

        {onUseDifferentEmail && (
          <div className="border-t border-slate-800 pt-4 text-center">
            <button
              type="button"
              onClick={onUseDifferentEmail}
              className="text-xs font-medium text-slate-400 transition-colors hover:text-indigo-300"
            >
              Entered the wrong email? Register with a different address
            </button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

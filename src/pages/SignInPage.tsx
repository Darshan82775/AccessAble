import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  LockKeyhole,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { AccessAbleLogo } from '@/components/brand/AccessAbleLogo';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useResendConfirmation } from '@/hooks/useResendConfirmation';
import { useToast } from '@/hooks/useToast';
import { useAuth } from '@/state/AuthContext';

interface SignInLocationState {
  from?: string;
  fromConfirmation?: boolean;
  verifiedManualSignIn?: boolean;
  verificationRequired?: boolean;
  statusMessage?: string;
}

export function SignInPage() {
  useDocumentTitle('Sign In');
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = (location.state as SignInLocationState | null) ?? null;

  const { signIn, resetPasswordForEmail, isConfigured, isAuthenticated } = useAuth();
  const { pushToast } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showResendPrompt, setShowResendPrompt] = useState(Boolean(locationState?.verificationRequired));
  const [resetMode, setResetMode] = useState(false);
  const [resetSentMessage, setResetSentMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const {
    resending,
    cooldownSeconds,
    successMessage: resendSuccess,
    errorMessage: resendError,
    triggerResend,
    clearMessages: clearResendMessages,
  } = useResendConfirmation(email.trim());

  const destination =
    locationState?.from && locationState.from.startsWith('/app')
      ? locationState.from
      : '/app/overview';

  useEffect(() => {
    if (isAuthenticated) {
      navigate(destination, { replace: true });
    }
  }, [isAuthenticated, destination, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setResetSentMessage(null);
    clearResendMessages();

    const trimmedEmail = email.trim();
    if (resetMode) {
      if (!trimmedEmail || !trimmedEmail.includes('@')) {
        setError('Enter your account email address to receive a password reset link.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await resetPasswordForEmail(trimmedEmail);
        if (!res.ok) {
          setError(res.error ?? 'Could not send password reset email.');
          return;
        }
        setResetSentMessage(
          'If an account exists for that email address, a password reset link has been sent.',
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!trimmedEmail || !password) {
      setError('Enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await signIn(trimmedEmail, password);
      if (!result.ok) {
        setError(result.error ?? 'Sign in failed.');
        if (result.isUnconfirmedEmail) {
          setShowResendPrompt(true);
        }
        return;
      }
      pushToast({
        title: 'Signed in',
        description: 'Welcome back to AccessAble.',
        variant: 'success',
      });
      navigate(destination, { replace: true });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#060913] px-4 py-12 text-slate-100">
      <div className="mx-auto w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <Link to="/" aria-label="Return to AccessAble landing page">
            <AccessAbleLogo size="lg" />
          </Link>
          <p className="mt-2 text-xs text-slate-400">
            Understand Accessibility. Repair with Confidence.
          </p>
        </div>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">
                {resetMode ? 'Reset your password' : 'Sign in to AccessAble'}
              </CardTitle>
              <Badge tone={isConfigured ? 'emerald' : 'amber'}>
                {isConfigured ? 'Auth Ready' : 'Auth Not Configured'}
              </Badge>
            </div>
            <CardDescription>
              {resetMode
                ? 'Request a secure Supabase password recovery link.'
                : 'Access your saved accessibility assessments, repair diffs, and verification logs.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!isConfigured && (
              <div
                role="status"
                className="mb-4 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100"
              >
                <p className="font-semibold">Authentication provider not configured</p>
                <p className="mt-1 leading-relaxed text-amber-200/90">
                  Set <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
                  <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> to enable real user
                  sign-in. You can still inspect the workspace shell directly.
                </p>
              </div>
            )}

            {(locationState?.verifiedManualSignIn || locationState?.statusMessage) && (
              <div
                role="status"
                className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {locationState.statusMessage ??
                    'Your email confirmation link was processed. Sign in below to open your workspace.'}
                </span>
              </div>
            )}

            {locationState?.verificationRequired && (
              <div
                role="status"
                className="mb-4 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100"
              >
                Email confirmation is required before accessing workspace routes. Confirm your email
                address or resend the verification link below.
              </div>
            )}

            {locationState?.fromConfirmation && (
              <div
                role="status"
                className="mb-4 rounded-lg border border-indigo-500/35 bg-indigo-500/10 p-3 text-xs text-indigo-100"
              >
                Once you click the confirmation link in your email, sign in below to continue.
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div>
                <label htmlFor="signin-email" className="block text-xs font-medium text-slate-200">
                  Email Address
                </label>
                <Input
                  id="signin-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="engineer@company.com"
                  className="mt-1.5"
                />
              </div>

              {!resetMode && (
                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="signin-password" className="block text-xs font-medium text-slate-200">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setResetMode(true);
                        setError(null);
                        setShowResendPrompt(false);
                      }}
                      className="text-[11px] font-medium text-indigo-300 hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <Input
                    id="signin-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="mt-1.5"
                  />
                </div>
              )}

              {resetSentMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{resetSentMessage}</span>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <Button type="submit" loading={submitting} disabled={submitting} className="w-full">
                {resetMode ? (
                  <>
                    <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                    Send Reset Link
                  </>
                ) : (
                  <>
                    <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
                    Sign In
                  </>
                )}
              </Button>
            </form>

            {showResendPrompt && !resetMode && (
              <div className="mt-4 space-y-2.5 rounded-lg border border-slate-800 bg-[#060913]/80 p-3 text-xs">
                <p className="font-medium text-slate-200">
                  Need another confirmation email?
                </p>
                {resendSuccess && (
                  <p role="status" className="text-emerald-300">
                    {resendSuccess}
                  </p>
                )}
                {resendError && (
                  <p role="alert" className="text-rose-300">
                    {resendError}
                  </p>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  loading={resending}
                  disabled={resending || cooldownSeconds > 0}
                  onClick={() => void triggerResend(email.trim())}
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
              </div>
            )}

            <div className="mt-5 flex flex-col gap-2 border-t border-slate-800 pt-4 text-center text-xs text-slate-400">
              {resetMode ? (
                <button
                  type="button"
                  onClick={() => {
                    setResetMode(false);
                    setError(null);
                    setResetSentMessage(null);
                  }}
                  className="font-medium text-indigo-300 hover:underline"
                >
                  Back to Sign In
                </button>
              ) : (
                <p>
                  Need an account?{' '}
                  <Link to="/signup" className="font-medium text-indigo-300 hover:underline">
                    Create one
                  </Link>
                </p>
              )}
              {!isConfigured && (
                <Link
                  to="/app/overview"
                  className="inline-flex items-center justify-center gap-1 text-slate-300 hover:text-white"
                >
                  Inspect Workspace Shell <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </Link>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

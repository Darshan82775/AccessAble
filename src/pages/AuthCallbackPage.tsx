import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { EmailOtpType } from '@supabase/supabase-js';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  KeyRound,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { AccessAbleLogo } from '@/components/brand/AccessAbleLogo';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useResendConfirmation } from '@/hooks/useResendConfirmation';
import { useToast } from '@/hooks/useToast';
import { formatAuthError, isUserEmailVerified, type NormalizedAuthError } from '@/lib/authUtils';
import { getSupabaseClient } from '@/lib/supabaseClient';

type CallbackOutcome =
  | { status: 'verified_session' }
  | { status: 'verified_manual_signin'; message: string }
  | { status: 'recovery_ready' }
  | { status: 'no_token' }
  | { status: 'error'; error: NormalizedAuthError };

let cachedFlight: {
  key: string;
  createdAt: number;
  promise: Promise<CallbackOutcome>;
} | null = null;

function scrubCallbackUrl() {
  if (typeof window !== 'undefined' && (window.location.search || window.location.hash)) {
    window.history.replaceState(window.history.state, '', '/auth/callback');
  }
}

async function resolveAuthCallbackOnce(rawSearch: string, rawHash: string): Promise<CallbackOutcome> {
  const key = `${rawSearch}|${rawHash}`;
  const now = Date.now();

  if (cachedFlight) {
    if (key !== '|' && cachedFlight.key === key) {
      return cachedFlight.promise;
    }
    if (key === '|' && now - cachedFlight.createdAt < 4000) {
      return cachedFlight.promise;
    }
  }

  const run = async (): Promise<CallbackOutcome> => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        status: 'error',
        error: formatAuthError('Supabase Authentication is not configured.'),
      };
    }

    const searchParams = new URLSearchParams(rawSearch.startsWith('?') ? rawSearch.slice(1) : rawSearch);
    const hashParams = new URLSearchParams(rawHash.startsWith('#') ? rawHash.slice(1) : rawHash);

    const errorParam = searchParams.get('error') || hashParams.get('error');
    const errorCode = searchParams.get('error_code') || hashParams.get('error_code');
    const errorDesc = searchParams.get('error_description') || hashParams.get('error_description');
    const code = searchParams.get('code');
    const tokenHash = searchParams.get('token_hash');
    const otpType = (searchParams.get('type') || hashParams.get('type') || 'signup') as EmailOtpType;
    const accessToken = hashParams.get('access_token');
    const refreshToken = hashParams.get('refresh_token');

    // Immediately remove any codes, hashes, or tokens from URL bar/history
    scrubCallbackUrl();

    if (errorParam || errorCode || errorDesc) {
      return {
        status: 'error',
        error: formatAuthError({
          message: errorDesc ?? undefined,
          code: errorCode ?? errorParam ?? undefined,
        }),
      };
    }

    if (otpType === 'recovery') {
      if (code) {
        const { data: sessionRes } = await supabase.auth.getSession();
        if (!sessionRes.session) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) {
            return { status: 'error', error: formatAuthError(error) };
          }
        }
      } else if (tokenHash) {
        const { error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: 'recovery',
        });
        if (error) {
          return { status: 'error', error: formatAuthError(error) };
        }
      } else if (accessToken && refreshToken) {
        const { data: sessionRes } = await supabase.auth.getSession();
        if (!sessionRes.session) {
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (error) {
            return { status: 'error', error: formatAuthError(error) };
          }
        }
      }
      const { data: check } = await supabase.auth.getSession();
      if (check.session) {
        return { status: 'recovery_ready' };
      }
      return {
        status: 'error',
        error: formatAuthError('Password recovery link is invalid or has expired.'),
      };
    }

    if (code) {
      // Wait for GoTrue initialize() which may have already exchanged the PKCE code cleanly
      const { data: existing } = await supabase.auth.getSession();
      if (existing.session?.user) {
        if (isUserEmailVerified(existing.session.user)) {
          return { status: 'verified_session' };
        }
        return {
          status: 'verified_manual_signin',
          message:
            'Your email confirmation was processed. Please sign in manually to continue to your workspace.',
        };
      }

      const { data: exchanged, error: exchangeErr } = await supabase.auth.exchangeCodeForSession(code);
      if (!exchangeErr && exchanged.session?.user) {
        if (isUserEmailVerified(exchanged.session.user)) {
          return { status: 'verified_session' };
        }
        return {
          status: 'verified_manual_signin',
          message:
            'Your confirmation link succeeded, but no verified session was established automatically. Sign in below to continue.',
        };
      }

      if (exchangeErr) {
        const normalized = formatAuthError(exchangeErr);
        if (normalized.isPkceVerifierMissing) {
          return {
            status: 'verified_manual_signin',
            message: normalized.message,
          };
        }
        return { status: 'error', error: normalized };
      }
    }

    if (tokenHash) {
      const { data, error } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: otpType,
      });
      if (error) {
        return { status: 'error', error: formatAuthError(error) };
      }
      if (data.session?.user && isUserEmailVerified(data.session.user)) {
        return { status: 'verified_session' };
      }
      return {
        status: 'verified_manual_signin',
        message: 'Your email has been verified. Sign in below to access your AccessAble workspace.',
      };
    }

    if (accessToken && refreshToken) {
      const { data: existing } = await supabase.auth.getSession();
      if (existing.session?.user && isUserEmailVerified(existing.session.user)) {
        return { status: 'verified_session' };
      }
      const { data, error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      if (error) {
        return { status: 'error', error: formatAuthError(error) };
      }
      if (data.session?.user && isUserEmailVerified(data.session.user)) {
        return { status: 'verified_session' };
      }
      return {
        status: 'verified_manual_signin',
        message: 'Your email verification succeeded. Please sign in below to continue.',
      };
    }

    // No params (e.g., direct visit or page refresh after callback completed)
    const { data: fallbackSession } = await supabase.auth.getSession();
    if (fallbackSession.session?.user && isUserEmailVerified(fallbackSession.session.user)) {
      return { status: 'verified_session' };
    }
    return { status: 'no_token' };
  };

  const promise = run();
  cachedFlight = { key, createdAt: now, promise };
  return promise;
}

export function AuthCallbackPage() {
  useDocumentTitle('Email Confirmation');
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [outcome, setOutcome] = useState<CallbackOutcome | null>(null);
  const [resendEmailInput, setResendEmailInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const {
    resending,
    cooldownSeconds,
    successMessage: resendSuccess,
    errorMessage: resendError,
    triggerResend,
  } = useResendConfirmation(resendEmailInput);

  useEffect(() => {
    let active = true;
    let redirectTimer: number | undefined;
    const rawSearch = window.location.search;
    const rawHash = window.location.hash;

    void resolveAuthCallbackOnce(rawSearch, rawHash).then((res) => {
      if (!active) return;
      setOutcome(res);
      setLoading(false);

      if (res.status === 'verified_session') {
        pushToast({
          title: 'Email verified',
          description: 'Your account is confirmed. Opening your workspace.',
          variant: 'success',
        });
        redirectTimer = window.setTimeout(() => {
          navigate('/app/overview', { replace: true });
        }, 900);
      }
    });

    return () => {
      active = false;
      if (redirectTimer !== undefined) {
        window.clearTimeout(redirectTimer);
      }
    };
  }, [navigate, pushToast]);

  const handlePasswordUpdate = async (e: FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    if (newPassword.length < 8) {
      setPasswordError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match.');
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setPasswordError('Supabase Authentication is not configured.');
      return;
    }

    setUpdatingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setPasswordError(formatAuthError(error).message);
        return;
      }
      pushToast({
        title: 'Password updated',
        description: 'Your password has been updated.',
        variant: 'success',
      });
      navigate('/app/overview', { replace: true });
    } finally {
      setUpdatingPassword(false);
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
            Account Verification &amp; Session Security
          </p>
        </div>

        <Card>
          {loading ? (
            <>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">Verifying your confirmation link</CardTitle>
                  <Badge tone="electric">Processing</Badge>
                </div>
                <CardDescription>
                  Validating your Supabase verification token cleanly and establishing your session.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-9 w-2/3" />
              </CardContent>
            </>
          ) : outcome?.status === 'verified_session' ? (
            <>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                    Email verified
                  </CardTitle>
                  <Badge tone="emerald">Authenticated</Badge>
                </div>
                <CardDescription>
                  Your account is verified and your session is active.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Redirecting to your AccessAble workspace overview...</span>
                </div>
                <Button className="w-full" asChild>
                  <Link to="/app/overview" replace>
                    Continue to Workspace
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </CardContent>
            </>
          ) : outcome?.status === 'verified_manual_signin' ? (
            <>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                    Verification Complete — Sign In
                  </CardTitle>
                  <Badge tone="emerald">Email Verified</Badge>
                </div>
                <CardDescription>
                  Manual sign-in is required to establish a session in this browser.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div
                  role="status"
                  className="rounded-lg border border-indigo-500/35 bg-indigo-500/10 p-3 text-xs leading-relaxed text-indigo-100"
                >
                  {outcome.message}
                </div>
                <Button className="w-full" asChild>
                  <Link
                    to="/signin"
                    state={{
                      verifiedManualSignIn: true,
                      statusMessage:
                        'Email confirmation completed. Sign in with your email and password to access your workspace.',
                    }}
                  >
                    <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
                    Continue to Sign In
                  </Link>
                </Button>
              </CardContent>
            </>
          ) : outcome?.status === 'recovery_ready' ? (
            <>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <KeyRound className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                    Choose a new password
                  </CardTitle>
                  <Badge tone="electric">Recovery Active</Badge>
                </div>
                <CardDescription>
                  Set a new password for your AccessAble account.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handlePasswordUpdate} noValidate className="space-y-4">
                  <div>
                    <label htmlFor="recovery-password" className="block text-xs font-medium text-slate-200">
                      New Password (minimum 8 characters)
                    </label>
                    <Input
                      id="recovery-password"
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••"
                      className="mt-1.5"
                    />
                  </div>
                  <div>
                    <label htmlFor="recovery-confirm" className="block text-xs font-medium text-slate-200">
                      Confirm Password
                    </label>
                    <Input
                      id="recovery-confirm"
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      className="mt-1.5"
                    />
                  </div>
                  {passwordError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{passwordError}</span>
                    </div>
                  )}
                  <Button type="submit" loading={updatingPassword} className="w-full">
                    Update Password
                  </Button>
                </form>
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <AlertCircle className="h-4 w-4 text-rose-400" aria-hidden="true" />
                    {outcome?.status === 'no_token'
                      ? 'No verification link detected'
                      : 'Confirmation link could not be verified'}
                  </CardTitle>
                  <Badge tone={outcome?.status === 'no_token' ? 'amber' : 'rose'}>
                    {outcome?.status === 'no_token' ? 'Missing Token' : 'Link Invalid or Expired'}
                  </Badge>
                </div>
                <CardDescription>
                  {outcome?.status === 'no_token'
                    ? 'Open the confirmation link directly from your email, or sign in if you already confirmed.'
                    : 'This verification link may have expired or already been used.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {outcome?.status === 'error' && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs leading-relaxed text-rose-200"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{outcome.error.message}</span>
                  </div>
                )}

                <div className="space-y-2.5 rounded-lg border border-slate-800 bg-[#060913]/80 p-3.5 text-xs">
                  <label htmlFor="callback-resend-email" className="block font-medium text-slate-200">
                    Request a fresh confirmation email
                  </label>
                  <Input
                    id="callback-resend-email"
                    type="email"
                    autoComplete="email"
                    value={resendEmailInput}
                    onChange={(e) => setResendEmailInput(e.target.value)}
                    placeholder="Enter the email you registered with"
                  />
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
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    loading={resending}
                    disabled={resending || cooldownSeconds > 0}
                    onClick={() => void triggerResend(resendEmailInput)}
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

                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button className="flex-1" asChild>
                    <Link to="/signin">
                      <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
                      Go to Sign In
                    </Link>
                  </Button>
                  <Button variant="outline" className="flex-1" asChild>
                    <Link to="/signup">Create Account</Link>
                  </Button>
                </div>
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

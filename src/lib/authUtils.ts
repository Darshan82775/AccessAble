import type { User } from '@supabase/supabase-js';

export function isUserEmailVerified(user: User | null | undefined): boolean {
  if (!user) return false;
  return Boolean(user.email_confirmed_at || user.confirmed_at);
}

/**
 * Masks an email address cleanly for confirmation screens without exposing full PII.
 * Example: "darshan.r@example.com" -> "da***@example.com"
 */
export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) return '***';

  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex);
  const visibleCount = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, visibleCount)}***${domain}`;
}

export function getEmailCallbackUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/auth/callback`;
  }
  return '/auth/callback';
}

export interface NormalizedAuthError {
  message: string;
  isRateLimited: boolean;
  retryAfterSeconds?: number;
  isUnconfirmedEmail: boolean;
  isAlreadyRegistered: boolean;
  isExpiredOrUsedLink: boolean;
  isPkceVerifierMissing: boolean;
}

export function formatAuthError(
  rawError: { message?: string; code?: string; status?: number } | string | null | undefined,
): NormalizedAuthError {
  const rawMessage =
    typeof rawError === 'string'
      ? rawError
      : typeof rawError?.message === 'string'
        ? rawError.message
        : '';
  const rawCode = typeof rawError === 'object' && rawError ? String(rawError.code ?? '') : '';
  const status = typeof rawError === 'object' && rawError ? rawError.status : undefined;

  const lower = `${rawCode} ${rawMessage}`.toLowerCase();

  const waitMatch = /after\s+(\d+)\s+second/i.exec(rawMessage);
  const retryAfterSeconds = waitMatch ? Math.max(1, Number(waitMatch[1])) : undefined;

  const isRateLimited =
    status === 429 ||
    lower.includes('rate limit') ||
    lower.includes('over_email_send_rate_limit') ||
    lower.includes('too many requests') ||
    lower.includes('only request this after');

  const isUnconfirmedEmail =
    lower.includes('email_not_confirmed') || lower.includes('email not confirmed');

  const isAlreadyRegistered =
    lower.includes('user_already_exists') ||
    lower.includes('user already registered') ||
    lower.includes('already been registered');

  const isPkceVerifierMissing =
    lower.includes('code verifier') ||
    lower.includes('bad_code_verifier') ||
    lower.includes('pkce_code_verifier_not_found');

  const isExpiredOrUsedLink =
    lower.includes('otp_expired') ||
    lower.includes('flow_state_expired') ||
    lower.includes('flow_state_not_found') ||
    lower.includes('bad_oauth_callback') ||
    lower.includes('invalid grant') ||
    lower.includes('token has expired') ||
    lower.includes('expired') ||
    lower.includes('already been used') ||
    lower.includes('invalid or has expired');

  if (isRateLimited) {
    return {
      message: retryAfterSeconds
        ? `Too many verification email requests. Please wait ${retryAfterSeconds} seconds before trying again.`
        : 'Email sending rate limit reached. Please wait a minute before requesting another email.',
      isRateLimited: true,
      retryAfterSeconds: retryAfterSeconds ?? 60,
      isUnconfirmedEmail,
      isAlreadyRegistered,
      isExpiredOrUsedLink,
      isPkceVerifierMissing,
    };
  }

  if (isUnconfirmedEmail) {
    return {
      message:
        'Your email address has not been confirmed yet. Open the confirmation link in your inbox or resend a fresh verification email below.',
      isRateLimited: false,
      isUnconfirmedEmail: true,
      isAlreadyRegistered,
      isExpiredOrUsedLink,
      isPkceVerifierMissing,
    };
  }

  if (isAlreadyRegistered) {
    return {
      message:
        'An account with this email address is already registered. Sign in with your password or request a password reset.',
      isRateLimited: false,
      isUnconfirmedEmail,
      isAlreadyRegistered: true,
      isExpiredOrUsedLink,
      isPkceVerifierMissing,
    };
  }

  if (isPkceVerifierMissing) {
    return {
      message:
        'This confirmation link was opened in a different browser context from where signup started, so an automatic session could not be established. If your email was verified, sign in manually with your email and password.',
      isRateLimited: false,
      isUnconfirmedEmail,
      isAlreadyRegistered,
      isExpiredOrUsedLink,
      isPkceVerifierMissing: true,
    };
  }

  if (isExpiredOrUsedLink) {
    return {
      message:
        'This confirmation link has expired, is invalid, or has already been used. If you already confirmed your email, sign in below; otherwise request a new confirmation email.',
      isRateLimited: false,
      isUnconfirmedEmail,
      isAlreadyRegistered,
      isExpiredOrUsedLink: true,
      isPkceVerifierMissing,
    };
  }

  return {
    message: rawMessage || 'Authentication request could not be completed. Please try again.',
    isRateLimited: false,
    isUnconfirmedEmail: false,
    isAlreadyRegistered: false,
    isExpiredOrUsedLink: false,
    isPkceVerifierMissing: false,
  };
}

const RESEND_COOLDOWN_PREFIX = 'accessable.auth.resendUntil:';
export const DEFAULT_RESEND_COOLDOWN_SECONDS = 60;

function normalizeEmailKey(email: string): string {
  return email.trim().toLowerCase();
}

export function getResendCooldownRemaining(email: string): number {
  if (typeof window === 'undefined' || !email.trim()) return 0;
  try {
    const raw = window.sessionStorage.getItem(`${RESEND_COOLDOWN_PREFIX}${normalizeEmailKey(email)}`);
    if (!raw) return 0;
    const untilMs = Number(raw);
    if (!Number.isFinite(untilMs)) return 0;
    const remainingSec = Math.ceil((untilMs - Date.now()) / 1000);
    return remainingSec > 0 ? remainingSec : 0;
  } catch {
    return 0;
  }
}

export function setResendCooldown(email: string, seconds = DEFAULT_RESEND_COOLDOWN_SECONDS): number {
  const safeSeconds = Math.max(1, Math.round(seconds));
  if (typeof window !== 'undefined' && email.trim()) {
    try {
      const untilMs = Date.now() + safeSeconds * 1000;
      window.sessionStorage.setItem(
        `${RESEND_COOLDOWN_PREFIX}${normalizeEmailKey(email)}`,
        String(untilMs),
      );
    } catch {
      // Ignore storage quota errors
    }
  }
  return safeSeconds;
}

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { User } from '@supabase/supabase-js';
import { isSupabaseAuthConfigured } from '@/config/env';
import { formatAuthError, getEmailCallbackUrl, isUserEmailVerified } from '@/lib/authUtils';
import { getSupabaseClient } from '@/lib/supabaseClient';

export interface AuthUserProfile {
  id: string;
  email: string;
  displayName: string;
  role: string;
  emailConfirmed: boolean;
}

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  isRateLimited?: boolean;
  retryAfterSeconds?: number;
  isUnconfirmedEmail?: boolean;
  alreadyRegistered?: boolean;
  requiresEmailConfirmation?: boolean;
}

export interface AuthContextValue {
  isConfigured: boolean;
  isAuthenticated: boolean;
  emailConfirmed: boolean;
  unverifiedUserEmail: string | null;
  loading: boolean;
  user: AuthUserProfile | null;
  statusLabel: string;
  signIn: (email: string, password: string) => Promise<AuthActionResult>;
  signUp: (email: string, password: string, displayName: string) => Promise<AuthActionResult>;
  resendConfirmation: (email: string) => Promise<AuthActionResult>;
  resetPasswordForEmail: (email: string) => Promise<AuthActionResult>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapSupabaseUser(user: User | null): AuthUserProfile | null {
  if (!user) return null;
  const emailConfirmed = isUserEmailVerified(user);
  const metaName =
    typeof user.user_metadata?.display_name === 'string'
      ? user.user_metadata.display_name
      : undefined;
  return {
    id: user.id,
    email: user.email ?? '',
    displayName: metaName || user.email?.split('@')[0] || 'Developer',
    role: 'developer',
    emailConfirmed,
  };
}

/**
 * Supabase Authentication integration.
 * Never fabricates an authenticated session when Supabase is not configured
 * or when email confirmation is pending.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const isConfigured = isSupabaseAuthConfigured();
  const [verifiedUser, setVerifiedUser] = useState<AuthUserProfile | null>(null);
  const [unverifiedUserEmail, setUnverifiedUserEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(isConfigured);

  const applySessionUser = useCallback((rawUser: User | null) => {
    if (!rawUser) {
      setVerifiedUser(null);
      setUnverifiedUserEmail(null);
      return;
    }
    if (!isUserEmailVerified(rawUser)) {
      setVerifiedUser(null);
      setUnverifiedUserEmail(rawUser.email ?? null);
      return;
    }
    setVerifiedUser(mapSupabaseUser(rawUser));
    setUnverifiedUserEmail(null);
  }, []);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      applySessionUser(data.session?.user ?? null);
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      applySessionUser(session?.user ?? null);
      setLoading(false);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [applySessionUser]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<AuthActionResult> => {
      const supabase = getSupabaseClient();
      if (!supabase) {
        return {
          ok: false,
          error:
            'Supabase Authentication is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
        };
      }
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        const normalized = formatAuthError(error);
        return {
          ok: false,
          error: normalized.message,
          isUnconfirmedEmail: normalized.isUnconfirmedEmail,
          isRateLimited: normalized.isRateLimited,
          retryAfterSeconds: normalized.retryAfterSeconds,
        };
      }
      if (!data.session || !isUserEmailVerified(data.user)) {
        // Prevent unconfirmed session state from unlocking protected routes
        await supabase.auth.signOut().catch(() => undefined);
        setUnverifiedUserEmail(data.user?.email ?? email);
        return {
          ok: false,
          isUnconfirmedEmail: true,
          error:
            'Your email address has not been confirmed yet. Open the confirmation link in your inbox or resend a fresh verification email.',
        };
      }
      applySessionUser(data.user);
      return { ok: true };
    },
    [applySessionUser],
  );

  const signUp = useCallback(
    async (email: string, password: string, displayName: string): Promise<AuthActionResult> => {
      const supabase = getSupabaseClient();
      if (!supabase) {
        return {
          ok: false,
          error:
            'Supabase Authentication is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
        };
      }
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: getEmailCallbackUrl(),
          data: { display_name: displayName },
        },
      });
      if (error) {
        const normalized = formatAuthError(error);
        return {
          ok: false,
          error: normalized.message,
          isRateLimited: normalized.isRateLimited,
          retryAfterSeconds: normalized.retryAfterSeconds,
          alreadyRegistered: normalized.isAlreadyRegistered,
        };
      }

      // Supabase returns empty identities when email enumeration protection hides an existing confirmed account
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        return {
          ok: false,
          alreadyRegistered: true,
          error:
            'An account with this email address already exists. Sign in with your password or reset your password if needed.',
        };
      }

      if (data.session && isUserEmailVerified(data.user)) {
        applySessionUser(data.user);
        return { ok: true, requiresEmailConfirmation: false };
      }

      setUnverifiedUserEmail(email);
      return {
        ok: true,
        requiresEmailConfirmation: true,
      };
    },
    [applySessionUser],
  );

  const resendConfirmation = useCallback(async (email: string): Promise<AuthActionResult> => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        ok: false,
        error:
          'Supabase Authentication is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
      };
    }
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      options: {
        emailRedirectTo: getEmailCallbackUrl(),
      },
    });
    if (error) {
      const normalized = formatAuthError(error);
      return {
        ok: false,
        error: normalized.message,
        isRateLimited: normalized.isRateLimited,
        retryAfterSeconds: normalized.retryAfterSeconds,
      };
    }
    return { ok: true };
  }, []);

  const resetPasswordForEmail = useCallback(async (email: string): Promise<AuthActionResult> => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        ok: false,
        error:
          'Supabase Authentication is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
      };
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: getEmailCallbackUrl(),
    });
    if (error) {
      const normalized = formatAuthError(error);
      return {
        ok: false,
        error: normalized.message,
        isRateLimited: normalized.isRateLimited,
        retryAfterSeconds: normalized.retryAfterSeconds,
      };
    }
    return { ok: true };
  }, []);

  const signOut = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setVerifiedUser(null);
    setUnverifiedUserEmail(null);
  }, []);

  const emailConfirmed = Boolean(verifiedUser?.emailConfirmed);

  const value = useMemo<AuthContextValue>(
    () => ({
      isConfigured,
      isAuthenticated: Boolean(verifiedUser && emailConfirmed),
      emailConfirmed,
      unverifiedUserEmail,
      loading,
      user: verifiedUser,
      statusLabel: isConfigured
        ? verifiedUser && emailConfirmed
          ? 'Authenticated'
          : unverifiedUserEmail
            ? 'Email verification pending'
            : 'Sign-in required'
        : 'Auth provider not configured',
      signIn,
      signUp,
      resendConfirmation,
      resetPasswordForEmail,
      signOut,
    }),
    [
      isConfigured,
      verifiedUser,
      emailConfirmed,
      unverifiedUserEmail,
      loading,
      signIn,
      signUp,
      resendConfirmation,
      resetPasswordForEmail,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}

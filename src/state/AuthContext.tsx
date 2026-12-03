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
import { getSupabaseClient } from '@/lib/supabaseClient';

export interface AuthUserProfile {
  id: string;
  email: string;
  displayName: string;
  role: string;
}

export interface AuthActionResult {
  ok: boolean;
  error?: string;
}

export interface AuthContextValue {
  isConfigured: boolean;
  isAuthenticated: boolean;
  loading: boolean;
  user: AuthUserProfile | null;
  statusLabel: string;
  signIn: (email: string, password: string) => Promise<AuthActionResult>;
  signUp: (email: string, password: string, displayName: string) => Promise<AuthActionResult>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapSupabaseUser(user: User | null): AuthUserProfile | null {
  if (!user) return null;
  const metaName =
    typeof user.user_metadata?.display_name === 'string'
      ? user.user_metadata.display_name
      : undefined;
  return {
    id: user.id,
    email: user.email ?? '',
    displayName: metaName || user.email?.split('@')[0] || 'Developer',
    role: 'developer',
  };
}

/**
 * Supabase Authentication integration.
 * Never fabricates an authenticated session when Supabase is not configured.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const isConfigured = isSupabaseAuthConfigured();
  const [user, setUser] = useState<AuthUserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(isConfigured);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setUser(mapSupabaseUser(data.session?.user ?? null));
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      setUser(mapSupabaseUser(session?.user ?? null));
      setLoading(false);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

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
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        return { ok: false, error: error.message };
      }
      return { ok: true };
    },
    [],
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
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { display_name: displayName },
        },
      });
      if (error) {
        return { ok: false, error: error.message };
      }
      return { ok: true };
    },
    [],
  );

  const signOut = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setUser(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      isConfigured,
      isAuthenticated: Boolean(user),
      loading,
      user,
      statusLabel: isConfigured
        ? user
          ? 'Authenticated'
          : 'Sign-in required'
        : 'Auth provider not configured',
      signIn,
      signUp,
      signOut,
    }),
    [isConfigured, loading, user, signIn, signUp, signOut],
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

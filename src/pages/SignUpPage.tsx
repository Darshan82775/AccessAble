import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, UserPlus } from 'lucide-react';
import { AccessAbleLogo } from '@/components/brand/AccessAbleLogo';
import { EmailConfirmationPanel } from '@/components/auth/EmailConfirmationPanel';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useToast } from '@/hooks/useToast';
import { useAuth } from '@/state/AuthContext';

export function SignUpPage() {
  useDocumentTitle('Create Account');
  const navigate = useNavigate();
  const { signUp, isConfigured, isAuthenticated } = useAuth();
  const { pushToast } = useToast();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [alreadyRegistered, setAlreadyRegistered] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);

  useEffect(() => {
    if (isAuthenticated) {
      navigate('/app/overview', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setAlreadyRegistered(false);

    if (!displayName.trim()) {
      setError('Enter your display name.');
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    const normalizedEmail = email.trim();
    setSubmitting(true);
    try {
      const result = await signUp(normalizedEmail, password, displayName.trim());
      if (!result.ok) {
        setError(result.error ?? 'Sign up failed.');
        setAlreadyRegistered(Boolean(result.alreadyRegistered));
        return;
      }

      if (result.requiresEmailConfirmation === false) {
        pushToast({
          title: 'Account created',
          description: 'Your account is active. Welcome to AccessAble.',
          variant: 'success',
        });
        navigate('/app/overview', { replace: true });
        return;
      }

      setPendingConfirmationEmail(normalizedEmail);
      pushToast({
        title: 'Confirmation email sent',
        description: 'Open your verification email to confirm your account before signing in.',
        variant: 'info',
      });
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
          <p className="mt-2 text-xs text-slate-400">Make every interaction accessible.</p>
        </div>

        {pendingConfirmationEmail ? (
          <EmailConfirmationPanel
            email={pendingConfirmationEmail}
            onUseDifferentEmail={() => {
              setPendingConfirmationEmail(null);
              setError(null);
              setAlreadyRegistered(false);
            }}
          />
        ) : (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">Create an AccessAble account</CardTitle>
                <Badge tone={isConfigured ? 'emerald' : 'amber'}>
                  {isConfigured ? 'Auth Ready' : 'Auth Not Configured'}
                </Badge>
              </div>
              <CardDescription>
                Provision a persistent workspace for accessibility assessments and verified repairs.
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
                    <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> to register users via
                    Supabase Auth.
                  </p>
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <div>
                  <label htmlFor="signup-name" className="block text-xs font-medium text-slate-200">
                    Full Name
                  </label>
                  <Input
                    id="signup-name"
                    autoComplete="name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="mt-1.5"
                  />
                </div>

                <div>
                  <label htmlFor="signup-email" className="block text-xs font-medium text-slate-200">
                    Work Email
                  </label>
                  <Input
                    id="signup-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="alex@company.com"
                    className="mt-1.5"
                  />
                </div>

                <div>
                  <label htmlFor="signup-password" className="block text-xs font-medium text-slate-200">
                    Password (minimum 8 characters)
                  </label>
                  <Input
                    id="signup-password"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="mt-1.5"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="space-y-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{error}</span>
                    </div>
                    {alreadyRegistered && (
                      <div className="pl-6">
                        <Link to="/signin" className="font-medium text-indigo-300 hover:underline">
                          Go to Sign In &rarr;
                        </Link>
                      </div>
                    )}
                  </div>
                )}

                <Button type="submit" loading={submitting} disabled={submitting} className="w-full">
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Create Account
                </Button>
              </form>

              <p className="mt-5 border-t border-slate-800 pt-4 text-center text-xs text-slate-400">
                Already have an account?{' '}
                <Link to="/signin" className="font-medium text-indigo-300 hover:underline">
                  Sign in
                </Link>
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

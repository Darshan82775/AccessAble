import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, LockKeyhole } from 'lucide-react';
import { AccessAbleLogo } from '@/components/brand/AccessAbleLogo';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useToast } from '@/hooks/useToast';
import { useAuth } from '@/state/AuthContext';

export function SignInPage() {
  useDocumentTitle('Sign In');
  const navigate = useNavigate();
  const { signIn, isConfigured } = useAuth();
  const { pushToast } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError('Enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await signIn(email.trim(), password);
      if (!result.ok) {
        setError(result.error ?? 'Sign in failed.');
        return;
      }
      pushToast({
        title: 'Signed in',
        description: 'Welcome back to AccessAble.',
        variant: 'success',
      });
      navigate('/app/overview');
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
              <CardTitle className="text-base">Sign in to AccessAble</CardTitle>
              <Badge tone={isConfigured ? 'emerald' : 'amber'}>
                {isConfigured ? 'Supabase Auth Ready' : 'Auth Not Configured'}
              </Badge>
            </div>
            <CardDescription>
              Access your saved accessibility assessments, repair diffs, and verification logs.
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

              <div>
                <label htmlFor="signin-password" className="block text-xs font-medium text-slate-200">
                  Password
                </label>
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

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <Button type="submit" loading={submitting} className="w-full">
                <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
                Sign In
              </Button>
            </form>

            <div className="mt-5 flex flex-col gap-2 border-t border-slate-800 pt-4 text-center text-xs text-slate-400">
              <p>
                Need an account?{' '}
                <Link to="/signup" className="font-medium text-indigo-300 hover:underline">
                  Create one
                </Link>
              </p>
              <Link
                to="/app/overview"
                className="inline-flex items-center justify-center gap-1 text-slate-300 hover:text-white"
              >
                Inspect Workspace Shell <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

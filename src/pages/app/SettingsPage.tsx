import { Link } from 'react-router-dom';
import { KeyRound, RefreshCw, Shield, Sliders, UserCheck } from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { envConfig } from '@/config/env';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useToast } from '@/hooks/useToast';
import { useAppState } from '@/state/AppStateContext';
import { useAuth } from '@/state/AuthContext';
import type { ServiceAvailability } from '@/types/api';

function serviceBadgeTone(status: ServiceAvailability) {
  if (status === 'connected') return 'emerald' as const;
  if (status === 'unreachable' || status === 'unauthorized') return 'rose' as const;
  return 'amber' as const;
}

function serviceLabel(status: ServiceAvailability, gatewayBlocked = false) {
  if (gatewayBlocked) return 'Awaiting Gateway';
  if (status === 'connected') return 'Connected';
  if (status === 'unreachable') return 'Unreachable';
  if (status === 'unauthorized') return 'Permission Denied';
  return 'Not Configured';
}

export function SettingsPage() {
  useDocumentTitle('Settings');
  const { pushToast } = useToast();
  const { preferences, updatePreferences, backendHealth, refreshBackendHealth } = useAppState();
  const { isConfigured, user, statusLabel } = useAuth();
  const gatewayUnreachable = backendHealth.apiGateway === 'unreachable';

  const serviceRows: Array<{
    name: string;
    target: string;
    status: ServiceAvailability;
    diagnostic?: string;
    gatewayDependent?: boolean;
  }> = [
    {
      name: 'Node.js + Express API Gateway',
      target: envConfig.apiBaseUrl || 'VITE_API_BASE_URL (unset)',
      status: backendHealth.apiGateway,
      diagnostic: backendHealth.diagnostics?.apiGateway,
    },
    {
      name: 'Supabase PostgreSQL',
      target: 'Persistent projects, assessments, issues, repairs',
      status: backendHealth.supabaseDatabase,
      diagnostic: backendHealth.diagnostics?.supabaseDatabase,
      gatewayDependent: true,
    },
    {
      name: 'Supabase Authentication',
      target: envConfig.supabaseUrl || 'VITE_SUPABASE_URL (unset)',
      status: isConfigured && user ? 'connected' : backendHealth.supabaseAuth,
      gatewayDependent: !user,
    },
    {
      name: 'Supabase Storage',
      target: 'Uploaded project source archives (.zip)',
      status: backendHealth.supabaseStorage,
      gatewayDependent: true,
    },
    {
      name: 'Playwright + axe-core Worker',
      target: 'Headless accessibility scanning & verification',
      status: backendHealth.playwrightWorker,
      diagnostic: backendHealth.diagnostics?.playwrightWorker,
      gatewayDependent: true,
    },
    {
      name: 'Gemini API (Server-side)',
      target: 'Impact explanations & candidate repair diffs',
      status: backendHealth.geminiService,
      gatewayDependent: true,
    },
    {
      name: 'GitHub App Integration',
      target: 'Repository access & PR workflow',
      status: backendHealth.githubApp,
      gatewayDependent: true,
    },
  ];

  const handlePreferenceChange = (
    patch: Parameters<typeof updatePreferences>[0],
    label: string,
  ) => {
    updatePreferences(patch);
    pushToast({
      title: 'Preference saved',
      description: `${label} updated in local workspace preferences.`,
      variant: 'info',
    });
  };

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="Settings"
        description="Manage account identity status, workspace accessibility preferences, backend integration endpoints, and client security boundaries."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Account Settings */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              <CardTitle>Account &amp; Authentication</CardTitle>
            </div>
            <CardDescription>
              Prepared for Supabase Authentication JWT sessions.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
              <span className="text-slate-400">Provider Status</span>
              <Badge tone={isConfigured ? 'emerald' : 'amber'}>{statusLabel}</Badge>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
              <span className="text-slate-400">Signed-in User</span>
              <span className="font-mono text-slate-200">
                {user ? user.email : 'None (anonymous local preview)'}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-[11px] leading-relaxed text-slate-400">
                Configure <code className="font-mono text-slate-300">VITE_SUPABASE_URL</code> and{' '}
                <code className="font-mono text-slate-300">VITE_SUPABASE_ANON_KEY</code> to enable
                user sign-in.
              </p>
              {!user && (
                <Button variant="secondary" size="sm" asChild>
                  <Link to="/signin">Sign In</Link>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Workspace Preferences */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-violet-400" aria-hidden="true" />
              <CardTitle>Workspace Preferences</CardTitle>
            </div>
            <CardDescription>
              Saved locally in your browser and respected immediately across the UI.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
              <div>
                <p className="text-xs font-medium text-slate-200">Reduce Motion Override</p>
                <p className="text-[11px] text-slate-400">
                  Suppresses route and scroll transitions in addition to OS settings
                </p>
              </div>
              <Switch
                checked={preferences.reducedMotionOverride}
                onCheckedChange={(checked) =>
                  handlePreferenceChange({ reducedMotionOverride: checked }, 'Reduce Motion')
                }
                aria-label="Toggle Reduce Motion Override"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
              <div>
                <p className="text-xs font-medium text-slate-200">
                  Require Verification Before PR
                </p>
                <p className="text-[11px] text-slate-400">
                  Block GitHub pull-request creation until Playwright verification passes
                </p>
              </div>
              <Switch
                checked={preferences.requireVerificationBeforePr}
                onCheckedChange={(checked) =>
                  handlePreferenceChange(
                    { requireVerificationBeforePr: checked },
                    'Verification gate policy',
                  )
                }
                aria-label="Require Verification Before Pull Request"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#060913]/80 p-3">
              <div>
                <p className="text-xs font-medium text-slate-200">Default WCAG Target</p>
                <p className="text-[11px] text-slate-400">Pre-selected on New Assessment</p>
              </div>
              <div className="w-36">
                <Select
                  value={preferences.defaultWcagTarget}
                  onValueChange={(v) =>
                    handlePreferenceChange(
                      { defaultWcagTarget: v as typeof preferences.defaultWcagTarget },
                      'Default WCAG target',
                    )
                  }
                >
                  <SelectTrigger aria-label="Default WCAG target">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="2.1-AA">WCAG 2.1 AA</SelectItem>
                    <SelectItem value="2.2-AA">WCAG 2.2 AA</SelectItem>
                    <SelectItem value="2.2-AAA">WCAG 2.2 AAA</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Integration Status Matrix */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Backend &amp; Worker Integrations</CardTitle>
            <CardDescription>
              Live connectivity status reported by the Express health endpoint.
            </CardDescription>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void refreshBackendHealth()}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Re-check Services
          </Button>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-slate-800/80">
            {serviceRows.map((row) => (
              <li
                key={row.name}
                className="flex flex-col justify-between gap-2 py-3 text-xs sm:flex-row sm:items-center"
              >
                <div>
                  <p className="font-semibold text-slate-100">{row.name}</p>
                  <p className="font-mono text-[11px] text-slate-400">{row.target}</p>
                  {row.diagnostic && (
                    <p className="mt-1 font-mono text-[11px] text-rose-300">{row.diagnostic}</p>
                  )}
                </div>
                <Badge tone={serviceBadgeTone(row.status)}>
                  {serviceLabel(row.status, Boolean(row.gatewayDependent && gatewayUnreachable))}
                </Badge>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {/* Security Boundary Card */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <CardTitle>Security &amp; Secret Isolation</CardTitle>
          </div>
          <CardDescription>
            Architecture guarantees protecting credentials and repository access.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-xs text-slate-300 sm:grid-cols-2">
          <div className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-[#060913]/80 p-3.5">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-indigo-300" aria-hidden="true" />
            <p className="leading-relaxed">
              Gemini API keys, Supabase service-role keys, and GitHub private keys are never bundled
              into frontend code.
            </p>
          </div>
          <div className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-[#060913]/80 p-3.5">
            <Shield className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />
            <p className="leading-relaxed">
              Source uploads are validated client-side for extension and 50 MB size limits before
              server-side scanning.
            </p>
          </div>
        </CardContent>
      </Card>
    </PageTransition>
  );
}

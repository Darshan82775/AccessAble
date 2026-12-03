import {
  LayoutDashboard,
  PlusCircle,
  FolderKanban,
  AlertTriangle,
  Sparkles,
  AudioWaveform,
  Wrench,
  ShieldCheck,
  FileBarChart2,
  GitBranch,
  Settings,
} from 'lucide-react';
import type { NavItem } from '@/types/ui';

export const APP_NAV_ITEMS: NavItem[] = [
  {
    id: 'overview',
    label: 'Overview',
    path: '/app/overview',
    icon: LayoutDashboard,
    group: 'workspace',
    description: 'Workspace health, recent assessments, pending approvals, and system activity.',
  },
  {
    id: 'new-assessment',
    label: 'New Assessment',
    path: '/app/assessments/new',
    icon: PlusCircle,
    group: 'workspace',
    description: 'Initiate an accessibility audit from a URL, source archive, or GitHub repository.',
  },
  {
    id: 'projects',
    label: 'My Projects',
    path: '/app/projects',
    icon: FolderKanban,
    group: 'workspace',
    description: 'Manage tracked applications, assessment status, and historical audit records.',
  },
  {
    id: 'issues',
    label: 'Issue Explorer',
    path: '/app/issues',
    icon: AlertTriangle,
    group: 'inspection',
    description: 'Filter, inspect DOM evidence, and triage barriers by WCAG criterion and severity.',
  },
  {
    id: 'ai-insights',
    label: 'AI Insights',
    path: '/app/ai-insights',
    icon: Sparkles,
    group: 'inspection',
    description: 'Review AI-assisted human impact explanations clearly separated from deterministic findings.',
  },
  {
    id: 'screen-reader-lab',
    label: 'Screen Reader Lab',
    path: '/app/screen-reader-lab',
    icon: AudioWaveform,
    group: 'inspection',
    description: 'Inspect accessible names, roles, landmarks, headings, focus order, and live regions.',
  },
  {
    id: 'repairs',
    label: 'Repair Workspace',
    path: '/app/repairs',
    icon: Wrench,
    group: 'remediation',
    description: 'Review side-by-side code diffs, side effects, and approve, reject, or revise repairs.',
  },
  {
    id: 'verification',
    label: 'Verification Centre',
    path: '/app/verification',
    icon: ShieldCheck,
    group: 'remediation',
    description: 'Run and audit Playwright, axe-core, keyboard, semantic, and regression checks.',
  },
  {
    id: 'reports',
    label: 'Reports & History',
    path: '/app/reports',
    icon: FileBarChart2,
    group: 'remediation',
    description: 'Compare historical scans, repair decisions, verification outcomes, and export reports.',
  },
  {
    id: 'github',
    label: 'GitHub Connections',
    path: '/app/github',
    icon: GitBranch,
    group: 'integrations',
    description: 'Manage connected repositories, branches, and pull-request repair workflows.',
  },
  {
    id: 'settings',
    label: 'Settings',
    path: '/app/settings',
    icon: Settings,
    group: 'integrations',
    description: 'Account profile, workspace preferences, integration endpoints, and security controls.',
  },
];

export const NAV_GROUPS: Array<{ id: NavItem['group']; label: string }> = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'inspection', label: 'Inspection' },
  { id: 'remediation', label: 'Remediation & Proof' },
  { id: 'integrations', label: 'Integrations & System' },
];

export function getNavItemByPath(pathname: string): NavItem | undefined {
  return APP_NAV_ITEMS.find((item) => pathname === item.path || pathname.startsWith(`${item.path}/`));
}

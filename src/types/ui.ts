import type { LucideIcon } from 'lucide-react';

export type ToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
  createdAt: number;
}

export interface NavItem {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  group: 'workspace' | 'inspection' | 'remediation' | 'integrations';
  description: string;
}

export interface UserPreferences {
  reducedMotionOverride: boolean;
  compactDensity: boolean;
  defaultWcagTarget: '2.1-AA' | '2.2-AA' | '2.2-AAA';
  emailDigestEnabled: boolean;
  requireVerificationBeforePr: boolean;
}

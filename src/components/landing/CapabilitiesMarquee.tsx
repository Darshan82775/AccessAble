import { Marquee } from '@/components/motion/Marquee';

const CAPABILITY_ITEMS = [
  'Deterministic axe-core Rule Engine',
  'Playwright Headless DOM & Keyboard Audits',
  'Screen Reader Accessibility Tree Inspection',
  'Human Impact & Barrier Context',
  'AI-Assisted Code Repair Proposals',
  'Side-by-Side Diff Approval Workflow',
  'Before / After Verification Gates',
  'GitHub Branch & Pull Request Integration',
  'WCAG 2.2 AA Evidence & Traceability',
];

export function CapabilitiesMarquee() {
  return <Marquee items={CAPABILITY_ITEMS} />;
}

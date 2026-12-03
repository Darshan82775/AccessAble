/**
 * Official WCAG 2.2 AA reference taxonomy used purely for filter dropdowns
 * and educational criterion metadata (never scan results).
 */
export interface WcagCriterionRef {
  code: string;
  name: string;
  level: 'A' | 'AA' | 'AAA';
  principle: 'Perceivable' | 'Operable' | 'Understandable' | 'Robust';
}

export const WCAG_REFERENCE_CRITERIA: WcagCriterionRef[] = [
  { code: '1.1.1', name: 'Non-text Content', level: 'A', principle: 'Perceivable' },
  { code: '1.3.1', name: 'Info and Relationships', level: 'A', principle: 'Perceivable' },
  { code: '1.4.3', name: 'Contrast (Minimum)', level: 'AA', principle: 'Perceivable' },
  { code: '1.4.11', name: 'Non-text Contrast', level: 'AA', principle: 'Perceivable' },
  { code: '2.1.1', name: 'Keyboard', level: 'A', principle: 'Operable' },
  { code: '2.1.2', name: 'No Keyboard Trap', level: 'A', principle: 'Operable' },
  { code: '2.4.1', name: 'Bypass Blocks', level: 'A', principle: 'Operable' },
  { code: '2.4.3', name: 'Focus Order', level: 'A', principle: 'Operable' },
  { code: '2.4.7', name: 'Focus Visible', level: 'AA', principle: 'Operable' },
  { code: '2.4.11', name: 'Focus Not Obscured (Minimum)', level: 'AA', principle: 'Operable' },
  { code: '2.5.8', name: 'Target Size (Minimum)', level: 'AA', principle: 'Operable' },
  { code: '3.3.1', name: 'Error Identification', level: 'A', principle: 'Understandable' },
  { code: '3.3.2', name: 'Labels or Instructions', level: 'A', principle: 'Understandable' },
  { code: '4.1.2', name: 'Name, Role, Value', level: 'A', principle: 'Robust' },
  { code: '4.1.3', name: 'Status Messages', level: 'AA', principle: 'Robust' },
];

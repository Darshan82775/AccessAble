export interface PriorityInput {
  ruleId: string;
  severity: 'critical' | 'serious' | 'moderate' | 'minor';
  nodeCount: number;
  origin: 'deterministic_axe' | 'deterministic_playwright' | 'interaction_contract';
}

export interface PriorityAssessment {
  priorityScore: number;
  blocksCriticalTask: boolean;
  frequencyCount: number;
  findingConfidence: number;
  priorityRationale: string[];
}

const TASK_BLOCKING_RULES = new Set([
  'button-name',
  'link-name',
  'label',
  'select-name',
  'input-button-name',
  'aria-dialog-name',
  'aria-required-attr',
  'aria-valid-attr-value',
  'aria-hidden-focus',
  'focus-order-semantics',
  'scrollable-region-focusable',
  'nested-interactive',
  'form-field-multiple-labels',
]);

const SEVERITY_WEIGHTS: Record<PriorityInput['severity'], number> = {
  critical: 40,
  serious: 28,
  moderate: 16,
  minor: 6,
};

export function computeIssuePriority(input: PriorityInput): PriorityAssessment {
  const rationale: string[] = [];
  const severityWeight = SEVERITY_WEIGHTS[input.severity];
  rationale.push(`Severity "${input.severity}" contributes +${severityWeight} base priority.`);

  const blocksCriticalTask =
    input.severity === 'critical' || TASK_BLOCKING_RULES.has(input.ruleId);
  const blockingWeight = blocksCriticalTask ? 25 : 0;
  if (blocksCriticalTask) {
    rationale.push(
      `Rule "${input.ruleId}" can block primary user task completion (+${blockingWeight}).`,
    );
  }

  const frequencyCount = Math.max(1, input.nodeCount);
  const frequencyWeight = Math.min(frequencyCount * 3, 20);
  rationale.push(
    `Observed on ${frequencyCount} DOM element(s) (+${frequencyWeight} frequency weight).`,
  );

  const findingConfidence = input.origin === 'deterministic_axe' ? 1.0 : 0.9;
  const confidenceWeight = Math.round(findingConfidence * 15);
  rationale.push(
    `Deterministic finding confidence ${Math.round(findingConfidence * 100)}% (+${confidenceWeight}).`,
  );

  const priorityScore = Math.min(
    100,
    severityWeight + blockingWeight + frequencyWeight + confidenceWeight,
  );

  return {
    priorityScore,
    blocksCriticalTask,
    frequencyCount,
    findingConfidence,
    priorityRationale: rationale,
  };
}

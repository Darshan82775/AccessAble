import { getSupabaseServiceClient } from './supabase.ts';
import type { InteractionContractExecutionResult } from '../workers/interactionContractRunner.ts';

export async function persistInteractionContractRuns(params: {
  assessmentId: string;
  userId: string;
  contracts: InteractionContractExecutionResult[];
  insertedIssues: Array<{ id: string; rule_id: string }>;
}): Promise<void> {
  const db = getSupabaseServiceClient();
  if (!db || params.contracts.length === 0) return;

  const { data: contractDefs } = await db
    .from('interaction_contracts')
    .select('id, component_type')
    .eq('is_builtin', true);

  if (!contractDefs?.length) return;

  const contractIdByType = new Map<string, string>(
    contractDefs.map((c) => [c.component_type as string, c.id as string]),
  );

  const issueIdByRule = new Map<string, string>(
    params.insertedIssues.map((i) => [i.rule_id, i.id]),
  );

  const rows = params.contracts
    .map((run) => {
      const contractId = contractIdByType.get(run.componentType);
      if (!contractId) return null;
      return {
        assessment_id: params.assessmentId,
        contract_id: contractId,
        issue_id: run.failureIssue ? (issueIdByRule.get(run.failureIssue.ruleId) ?? null) : null,
        user_id: params.userId,
        status: run.status,
        observed_behavior: run.observedBehavior,
        evidence: run.evidence,
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  if (rows.length > 0) {
    await db.from('interaction_test_runs').insert(rows);
  }
}

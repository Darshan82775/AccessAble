import fs from 'node:fs/promises';
import { Router } from 'express';
import { z } from 'zod';
import {
  createIsolatedTempDir,
  extractZipSafely,
  findProjectRoot,
  removeDirSafe,
  resolveSafeInside,
} from '../lib/archiveSandbox.ts';
import { isGitHubConfigured } from '../config/env.ts';
import {
  createRepairBranchAndPullRequest,
  getInstallationAccessToken,
} from '../lib/githubApp.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { HttpError } from '../middleware/errorHandler.ts';
import { generateRepairProposalWithGemini } from '../services/geminiRepairService.ts';

export const repairsRouter = Router();
repairsRouter.use(requireAuth);

const requestSchema = z.object({
  issueId: z.string().uuid(),
  parentProposalId: z.string().uuid().optional(),
  guidance: z.string().trim().optional(),
});

const rejectSchema = z.object({
  reason: z.string().trim().min(3, 'Provide a brief rejection rationale.'),
});

const revisionSchema = z.object({
  guidance: z.string().trim().min(3, 'Provide revision instructions for the repair generator.'),
});

async function loadSourceFileFromAssessmentArchive(
  archiveStoragePath: string,
  filePath: string,
): Promise<string> {
  const db = getSupabaseServiceClient()!;
  const { data: blob, error } = await db.storage
    .from('project-archives')
    .download(archiveStoragePath);

  if (error || !blob) {
    throw new HttpError(404, 'NOT_FOUND', 'Project archive unavailable for source extraction.');
  }

  const tempDir = await createIsolatedTempDir('accessable-src-');
  try {
    await extractZipSafely(new Uint8Array(await blob.arrayBuffer()), tempDir);
    const root = await findProjectRoot(tempDir);
    const target = resolveSafeInside(root, filePath);
    return await fs.readFile(target, 'utf8');
  } finally {
    await removeDirSafe(tempDir);
  }
}

repairsRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    let query = db
      .from('repair_proposals')
      .select(
        '*, repair_decisions(decision, reason_or_guidance, created_at), issues(title, severity, wcag_criterion, selector), assessments(*)',
      )
      .eq('user_id', req.userId!)
      .order('created_at', { ascending: false });

    if (typeof req.query.assessmentId === 'string' && req.query.assessmentId) {
      query = query.eq('assessment_id', req.query.assessmentId);
    }

    const { data, error } = await query;
    if (error) throw new HttpError(500, 'SERVER_ERROR', error.message);

    res.json(
      (data ?? []).map((row) => {
        const decisions = Array.isArray(row.repair_decisions)
          ? (row.repair_decisions as Array<{
              decision: string;
              reason_or_guidance: string;
              created_at: string;
            }>)
          : [];
        const latestRejection = decisions.find((d) => d.decision === 'REJECTED');
        const latestRevision = decisions.find((d) => d.decision === 'REVISION_REQUESTED');
        const linkedIssue = row.issues as {
          title?: string;
          severity?: string;
          wcag_criterion?: string;
          selector?: string;
        } | null;

        const linkedAssessment = row.assessments as {
          source_type?: string;
          repository_slug?: string | null;
          branch?: string | null;
        } | null;

        return {
          id: row.id,
          issueId: row.issue_id,
          assessmentId: row.assessment_id,
          assessmentSourceType: linkedAssessment?.source_type,
          repositorySlug: linkedAssessment?.repository_slug ?? undefined,
          baseBranch: linkedAssessment?.branch ?? undefined,
          issueTitle: linkedIssue?.title,
          issueSeverity: linkedIssue?.severity,
          wcagCriterion: linkedIssue?.wcag_criterion,
          selector: linkedIssue?.selector,
          parentProposalId: row.parent_proposal_id ?? undefined,
          filePath: row.file_path,
          language: row.language,
          lifecycleStatus: row.lifecycle_status,
          branchName: row.branch_name ?? undefined,
          prNumber: row.pr_number ?? undefined,
          prUrl: row.pr_url ?? undefined,
          prStatus: row.pr_status ?? 'none',
          originalSource: row.original_source,
          proposedSource: row.proposed_source,
          aiExplanation: row.ai_explanation,
          expectedImprovement: row.expected_improvement,
          potentialSideEffects: row.potential_side_effects ?? [],
          verificationPlan: row.verification_plan ?? [],
          aiConfidence: Number(row.ai_confidence ?? 0.5),
          rejectionReason: latestRejection?.reason_or_guidance,
          revisionPrompt: latestRevision?.reason_or_guidance,
          createdAt: row.created_at,
        };
      }),
    );
  } catch (err) {
    next(err);
  }
});

repairsRouter.post('/request', async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = requestSchema.parse(req.body);
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;

    const { data: issue, error: issueErr } = await db
      .from('issues')
      .select('*, assessments(archive_storage_path, source_type)')
      .eq('id', body.issueId)
      .eq('user_id', userId)
      .single();

    if (issueErr || !issue) {
      throw new HttpError(404, 'NOT_FOUND', 'Issue not found.');
    }

    const assessment = issue.assessments as {
      archive_storage_path?: string | null;
      source_type?: string;
    } | null;

    if (!assessment?.archive_storage_path) {
      throw new HttpError(
        422,
        'VALIDATION_ERROR',
        'URL-only assessments do not provide source-code write access. Upload a project archive to request source code repairs.',
      );
    }

    const filePath = (issue.file_path as string | null) ?? 'index.html';
    const originalSource = await loadSourceFileFromAssessmentArchive(
      assessment.archive_storage_path,
      filePath,
    );

    const aiRes = await generateRepairProposalWithGemini({
      issueTitle: issue.title as string,
      ruleId: issue.rule_id as string,
      wcagCriterion: issue.wcag_criterion as string,
      severity: issue.severity as string,
      selector: issue.selector as string,
      domSnippet: issue.dom_snippet as string,
      filePath,
      originalSource,
      revisionGuidance: body.guidance,
    });

    if (!aiRes.ok || !aiRes.proposal) {
      throw new HttpError(
        503,
        'BACKEND_NOT_CONFIGURED',
        aiRes.error ?? 'Gemini repair synthesis unavailable.',
      );
    }

    const ext = filePath.split('.').pop()?.toLowerCase() ?? 'html';
    const { data: created, error: createErr } = await db
      .from('repair_proposals')
      .insert({
        issue_id: issue.id,
        assessment_id: issue.assessment_id,
        user_id: userId,
        parent_proposal_id: body.parentProposalId ?? null,
        file_path: filePath,
        language: ext,
        lifecycle_status: 'PENDING',
        original_source: originalSource,
        proposed_source: aiRes.proposal.proposedSource,
        diff_patch: aiRes.proposal.diffPatch,
        ai_explanation: aiRes.proposal.aiExplanation,
        expected_improvement: aiRes.proposal.expectedImprovement,
        potential_side_effects: aiRes.proposal.potentialSideEffects,
        verification_plan: aiRes.proposal.verificationPlan,
        ai_confidence: aiRes.proposal.aiConfidence,
      })
      .select()
      .single();

    if (createErr || !created) {
      throw new HttpError(500, 'SERVER_ERROR', createErr?.message ?? 'Failed to save repair proposal.');
    }

    await db
      .from('issues')
      .update({ resolution_status: 'repair_proposed' })
      .eq('id', issue.id);

    await db.from('activity_events').insert({
      user_id: userId,
      project_id: issue.project_id,
      event_type: 'repair_decision',
      summary: `Generated repair proposal for ${filePath} (${issue.rule_id})`,
      metadata: { assessmentId: issue.assessment_id },
    });

    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

repairsRouter.post('/:id/approve', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const proposalId = req.params.id;

    const { data: proposal, error: fetchErr } = await db
      .from('repair_proposals')
      .select('*')
      .eq('id', proposalId)
      .eq('user_id', userId)
      .single();

    if (fetchErr || !proposal) {
      throw new HttpError(404, 'NOT_FOUND', 'Repair proposal not found.');
    }

    await db.from('repair_decisions').insert({
      proposal_id: proposalId,
      issue_id: proposal.issue_id,
      decided_by: userId,
      decision: 'APPROVED',
      reason_or_guidance: 'Approved by developer for isolated application and verification.',
    });

    const { data: updated, error: updateErr } = await db
      .from('repair_proposals')
      .update({ lifecycle_status: 'APPROVED' })
      .eq('id', proposalId)
      .eq('user_id', userId)
      .select()
      .single();

    if (updateErr || !updated) {
      throw new HttpError(500, 'SERVER_ERROR', updateErr?.message ?? 'Failed to approve repair.');
    }

    await db
      .from('issues')
      .update({ resolution_status: 'repair_approved' })
      .eq('id', proposal.issue_id)
      .eq('user_id', userId);

    await db.from('activity_events').insert({
      user_id: userId,
      event_type: 'repair_decision',
      summary: `Approved repair proposal for ${proposal.file_path}`,
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

repairsRouter.post('/:id/reject', async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = rejectSchema.parse(req.body);
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const proposalId = req.params.id;

    const { data: proposal, error: fetchErr } = await db
      .from('repair_proposals')
      .select('*')
      .eq('id', proposalId)
      .eq('user_id', userId)
      .single();

    if (fetchErr || !proposal) {
      throw new HttpError(404, 'NOT_FOUND', 'Repair proposal not found.');
    }

    await db.from('repair_decisions').insert({
      proposal_id: proposalId,
      issue_id: proposal.issue_id,
      decided_by: userId,
      decision: 'REJECTED',
      reason_or_guidance: body.reason,
    });

    const { data: updated, error: updateErr } = await db
      .from('repair_proposals')
      .update({ lifecycle_status: 'REJECTED' })
      .eq('id', proposalId)
      .eq('user_id', userId)
      .select()
      .single();

    if (updateErr || !updated) {
      throw new HttpError(500, 'SERVER_ERROR', updateErr?.message ?? 'Failed to reject repair.');
    }

    await db
      .from('issues')
      .update({ resolution_status: 'repair_rejected' })
      .eq('id', proposal.issue_id)
      .eq('user_id', userId);

    await db.from('activity_events').insert({
      user_id: userId,
      event_type: 'repair_decision',
      summary: `Rejected repair proposal for ${proposal.file_path}; original source preserved`,
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

repairsRouter.post('/:id/request-revision', async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = revisionSchema.parse(req.body);
    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const proposalId = req.params.id;

    const { data: proposal, error: fetchErr } = await db
      .from('repair_proposals')
      .select('*, issues(rule_id, title, severity, wcag_criterion, selector, dom_snippet)')
      .eq('id', proposalId)
      .eq('user_id', userId)
      .single();

    if (fetchErr || !proposal) {
      throw new HttpError(404, 'NOT_FOUND', 'Repair proposal not found.');
    }

    await db.from('repair_decisions').insert({
      proposal_id: proposalId,
      issue_id: proposal.issue_id,
      decided_by: userId,
      decision: 'REVISION_REQUESTED',
      reason_or_guidance: body.guidance,
    });

    const { data: updated, error: updateErr } = await db
      .from('repair_proposals')
      .update({ lifecycle_status: 'REVISION_REQUESTED' })
      .eq('id', proposalId)
      .eq('user_id', userId)
      .select()
      .single();

    if (updateErr || !updated) {
      throw new HttpError(500, 'SERVER_ERROR', updateErr?.message ?? 'Failed to record revision request.');
    }

    const issue = proposal.issues as {
      rule_id: string;
      title: string;
      severity: string;
      wcag_criterion: string;
      selector: string;
      dom_snippet: string;
    } | null;

    if (issue) {
      const revised = await generateRepairProposalWithGemini({
        issueTitle: issue.title,
        ruleId: issue.rule_id,
        wcagCriterion: issue.wcag_criterion,
        severity: issue.severity,
        selector: issue.selector,
        domSnippet: issue.dom_snippet,
        filePath: proposal.file_path as string,
        originalSource: proposal.original_source as string,
        revisionGuidance: body.guidance,
      });

      if (revised.ok && revised.proposal) {
        await db.from('repair_proposals').insert({
          issue_id: proposal.issue_id,
          assessment_id: proposal.assessment_id,
          user_id: userId,
          parent_proposal_id: proposalId,
          file_path: proposal.file_path,
          language: proposal.language,
          lifecycle_status: 'PENDING',
          original_source: proposal.original_source,
          proposed_source: revised.proposal.proposedSource,
          diff_patch: revised.proposal.diffPatch,
          ai_explanation: revised.proposal.aiExplanation,
          expected_improvement: revised.proposal.expectedImprovement,
          potential_side_effects: revised.proposal.potentialSideEffects,
          verification_plan: revised.proposal.verificationPlan,
          ai_confidence: revised.proposal.aiConfidence,
        });
      }
    }

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

repairsRouter.post('/:id/pull-request', async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!isGitHubConfigured()) {
      throw new HttpError(
        503,
        'BACKEND_NOT_CONFIGURED',
        'GitHub App credentials are not configured on the server.',
      );
    }

    const db = getSupabaseServiceClient()!;
    const userId = req.userId!;
    const proposalId = z.string().uuid().parse(req.params.id);

    const { data: proposal, error: fetchErr } = await db
      .from('repair_proposals')
      .select(
        '*, repair_decisions(decision, created_at), issues(rule_id, title, wcag_criterion, wcag_level, severity, selector), assessments(id, project_id, source_type, repository_slug, branch)',
      )
      .eq('id', proposalId)
      .eq('user_id', userId)
      .single();

    if (fetchErr || !proposal) {
      throw new HttpError(404, 'NOT_FOUND', 'Repair proposal not found.');
    }

    if (proposal.pr_url && proposal.pr_status !== 'closed') {
      res.json({
        branchName: proposal.branch_name,
        prNumber: proposal.pr_number,
        prUrl: proposal.pr_url,
        prStatus: proposal.pr_status,
      });
      return;
    }

    const decisions = Array.isArray(proposal.repair_decisions)
      ? (proposal.repair_decisions as Array<{ decision: string; created_at: string }>)
      : [];
    const hasApproval = decisions.some((d) => d.decision === 'APPROVED');

    if (
      !hasApproval ||
      (proposal.lifecycle_status !== 'APPROVED' && proposal.lifecycle_status !== 'VERIFICATION_PASSED')
    ) {
      throw new HttpError(
        409,
        'CONFLICT',
        'Explicit developer approval is required before creating a Pull Request.',
      );
    }

    const { data: latestVerification } = await db
      .from('verification_runs')
      .select('id, build_status, outcome, checks, completed_at')
      .eq('assessment_id', proposal.assessment_id)
      .eq('proposal_id', proposalId)
      .eq('user_id', userId)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!latestVerification || latestVerification.outcome !== 'fixed_and_verified') {
      throw new HttpError(
        409,
        'CONFLICT',
        'Required verification checks must succeed (fixed_and_verified) before opening a Pull Request.',
      );
    }

    const assessment = proposal.assessments as {
      id: string;
      project_id: string;
      source_type: string;
      repository_slug?: string | null;
      branch?: string | null;
    } | null;

    if (!assessment || assessment.source_type !== 'github' || !assessment.repository_slug || !assessment.branch) {
      throw new HttpError(
        422,
        'VALIDATION_ERROR',
        'Pull Requests can only be created for GitHub repository assessments.',
      );
    }

    const { data: connection } = await db
      .from('github_connections')
      .select('installation_id, status')
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!connection) {
      throw new HttpError(
        401,
        'UNAUTHORIZED',
        'No active GitHub App installation found. Reconnect on GitHub Connections.',
      );
    }

    const issue = proposal.issues as {
      rule_id: string;
      title: string;
      wcag_criterion: string;
      wcag_level: string;
      severity: string;
      selector: string;
    } | null;

    const [owner, repo] = assessment.repository_slug.split('/');
    const sanitizedRule = (issue?.rule_id ?? 'a11y').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32);
    const repairBranch = `accessable/fix-${sanitizedRule}-${proposalId.slice(0, 8)}`;

    const checks = Array.isArray(latestVerification.checks)
      ? (latestVerification.checks as Array<{
          name: string;
          status: string;
          evidenceSummary?: string;
        }>)
      : [];

    const verificationSummaryLines = checks
      .map((c) => `- **${c.name}**: \`${c.status}\`${c.evidenceSummary ? ` — ${c.evidenceSummary}` : ''}`)
      .join('\n');

    const prTitle = `fix(a11y): ${issue?.title ?? 'Accessibility repair'} (WCAG ${issue?.wcag_criterion ?? '2.2'})`;
    const prBody = [
      '## AccessAble Verified Accessibility Repair',
      '',
      `- **Rule / WCAG**: \`${issue?.rule_id ?? 'unknown'}\` · WCAG ${issue?.wcag_criterion ?? 'N/A'} (${issue?.wcag_level ?? 'AA'}) · Severity: \`${issue?.severity ?? 'serious'}\``,
      `- **Changed File**: \`${proposal.file_path}\``,
      `- **Target Selector**: \`${issue?.selector ?? 'document'}\``,
      `- **Repair Rationale**: ${proposal.ai_explanation}`,
      `- **Expected Impact**: ${proposal.expected_improvement}`,
      '',
      '### Verification Summary',
      `- **Overall Outcome**: \`${latestVerification.outcome}\` (Build: \`${latestVerification.build_status}\`)`,
      verificationSummaryLines,
      '',
      '### Limitations & Required Manual Sign-Off',
      '- Generated from an explicit developer-approved patch on an isolated branch (`' + repairBranch + '`).',
      '- Automated axe-core, interaction-contract replay, and Chromium accessibility-tree semantics are **not** substitutes for manual NVDA, JAWS, or VoiceOver testing.',
    ].join('\n');

    const token = await getInstallationAccessToken(db, connection.installation_id as string);
    const prResult = await createRepairBranchAndPullRequest({
      token,
      owner,
      repo,
      baseBranch: assessment.branch,
      repairBranch,
      filePath: proposal.file_path as string,
      updatedContent: proposal.proposed_source as string,
      commitMessage: prTitle,
      prTitle,
      prBody,
    });

    await db
      .from('repair_proposals')
      .update({
        branch_name: prResult.branchName,
        pr_number: prResult.prNumber,
        pr_url: prResult.prUrl,
        pr_status: 'open',
        lifecycle_status: 'APPLIED',
      })
      .eq('id', proposalId)
      .eq('user_id', userId);

    await db.from('activity_events').insert({
      user_id: userId,
      project_id: assessment.project_id,
      event_type: 'github',
      summary: `Opened PR #${prResult.prNumber} on ${assessment.repository_slug} from ${prResult.branchName}`,
      metadata: { assessmentId: assessment.id },
    });

    res.status(201).json({
      branchName: prResult.branchName,
      prNumber: prResult.prNumber,
      prUrl: prResult.prUrl,
      prStatus: 'open',
    });
  } catch (err) {
    next(err);
  }
});

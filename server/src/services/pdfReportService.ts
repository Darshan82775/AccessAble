import {
  formatMemoryForLog,
  registerActiveBrowser,
  withHeavyJobLock,
} from '../lib/heavyJobController.ts';
import {
  closeBrowserSafely,
  launchAuditBrowser,
} from '../workers/accessibilityScanner.ts';
import type { KeyboardInteractionRecord } from '../workers/accessibilityScanner.ts';
import type { ScanCoverageTelemetry } from '../workers/sourceAccessibilityAnalyzer.ts';

export interface PdfProjectData {
  id: string;
  name: string;
  source_type: string;
  target_url?: string | null;
  repository_slug?: string | null;
  default_branch?: string | null;
  framework?: string | null;
}

export interface PdfAssessmentData {
  id: string;
  project_id: string;
  source_type: string;
  target_label: string;
  repository_slug?: string | null;
  branch?: string | null;
  wcag_level: string;
  status: string;
  framework_detected?: string | null;
  axe_version?: string | null;
  playwright_version?: string | null;
  error_message?: string | null;
  created_at: string;
  completed_at?: string | null;
}

export interface PdfIssueData {
  id: string;
  rule_id: string;
  title: string;
  severity: string;
  priority_score: number;
  priority_rationale?: string[] | null;
  blocks_critical_task?: boolean;
  frequency_count?: number;
  finding_confidence?: number;
  category: string;
  wcag_criterion: string;
  wcag_level: string;
  origin: string;
  resolution_status: string;
  selector: string;
  dom_snippet: string;
  page_url?: string | null;
  file_path?: string | null;
  line_number?: number | null;
  human_impact_summary?: string;
  affected_user_groups?: string[] | null;
  evidence?: Record<string, unknown> | null;
}

export interface PdfInsightData {
  id: string;
  issue_id: string;
  model_name: string;
  confidence_score: number;
  barrier_explanation: string;
  affected_user_needs?: string[] | null;
  recommended_approach: string;
  caveats?: string[] | null;
  generated_at: string;
  issues?: {
    title?: string;
    rule_id?: string;
    wcag_criterion?: string;
    selector?: string;
  } | null;
}

export interface PdfInteractionRunData {
  id: string;
  status: string;
  observed_behavior: string;
  executed_at: string;
  evidence?: {
    selector?: string;
    steps?: Array<{ step: string; passed: boolean; detail: string }>;
  } | null;
  interaction_contracts?: {
    name?: string;
    component_type?: string;
    initial_state?: string;
    user_action?: string;
    expected_transition?: string;
    expected_focus?: string;
    expected_feedback?: string;
  } | null;
}

export interface PdfScreenReaderData {
  page_url: string;
  captured_at: string;
  tree_snapshot?: Array<{
    role?: string;
    accessibleName?: string | null;
    focusable?: boolean;
    selector?: string;
  }> | null;
  landmarks?: Array<{ role: string; label: string | null; selector: string }> | null;
  headings?: Array<{ level: number; text: string; selector: string }> | null;
  focus_order?: Array<{ order: number; role: string; name: string | null; selector: string }> | null;
  live_regions?: Array<{ mode: string; selector: string; currentText: string }> | null;
}

export interface PdfRepairProposalData {
  id: string;
  issue_id: string;
  file_path: string;
  lifecycle_status: string;
  ai_explanation: string;
  expected_improvement: string;
  potential_side_effects?: string[] | null;
  verification_plan?: string[] | null;
  ai_confidence?: number;
  diff_patch: string;
  created_at: string;
  repair_decisions?: Array<{
    decision: string;
    reason_or_guidance: string;
    created_at: string;
  }> | null;
}

export interface PdfVerificationRunData {
  id: string;
  proposal_id?: string | null;
  build_status: string;
  outcome: string;
  checks?: Array<{
    suite: string;
    name: string;
    status: string;
    durationMs?: number;
    evidenceSummary?: string;
    failureDetails?: string;
    beforeSummary?: string;
    afterSummary?: string;
    beforeScreenshotDataUrl?: string | null;
    afterScreenshotDataUrl?: string | null;
    beforeScreenshot?: { storagePath?: string };
    afterScreenshot?: { storagePath?: string };
    screenshotUnavailableReason?: string;
  }> | null;
  failure_details?: string | null;
  started_at: string;
  completed_at?: string | null;
}

export interface AuditReportPayload {
  exportedAt: string;
  project: PdfProjectData;
  assessment: PdfAssessmentData;
  issues: PdfIssueData[];
  aiInsights: PdfInsightData[];
  interactionRuns: PdfInteractionRunData[];
  screenReaderSnapshot: PdfScreenReaderData | null;
  repairProposals: PdfRepairProposalData[];
  verificationRuns: PdfVerificationRunData[];
  scanCoverage?: ScanCoverageTelemetry | null;
  keyboardAudit?: KeyboardInteractionRecord | null;
}

export function escapeHtml(input: unknown): string {
  const str = input === null || input === undefined ? '' : String(input);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateTime(value?: string | null): string {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return escapeHtml(value);
  return `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function severityColor(severity: string): { bg: string; fg: string; border: string } {
  switch (severity.toLowerCase()) {
    case 'critical':
      return { bg: '#FEF2F2', fg: '#991B1B', border: '#FCA5A5' };
    case 'serious':
      return { bg: '#FFFBEB', fg: '#92400E', border: '#FCD34D' };
    case 'moderate':
      return { bg: '#EFF6FF', fg: '#1E40AF', border: '#93C5FD' };
    default:
      return { bg: '#F8FAFC', fg: '#334155', border: '#CBD5E1' };
  }
}

function badgeHtml(label: string, tone: { bg: string; fg: string; border: string }): string {
  return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;background:${tone.bg};color:${tone.fg};border:1px solid ${tone.border};">${escapeHtml(label)}</span>`;
}

function buildFinalSummaryCounts(payload: AuditReportPayload): Record<string, number> {
  const counts: Record<string, number> = {
    fixed_and_verified: 0,
    partially_fixed: 0,
    unresolved: 0,
    verification_failed: 0,
    regression_detected: 0,
    inconclusive: 0,
  };

  for (const run of payload.verificationRuns) {
    if (run.outcome in counts) {
      counts[run.outcome] += 1;
    } else {
      counts.inconclusive += 1;
    }
  }

  const unverifiedOpenIssues = payload.issues.filter(
    (issue) => issue.resolution_status !== 'verified_resolved',
  ).length;
  if (payload.verificationRuns.length === 0 && unverifiedOpenIssues > 0) {
    counts.unresolved = unverifiedOpenIssues;
  }

  return counts;
}

export function buildAuditReportHtml(payload: AuditReportPayload): string {
  const { project, assessment, issues, aiInsights, interactionRuns, screenReaderSnapshot, repairProposals, verificationRuns } = payload;

  const targetDisplay = project.target_url || assessment.target_label || project.repository_slug || 'Uploaded source archive';
  const severityCounts = {
    critical: issues.filter((i) => i.severity === 'critical').length,
    serious: issues.filter((i) => i.severity === 'serious').length,
    moderate: issues.filter((i) => i.severity === 'moderate').length,
    minor: issues.filter((i) => i.severity === 'minor').length,
  };

  const insightsByIssueId = new Map<string, PdfInsightData>();
  for (const ins of aiInsights) {
    if (!insightsByIssueId.has(ins.issue_id)) {
      insightsByIssueId.set(ins.issue_id, ins);
    }
  }

  const topBarriers = [...issues]
    .sort((a, b) => Number(b.priority_score ?? 0) - Number(a.priority_score ?? 0))
    .slice(0, 5);

  const finalCounts = buildFinalSummaryCounts(payload);
  const contractStats = {
    pass: interactionRuns.filter((r) => r.status === 'pass').length,
    fail: interactionRuns.filter((r) => r.status === 'fail').length,
    inconclusive: interactionRuns.filter((r) => r.status === 'inconclusive').length,
  };

  const hasVerifiedFix = verificationRuns.some((r) => r.outcome === 'fixed_and_verified');
  const cov = payload.scanCoverage ?? null;

  const wcagBreakdown = new Map<string, number>();
  for (const issue of issues) {
    const key = `WCAG ${issue.wcag_criterion} (${issue.wcag_level})`;
    wcagBreakdown.set(key, (wcagBreakdown.get(key) ?? 0) + 1);
  }

  const coverageHtml = !cov
    ? ''
    : `<div class="finding-card" style="margin-top:14px;">
         <div class="finding-header">
           <div>
             <strong class="finding-title">Scan Coverage &amp; Telemetry</strong>
             <div class="muted small">${
               cov.repositorySlug
                 ? `Repository: <code>${escapeHtml(cov.repositorySlug)}</code> · Branch: <code>${escapeHtml(cov.branch ?? 'default')}</code>`
                 : cov.archiveLabel
                   ? `Target: <code>${escapeHtml(cov.archiveLabel)}</code>`
                   : 'Coverage metrics recorded by worker'
             }</div>
           </div>
           <div class="badge-row">
             ${badgeHtml(cov.completionStatus.replace(/_/g, ' '), { bg: '#EEF2FF', fg: '#3730A3', border: '#C7D2FE' })}
           </div>
         </div>
         <div class="finding-body">
           <table class="meta-table">
             <tbody>
               <tr><th>Files Discovered / Scanned / Skipped</th><td>${cov.filesDiscovered} discovered · ${cov.filesScanned} UI source files scanned · ${cov.filesSkippedCount} skipped</td></tr>
               <tr><th>Pages Discovered / Scanned</th><td>${cov.pagesDiscovered} discovered · ${cov.pagesScanned} scanned in Playwright</td></tr>
               <tr><th>Elements Inspected &amp; Rules Executed</th><td>${cov.elementsInspected} element(s) inspected · ${cov.rulesExecuted.length} accessibility rule(s) evaluated (${escapeHtml(cov.rulesExecuted.slice(0, 14).join(', '))}${cov.rulesExecuted.length > 14 ? ` +${cov.rulesExecuted.length - 14} more` : ''})</td></tr>
               ${cov.filesSkipped.length > 0 ? `<tr><th>Sample Skipped Files &amp; Reasons</th><td>${escapeHtml(cov.filesSkipped.slice(0, 6).map((s) => `${s.path} (${s.reason})`).join('; '))}</td></tr>` : ''}
               ${cov.limitations.length > 0 ? `<tr><th>Scope Limitations</th><td>${escapeHtml(cov.limitations.join(' '))}</td></tr>` : ''}
             </tbody>
           </table>
           ${
             cov.modeCapabilities && cov.modeCapabilities.length > 0
               ? `<table style="margin-top:8px;"><thead><tr><th>Mode Capability</th><th>Status</th><th>Boundary Notes</th></tr></thead><tbody>${cov.modeCapabilities
                   .map(
                     (cap) =>
                       `<tr><td><strong>${escapeHtml(cap.capability)}</strong></td><td>${escapeHtml(cap.status.replace(/_/g, ' '))}</td><td>${escapeHtml(cap.detail)}</td></tr>`,
                   )
                   .join('')}</tbody></table>`
               : ''
           }
           ${
             wcagBreakdown.size > 0
               ? `<p class="small" style="margin-top:8px;"><strong>Issues Grouped by WCAG Criterion:</strong> ${escapeHtml(Array.from(wcagBreakdown.entries()).map(([k, v]) => `${k}: ${v}`).join(' · '))}</p>`
               : ''
           }
           ${
             issues.length === 0
               ? `<div class="callout callout-info" style="margin-top:8px;"><strong>Zero-Issue Coverage Explanation:</strong> ${cov.filesScanned} source file(s), ${cov.pagesScanned} page(s), and ${cov.elementsInspected} element(s) were inspected using ${cov.rulesExecuted.length} rule(s) with 0 automated findings triggered. Manual testing with keyboard navigation and screen readers remains necessary.</div>`
               : ''
           }
         </div>
       </div>`;

  const coverMethodology =
    assessment.source_type === 'url'
      ? 'Automated live-page inspection using Playwright Chromium with axe-core rule execution, computed accessibility-tree capture, and executable keyboard/ARIA interaction contracts.'
      : assessment.source_type === 'archive'
        ? 'Sandboxed static extraction and isolated build/server execution using Playwright Chromium with axe-core rules, semantic snapshot capture, and interaction contract checks.'
        : 'Repository source assessment combined with automated WCAG rule checks and evidence capture.';

  const findingsHtml =
    issues.length === 0
      ? `<div class="callout callout-info">
           <strong>0 automated findings recorded.</strong> Automated axe-core and Playwright rule checks found zero rule violations in the scanned state. This result does <em>not</em> certify WCAG conformance across untested user flows, states, or manual screen-reader checks.
         </div>`
      : issues
          .map((issue, idx) => {
            const linkedAi = insightsByIssueId.get(issue.id);
            const rationale = Array.isArray(issue.priority_rationale) ? issue.priority_rationale : [];
            const groups = Array.isArray(issue.affected_user_groups) ? issue.affected_user_groups : [];
            const remediationText =
              linkedAi?.recommended_approach ||
              (issue.evidence && typeof issue.evidence.helpUrl === 'string'
                ? `Review WCAG ${issue.wcag_criterion} guidance and rule reference: ${issue.evidence.helpUrl}`
                : `Resolve ${issue.rule_id} to satisfy WCAG ${issue.wcag_criterion} (${issue.wcag_level}) and re-verify in browser.`);

            return `
              <div class="finding-card">
                <div class="finding-header">
                  <div>
                    <span class="finding-index">#${idx + 1}</span>
                    <strong class="finding-title">${escapeHtml(issue.title)}</strong>
                  </div>
                  <div class="badge-row">
                    ${badgeHtml(issue.severity, severityColor(issue.severity))}
                    ${badgeHtml(`WCAG ${issue.wcag_criterion} (${issue.wcag_level})`, { bg: '#EEF2FF', fg: '#3730A3', border: '#C7D2FE' })}
                    ${badgeHtml(`Priority ${Number(issue.priority_score ?? 0).toFixed(0)}`, { bg: '#F1F5F9', fg: '#1E293B', border: '#CBD5E1' })}
                    ${badgeHtml(issue.resolution_status.replace(/_/g, ' '), { bg: '#F8FAFC', fg: '#475569', border: '#CBD5E1' })}
                  </div>
                </div>
                <div class="finding-body">
                  <p><strong>Description &amp; Rule:</strong> <code>${escapeHtml(issue.rule_id)}</code> (${escapeHtml(issue.origin)} · Category: ${escapeHtml(issue.category)})</p>
                  ${
                    rationale.length > 0
                      ? `<p><strong>Prioritisation Rationale:</strong> ${escapeHtml(rationale.join(' · '))}</p>`
                      : ''
                  }
                  <p><strong>Why It Matters to Users:</strong> ${escapeHtml(issue.human_impact_summary || 'Creates a deterministic accessibility barrier for assistive-technology or keyboard navigation.')}${
                    groups.length > 0 ? ` <em>Affected groups: ${escapeHtml(groups.join(', '))}.</em>` : ''
                  }</p>
                  <p><strong>Affected Element Selector:</strong> <code>${escapeHtml(issue.selector)}</code>${
                    issue.file_path ? ` · Source: <code>${escapeHtml(issue.file_path)}${issue.line_number ? `:${issue.line_number}` : ''}</code>` : ''
                  }</p>
                  ${
                    issue.dom_snippet
                      ? `<div class="code-label">Captured DOM Evidence</div><pre>${escapeHtml(issue.dom_snippet.slice(0, 800))}</pre>`
                      : ''
                  }
                  ${
                    issue.evidence &&
                    typeof issue.evidence.screenshotDataUrl === 'string' &&
                    issue.evidence.screenshotDataUrl.startsWith('data:image/jpeg;base64,')
                      ? `<div class="code-label">Highlighted Violation Screenshot Evidence</div><div style="margin-top:4px;"><img src="${issue.evidence.screenshotDataUrl}" alt="Highlighted accessibility issue screenshot for ${escapeHtml(issue.selector)}" style="max-width:100%;max-height:220px;border:1px solid #FCA5A5;border-radius:6px;" /></div>`
                      : ''
                  }
                  <p><strong>Suggested Remediation${linkedAi ? ' (AI-Assisted Suggestion)' : ''}:</strong> ${escapeHtml(remediationText)}</p>
                </div>
              </div>`;
          })
          .join('');

  const aiHtml =
    aiInsights.length === 0
      ? `<div class="callout callout-info">No AI-generated explanations were recorded for this assessment.</div>`
      : aiInsights
          .map((item) => {
            const pct = Math.round(Number(item.confidence_score ?? 0) * 100);
            const needs = Array.isArray(item.affected_user_needs) ? item.affected_user_needs : [];
            const caveats = Array.isArray(item.caveats) ? item.caveats : [];
            return `
              <div class="finding-card">
                <div class="finding-header">
                  <div>
                    <strong class="finding-title">${escapeHtml(item.issues?.title ?? `Issue ${item.issue_id}`)}</strong>
                    ${item.issues?.selector ? `<div class="muted small"><code>${escapeHtml(item.issues.selector)}</code></div>` : ''}
                  </div>
                  <div class="badge-row">
                    ${badgeHtml('AI-Generated Content', { bg: '#F5F3FF', fg: '#5B21B6', border: '#DDD6FE' })}
                    ${badgeHtml(`Confidence ${pct}% · ${item.model_name}`, { bg: '#F8FAFC', fg: '#334155', border: '#CBD5E1' })}
                  </div>
                </div>
                <div class="finding-body">
                  <p><strong>Barrier Explanation:</strong> ${escapeHtml(item.barrier_explanation)}</p>
                  <p><strong>Potential User Impact:</strong> ${needs.length > 0 ? escapeHtml(needs.join(', ')) : 'Not separately itemized beyond barrier explanation.'}</p>
                  <p><strong>Suggested Repair Approach:</strong> ${escapeHtml(item.recommended_approach)}</p>
                  ${
                    caveats.length > 0
                      ? `<p class="muted"><strong>Model Caveats:</strong> ${escapeHtml(caveats.join(' | '))}</p>`
                      : ''
                  }
                </div>
              </div>`;
          })
          .join('');

  const contractsHtml =
    interactionRuns.length === 0
      ? `<div class="callout callout-info">No executable interaction contract runs were recorded for this assessment.</div>`
      : `<table>
          <thead>
            <tr>
              <th>Contract</th>
              <th>Initial State</th>
              <th>Action Performed</th>
              <th>Expected Behaviour</th>
              <th>Observed Behaviour</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${interactionRuns
              .map((run) => {
                const c = run.interaction_contracts;
                const statusTone =
                  run.status === 'pass'
                    ? { bg: '#ECFDF5', fg: '#065F46', border: '#A7F3D0' }
                    : run.status === 'fail'
                      ? { bg: '#FEF2F2', fg: '#991B1B', border: '#FCA5A5' }
                      : { bg: '#FFFBEB', fg: '#92400E', border: '#FCD34D' };
                const expected = [c?.expected_transition, c?.expected_focus, c?.expected_feedback]
                  .filter(Boolean)
                  .join(' · ');
                const stepNotes = Array.isArray(run.evidence?.steps)
                  ? run.evidence.steps.map((s) => `${s.step}: ${s.passed ? 'OK' : 'FAIL'} (${s.detail})`).join('; ')
                  : '';
                return `<tr>
                  <td><strong>${escapeHtml(c?.name ?? 'Interaction Contract')}</strong><br><span class="muted small">${escapeHtml(c?.component_type ?? '')}</span></td>
                  <td>${escapeHtml(c?.initial_state ?? 'Not recorded')}</td>
                  <td>${escapeHtml(c?.user_action ?? 'Not recorded')}</td>
                  <td>${escapeHtml(expected || 'Not recorded')}</td>
                  <td>${escapeHtml(run.observed_behavior)}${stepNotes ? `<br><span class="muted small">Evidence: ${escapeHtml(stepNotes)}</span>` : ''}</td>
                  <td>${badgeHtml(run.status, statusTone)}</td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
        <p class="muted small">Interaction contract coverage depends on widgets detected in the rendered initial DOM. Absent widgets are recorded as <strong>inconclusive</strong> rather than passing.</p>`;

  const srHtml = !screenReaderSnapshot
    ? `<div class="callout callout-warn">
         <strong>No Playwright screen-reader semantics snapshot recorded for this assessment.</strong> Missing snapshot data must not be treated as a pass.
       </div>`
    : (() => {
        const treeNodes = screenReaderSnapshot.tree_snapshot ?? [];
        const landmarks = screenReaderSnapshot.landmarks ?? [];
        const headings = screenReaderSnapshot.headings ?? [];
        const focusOrder = screenReaderSnapshot.focus_order ?? [];
        const liveRegions = screenReaderSnapshot.live_regions ?? [];

        return `
          <div class="stat-grid">
            <div class="stat-box"><div class="stat-num">${treeNodes.length}</div><div class="stat-lbl">Top-Level Tree Nodes</div></div>
            <div class="stat-box"><div class="stat-num">${landmarks.length}</div><div class="stat-lbl">Landmarks</div></div>
            <div class="stat-box"><div class="stat-num">${headings.length}</div><div class="stat-lbl">Headings</div></div>
            <div class="stat-box"><div class="stat-num">${focusOrder.length}</div><div class="stat-lbl">Focusable Elements</div></div>
            <div class="stat-box"><div class="stat-num">${liveRegions.length}</div><div class="stat-lbl">ARIA Live Regions</div></div>
          </div>
          <p class="small"><strong>Captured Page URL:</strong> <code>${escapeHtml(screenReaderSnapshot.page_url)}</code> · <strong>Captured At:</strong> ${formatDateTime(screenReaderSnapshot.captured_at)}</p>
          ${
            headings.length > 0
              ? `<h3>Heading Structure</h3>
                 <table><thead><tr><th>Level</th><th>Text</th><th>Selector</th></tr></thead><tbody>
                 ${headings.slice(0, 20).map((h) => `<tr><td>H${h.level}</td><td>${escapeHtml(h.text || '(empty)')}</td><td><code>${escapeHtml(h.selector)}</code></td></tr>`).join('')}
                 </tbody></table>`
              : `<p class="muted small">No headings detected in captured DOM.</p>`
          }
          ${
            landmarks.length > 0
              ? `<h3>Landmarks &amp; ARIA Regions</h3>
                 <table><thead><tr><th>Role</th><th>Accessible Label</th><th>Selector</th></tr></thead><tbody>
                 ${landmarks.slice(0, 15).map((l) => `<tr><td>${escapeHtml(l.role)}</td><td>${escapeHtml(l.label ?? '—')}</td><td><code>${escapeHtml(l.selector)}</code></td></tr>`).join('')}
                 </tbody></table>`
              : `<p class="muted small">No landmark regions detected in captured DOM.</p>`
          }
          ${
            treeNodes.length > 0
              ? `<h3>Computed Accessible Names &amp; Roles (Sample)</h3>
                 <table><thead><tr><th>Role</th><th>Accessible Name</th><th>Focusable</th><th>Selector</th></tr></thead><tbody>
                 ${treeNodes.slice(0, 15).map((n) => `<tr><td>${escapeHtml(n.role ?? '—')}</td><td>${escapeHtml(n.accessibleName ?? '(none)')}</td><td>${n.focusable ? 'Yes' : 'No'}</td><td><code>${escapeHtml(n.selector ?? '')}</code></td></tr>`).join('')}
                 </tbody></table>`
              : ''
          }
          ${
            payload.keyboardAudit
              ? `<h3>Real Keyboard Interaction Recording (Live Tab Traversal)</h3>
                 <p class="small">Tab stops visited: <strong>${payload.keyboardAudit.tabSequence.length}</strong> · Shift+Tab verified: <strong>${payload.keyboardAudit.shiftTabVerified ? 'Yes' : 'No'}</strong> · Keyboard traps detected: <strong>${payload.keyboardAudit.keyboardTrapsDetected}</strong> · Missing visible focus indicators: <strong>${payload.keyboardAudit.missingFocusIndicatorCount}</strong></p>
                 <table><thead><tr><th>Step</th><th>Element</th><th>Name</th><th>Focus Visible</th><th>Box Visible</th><th>Trapped</th></tr></thead><tbody>
                 ${payload.keyboardAudit.tabSequence.slice(0, 15).map((s) => `<tr><td>${s.step}</td><td><code>${escapeHtml(s.selector)}</code></td><td>${escapeHtml(s.name || '(unlabelled)')}</td><td>${s.focusVisible ? 'Yes' : 'No'}</td><td>${s.visibleBox ? 'Yes' : 'Hidden'}</td><td>${s.trapped ? 'TRAP' : 'No'}</td></tr>`).join('')}
                 </tbody></table>`
              : ''
          }
          <div class="callout callout-warn">
            <strong>Manual Assistive-Technology Validation Status:</strong> Not manually verified. Chromium/Playwright accessibility snapshots inspect computed browser semantics only and are <strong>not</strong> recordings or guarantees of actual NVDA, JAWS, or VoiceOver announcements.
          </div>`;
      })();

  const remediationHtml =
    repairProposals.length === 0
      ? `<div class="callout callout-info">No source-code repair proposals or developer approval decisions were recorded for this assessment. (URL-only scans do not have repository write access unless an archive or GitHub source is connected.)</div>`
      : repairProposals
          .map((p) => {
            const decisions = p.repair_decisions ?? [];
            const sideEffects = Array.isArray(p.potential_side_effects) ? p.potential_side_effects : [];
            return `
              <div class="finding-card">
                <div class="finding-header">
                  <div>
                    <strong class="finding-title"><code>${escapeHtml(p.file_path)}</code></strong>
                    <div class="muted small">Proposal ID: ${escapeHtml(p.id)} · Created ${formatDateTime(p.created_at)}</div>
                  </div>
                  <div class="badge-row">
                    ${badgeHtml(p.lifecycle_status, { bg: '#EEF2FF', fg: '#3730A3', border: '#C7D2FE' })}
                    ${badgeHtml(`AI Confidence ${Math.round(Number(p.ai_confidence ?? 0.5) * 100)}%`, { bg: '#F8FAFC', fg: '#334155', border: '#CBD5E1' })}
                  </div>
                </div>
                <div class="finding-body">
                  <p><strong>Repair Rationale:</strong> ${escapeHtml(p.ai_explanation)} Expected delta: ${escapeHtml(p.expected_improvement)}</p>
                  ${sideEffects.length > 0 ? `<p><strong>Potential Side Effects:</strong> ${escapeHtml(sideEffects.join('; '))}</p>` : ''}
                  ${
                    decisions.length > 0
                      ? `<p><strong>Developer Decisions:</strong> ${decisions.map((d) => `${escapeHtml(d.decision)} (${formatDateTime(d.created_at)})${d.reason_or_guidance ? `: ${escapeHtml(d.reason_or_guidance)}` : ''}`).join(' | ')}</p>`
                      : `<p><strong>Developer Decisions:</strong> Awaiting explicit developer approval/rejection.</p>`
                  }
                  <div class="code-label">Proposed Patch Diff Excerpt</div>
                  <pre>${escapeHtml((p.diff_patch || '').slice(0, 1400))}</pre>
                </div>
              </div>`;
          })
          .join('');

  const verificationHtml =
    verificationRuns.length === 0
      ? `<div class="callout callout-info">No post-repair verification runs have been executed for this assessment yet. All repairs remain unverified until isolated build, axe-core rescan, interaction contract replay, and regression suites execute and pass.</div>`
      : verificationRuns
          .map((v) => {
            const checks = Array.isArray(v.checks) ? v.checks : [];
            const outcomeTone =
              v.outcome === 'fixed_and_verified'
                ? { bg: '#ECFDF5', fg: '#065F46', border: '#A7F3D0' }
                : v.outcome === 'regression_detected' || v.outcome === 'verification_failed'
                  ? { bg: '#FEF2F2', fg: '#991B1B', border: '#FCA5A5' }
                  : { bg: '#FFFBEB', fg: '#92400E', border: '#FCD34D' };
            return `
              <div class="finding-card">
                <div class="finding-header">
                  <div>
                    <strong class="finding-title">Verification Run ${escapeHtml(v.id.slice(0, 8))}</strong>
                    <div class="muted small">Started ${formatDateTime(v.started_at)}${v.completed_at ? ` · Completed ${formatDateTime(v.completed_at)}` : ''}</div>
                  </div>
                  <div class="badge-row">
                    ${badgeHtml(v.outcome.replace(/_/g, ' '), outcomeTone)}
                    ${badgeHtml(`Build: ${v.build_status}`, { bg: '#F8FAFC', fg: '#334155', border: '#CBD5E1' })}
                  </div>
                </div>
                <div class="finding-body">
                  ${v.failure_details ? `<p class="error-text"><strong>Failure Details:</strong> ${escapeHtml(v.failure_details)}</p>` : ''}
                  ${
                    checks.length > 0
                      ? `<table>
                           <thead><tr><th>Verification Layer</th><th>Status</th><th>Evidence &amp; Before/After Notes</th></tr></thead>
                           <tbody>
                             ${checks
                               .map((c) => {
                                 const tone =
                                   c.status === 'passed'
                                     ? { bg: '#ECFDF5', fg: '#065F46', border: '#A7F3D0' }
                                     : c.status === 'failed'
                                       ? { bg: '#FEF2F2', fg: '#991B1B', border: '#FCA5A5' }
                                       : { bg: '#F8FAFC', fg: '#475569', border: '#CBD5E1' };
                                 const details = [
                                   c.evidenceSummary,
                                   c.beforeSummary && `Before: ${c.beforeSummary}`,
                                   c.afterSummary && `After: ${c.afterSummary}`,
                                   c.screenshotUnavailableReason,
                                   c.failureDetails && `Failure: ${c.failureDetails}`,
                                 ]
                                   .filter(Boolean)
                                   .join(' · ');
                                 const comparisonImgs =
                                   c.beforeScreenshotDataUrl || c.afterScreenshotDataUrl
                                     ? `<div style="display:flex;gap:8px;margin-top:6px;">${
                                         c.beforeScreenshotDataUrl
                                           ? `<div><div class="muted small">Pre-Repair Baseline</div><img src="${c.beforeScreenshotDataUrl}" alt="Pre-repair baseline" style="max-width:220px;max-height:130px;border:1px solid #CBD5E1;border-radius:4px;" /></div>`
                                           : ''
                                       }${
                                         c.afterScreenshotDataUrl
                                           ? `<div><div class="muted small">Post-Repair Verification</div><img src="${c.afterScreenshotDataUrl}" alt="Post-repair verification" style="max-width:220px;max-height:130px;border:1px solid #A7F3D0;border-radius:4px;" /></div>`
                                           : ''
                                       }</div>`
                                     : '';
                                 return `<tr><td><strong>${escapeHtml(c.name)}</strong><br><span class="muted small">${escapeHtml(c.suite)}</span></td><td>${badgeHtml(c.status, tone)}</td><td>${escapeHtml(details || 'Not run')}${comparisonImgs}</td></tr>`;
                               })
                               .join('')}
                           </tbody>
                         </table>`
                      : `<p class="muted">No individual layer check results persisted.</p>`
                  }
                </div>
              </div>`;
          })
          .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>AccessAble Audit Report — ${escapeHtml(project.name)}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: "Inter", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif;
    color: #0F172A;
    font-size: 11px;
    line-height: 1.55;
    background: #FFFFFF;
  }
  code, pre {
    font-family: "JetBrains Mono", "Cascadia Mono", Consolas, monospace;
  }
  code {
    background: #F1F5F9;
    padding: 1px 4px;
    border-radius: 3px;
    font-size: 10px;
    word-break: break-word;
  }
  pre {
    background: #0F172A;
    color: #E2E8F0;
    padding: 10px 12px;
    border-radius: 6px;
    font-size: 9.5px;
    line-height: 1.45;
    overflow-x: auto;
    white-space: pre-wrap;
    word-break: break-word;
    margin: 6px 0 8px 0;
  }
  .cover {
    page-break-after: always;
    padding: 24px 0 12px 0;
  }
  .brand-pill {
    display: inline-block;
    background: #1E1B4B;
    color: #FFFFFF;
    padding: 5px 12px;
    border-radius: 6px;
    font-weight: 700;
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .cover h1 {
    font-size: 26px;
    line-height: 1.2;
    margin: 18px 0 8px 0;
    color: #0F172A;
  }
  .cover-sub {
    font-size: 13px;
    color: #475569;
    margin-bottom: 24px;
  }
  .meta-table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 16px;
  }
  .meta-table th, .meta-table td {
    border: 1px solid #E2E8F0;
    padding: 8px 10px;
    text-align: left;
    vertical-align: top;
  }
  .meta-table th {
    width: 28%;
    background: #F8FAFC;
    color: #334155;
    font-weight: 600;
  }
  h2 {
    font-size: 16px;
    color: #0F172A;
    border-bottom: 2px solid #4F46E5;
    padding-bottom: 5px;
    margin: 22px 0 10px 0;
    page-break-after: avoid;
  }
  h3 {
    font-size: 12.5px;
    color: #1E293B;
    margin: 14px 0 6px 0;
    page-break-after: avoid;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 8px 0 12px 0;
    font-size: 10px;
  }
  thead { display: table-header-group; }
  th, td {
    border: 1px solid #CBD5E1;
    padding: 6px 8px;
    text-align: left;
    vertical-align: top;
  }
  th {
    background: #F1F5F9;
    color: #1E293B;
    font-weight: 600;
  }
  .stat-grid {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 8px;
    margin: 10px 0 12px 0;
  }
  .stat-box {
    border: 1px solid #CBD5E1;
    border-radius: 8px;
    padding: 8px 10px;
    background: #F8FAFC;
    text-align: center;
  }
  .stat-num { font-size: 18px; font-weight: 700; color: #0F172A; }
  .stat-lbl { font-size: 9.5px; color: #475569; margin-top: 2px; }
  .finding-card {
    border: 1px solid #CBD5E1;
    border-radius: 8px;
    margin-bottom: 12px;
    break-inside: avoid;
  }
  .finding-header {
    background: #F8FAFC;
    border-bottom: 1px solid #E2E8F0;
    padding: 8px 12px;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
  }
  .finding-index {
    color: #4F46E5;
    font-weight: 700;
    margin-right: 6px;
  }
  .finding-title { font-size: 12px; color: #0F172A; }
  .badge-row { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; }
  .finding-body { padding: 8px 12px; }
  .finding-body p { margin: 4px 0; }
  .code-label { font-size: 9.5px; font-weight: 600; color: #475569; margin-top: 6px; }
  .callout {
    border-radius: 8px;
    padding: 10px 12px;
    margin: 10px 0;
    font-size: 10.5px;
    break-inside: avoid;
  }
  .callout-info { background: #F8FAFC; border: 1px solid #CBD5E1; color: #334155; }
  .callout-warn { background: #FFFBEB; border: 1px solid #FCD34D; color: #78350F; }
  .callout-ai { background: #F5F3FF; border: 1px solid #DDD6FE; color: #4C1D95; }
  .muted { color: #64748B; }
  .small { font-size: 9.5px; }
  .error-text { color: #991B1B; }
  .section-break { page-break-before: auto; }
</style>
</head>
<body>
  <!-- 1. Cover and Assessment Information -->
  <section class="cover">
    <div class="brand-pill">AccessAble Accessibility Audit Report</div>
    <h1>${escapeHtml(project.name)}</h1>
    <p class="cover-sub">Structured WCAG Engineering Audit &amp; Verification Record — Understand Accessibility. Repair with Confidence.</p>

    <table class="meta-table">
      <tbody>
        <tr><th>Project Name</th><td>${escapeHtml(project.name)}</td></tr>
        <tr><th>Target Website / Source</th><td><code>${escapeHtml(targetDisplay)}</code> (${escapeHtml(assessment.source_type)})</td></tr>
        <tr><th>Assessment Identifier</th><td><code>${escapeHtml(assessment.id)}</code></td></tr>
        <tr><th>Project Identifier</th><td><code>${escapeHtml(project.id)}</code></td></tr>
        <tr><th>Assessment Date &amp; Time</th><td>Started: ${formatDateTime(assessment.created_at)}<br>Completed: ${formatDateTime(assessment.completed_at)}</td></tr>
        <tr><th>Assessment Status</th><td>${escapeHtml(assessment.status.toUpperCase())}${assessment.error_message ? ` — ${escapeHtml(assessment.error_message)}` : ''}</td></tr>
        <tr><th>WCAG Target Level</th><td>WCAG ${escapeHtml(assessment.wcag_level)}</td></tr>
        <tr><th>Viewport Coverage</th><td>${assessment.source_type === 'url' ? 'Desktop (1440×900) primary browser context per runner configuration' : 'Isolated static build / localhost headless Chromium (1440×900)'}</td></tr>
        <tr><th>Assessment Methodology</th><td>${escapeHtml(coverMethodology)}</td></tr>
        <tr><th>Report Export Timestamp</th><td>${formatDateTime(payload.exportedAt)}</td></tr>
      </tbody>
    </table>

    <div class="callout callout-warn" style="margin-top:20px;">
      <strong>Compliance &amp; Evidence Notice:</strong> This report reflects persisted telemetry only. Automated checks cannot verify all WCAG success criteria, and passing automated rules or passing post-repair tests does not substitute for manual assistive-technology testing with real users.
    </div>
  </section>

  <!-- 2. Executive Summary -->
  <h2>2. Executive Summary</h2>
  <p>
    This audit evaluated <strong>${escapeHtml(project.name)}</strong> (<code>${escapeHtml(targetDisplay)}</code>) targeting <strong>WCAG ${escapeHtml(assessment.wcag_level)}</strong>.
    A total of <strong>${issues.length}</strong> deterministic accessibility finding(s), <strong>${aiInsights.length}</strong> AI-generated explanation(s),
    <strong>${interactionRuns.length}</strong> interaction contract run(s), and <strong>${verificationRuns.length}</strong> post-repair verification run(s) are recorded for this assessment.
  </p>

  <div class="stat-grid">
    <div class="stat-box"><div class="stat-num">${issues.length}</div><div class="stat-lbl">Total Findings</div></div>
    <div class="stat-box"><div class="stat-num" style="color:#991B1B;">${severityCounts.critical}</div><div class="stat-lbl">Critical</div></div>
    <div class="stat-box"><div class="stat-num" style="color:#92400E;">${severityCounts.serious}</div><div class="stat-lbl">Serious</div></div>
    <div class="stat-box"><div class="stat-num" style="color:#1E40AF;">${severityCounts.moderate}</div><div class="stat-lbl">Moderate</div></div>
    <div class="stat-box"><div class="stat-num" style="color:#475569;">${severityCounts.minor}</div><div class="stat-lbl">Minor</div></div>
  </div>
  ${coverageHtml}

  <h3>Most Important Accessibility Barriers</h3>
  ${
    topBarriers.length === 0
      ? `<p class="muted">No automated rule barriers were detected in this assessment run.</p>`
      : `<table>
           <thead><tr><th>Priority Score</th><th>Severity</th><th>WCAG</th><th>Barrier</th><th>Selector</th></tr></thead>
           <tbody>
             ${topBarriers
               .map(
                 (b) => `<tr>
                   <td><strong>${Number(b.priority_score ?? 0).toFixed(0)}</strong></td>
                   <td>${badgeHtml(b.severity, severityColor(b.severity))}</td>
                   <td>${escapeHtml(b.wcag_criterion)} (${escapeHtml(b.wcag_level)})</td>
                   <td>${escapeHtml(b.title)}</td>
                   <td><code>${escapeHtml(b.selector)}</code></td>
                 </tr>`,
               )
               .join('')}
           </tbody>
         </table>`
  }
  <p class="small muted"><strong>Scope &amp; Limitations:</strong> Findings reflect the rendered DOM state reachable at the time of inspection. Authenticated workflows, multi-step state transitions outside built-in contracts, and subjective content quality require manual review.</p>

  <!-- 3. Accessibility Findings -->
  <h2>3. Accessibility Findings (Deterministic Rule &amp; Contract Evidence)</h2>
  ${findingsHtml}

  <!-- 4. AI-Generated Explanations -->
  <h2>4. AI-Generated Explanations</h2>
  <div class="callout callout-ai">
    <strong>Epistemic Boundary — Probabilistic AI Guidance Only:</strong> Items in this section were synthesized by Gemini from captured DOM evidence. They represent developer guidance with confidence metadata and caveats, and are <strong>never</strong> proof of WCAG compliance or functional correctness.
  </div>
  ${aiHtml}

  <!-- 5. Interaction Contract Results -->
  <h2>5. Interaction Contract Results (${contractStats.pass} Pass · ${contractStats.fail} Fail · ${contractStats.inconclusive} Inconclusive)</h2>
  ${contractsHtml}

  <!-- 6. Screen-Reader Semantics -->
  <h2>6. Screen-Reader Semantics &amp; Assistive-Technology Boundaries</h2>
  ${srHtml}

  <!-- 7. Remediation History -->
  <h2>7. Remediation History &amp; Developer Approval Decisions</h2>
  ${remediationHtml}

  <!-- 8. Verification Results -->
  <h2>8. Verification Results</h2>
  ${verificationHtml}

  <!-- 9. Final Assessment Summary -->
  <h2>9. Final Assessment Summary</h2>
  <table>
    <thead>
      <tr>
        <th>Outcome Classification</th>
        <th>Count</th>
        <th>Interpretation</th>
      </tr>
    </thead>
    <tbody>
      <tr><td>Fixed and Verified</td><td><strong>${finalCounts.fixed_and_verified}</strong></td><td>Passed isolated build, targeted axe-core rescan, interaction contract replay, and regression suites.</td></tr>
      <tr><td>Partially Fixed</td><td><strong>${finalCounts.partially_fixed}</strong></td><td>Target rule improved, but secondary issues or incomplete checks remain.</td></tr>
      <tr><td>Unresolved</td><td><strong>${finalCounts.unresolved}</strong></td><td>Open findings or repairs that have not passed verification.</td></tr>
      <tr><td>Verification Failed</td><td><strong>${finalCounts.verification_failed}</strong></td><td>Isolated build or automated post-patch checks failed.</td></tr>
      <tr><td>Regression Detected</td><td><strong>${finalCounts.regression_detected}</strong></td><td>Post-repair scan detected newly introduced rule or interaction failures.</td></tr>
      <tr><td>Inconclusive</td><td><strong>${finalCounts.inconclusive}</strong></td><td>Target could not be definitively verified (e.g., absent interactive widget or unexecuted verification).</td></tr>
    </tbody>
  </table>
  <p class="small"><strong>Overall Posture:</strong> ${
    hasVerifiedFix
      ? 'One or more approved repairs passed automated verification; manual review remains recommended before release.'
      : issues.length === 0
        ? 'No automated WCAG rule violations detected in the scanned state; manual WCAG and assistive-technology review still required.'
        : `${issues.length} finding(s) recorded and not yet verified as fully resolved across automated verification layers.`
  }</p>

  <!-- 10. Methodology and Limitations -->
  <h2>10. Methodology and Limitations</h2>
  <table class="meta-table">
    <tbody>
      <tr><th>Tools &amp; Browser Environment</th><td>Engine: Playwright Chromium headless browser (${escapeHtml(assessment.playwright_version ?? 'playwright')}) · Rules Engine: axe-core (${escapeHtml(assessment.axe_version ?? 'version recorded in scan metadata')}) · Server-side AI Synthesis: Gemini (${aiInsights[0]?.model_name ? escapeHtml(aiInsights[0].model_name) : 'not invoked / 0 insights'})</td></tr>
      <tr><th>Automated Testing Limitations</th><td>Automated WCAG rules typically verify programmatic properties (contrast ratios, labels, ARIA attributes, structural roles) and cannot validate meaningful alt text clarity, logical reading order quality, focus visibility aesthetics, cognitive load, or multi-step custom flows.</td></tr>
      <tr><th>Manual Testing Status</th><td><strong>Not Recorded / Pending Manual Sign-Off.</strong> No manual assistive-technology verification session is claimed in this report.</td></tr>
      <tr><th>Screen-Reader Snapshot Disclaimer</th><td><strong>Chromium/Playwright accessibility tree snapshots are semantic inspections, NOT actual NVDA, JAWS, or VoiceOver testing.</strong> Keyboard and screen-reader announcements vary across browser/OS/AT combinations and must be tested manually before compliance claims.</td></tr>
    </tbody>
  </table>
</body>
</html>`;
}

export async function generateAuditReportPdf(payload: AuditReportPayload): Promise<Buffer> {
  const html = buildAuditReportHtml(payload);
  const logPrefix = `[pdf-report:${payload.assessment.id}]`;

  return withHeavyJobLock(
    {
      type: 'pdf_report',
      id: payload.assessment.id,
      label: payload.project.name,
    },
    async () => {
      const startedAt = Date.now();
      let browser: Awaited<ReturnType<typeof launchAuditBrowser>> | null = null;
      let page: Awaited<ReturnType<Awaited<ReturnType<typeof launchAuditBrowser>>['newPage']>> | null = null;

      try {
        console.log(`${logPrefix} started ${formatMemoryForLog()}`);
        browser = await launchAuditBrowser();
        registerActiveBrowser(browser, async () => {
          await closeBrowserSafely(browser, undefined, page, { closeTimeoutMs: 1500, label: logPrefix });
        });
        page = await browser.newPage();
        page.setDefaultTimeout(20000);
        await page.setContent(html, { waitUntil: 'load' });

        const headerTemplate = `
      <div style="width:100%;font-size:8px;font-family:sans-serif;color:#64748B;padding:0 14mm;display:flex;justify-content:space-between;border-bottom:1px solid #E2E8F0;padding-bottom:3px;">
        <span>AccessAble Accessibility Audit — ${escapeHtml(payload.project.name)}</span>
        <span>WCAG ${escapeHtml(payload.assessment.wcag_level)} · ${escapeHtml(payload.assessment.id.slice(0, 8))}</span>
      </div>`;

        const footerTemplate = `
      <div style="width:100%;font-size:8px;font-family:sans-serif;color:#64748B;padding:0 14mm;display:flex;justify-content:space-between;border-top:1px solid #E2E8F0;padding-top:3px;">
        <span>Generated ${escapeHtml(formatDateTime(payload.exportedAt))} · Automated findings &amp; AI guidance require manual verification</span>
        <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
      </div>`;

        const pdfBytes = await page.pdf({
          format: 'A4',
          printBackground: true,
          displayHeaderFooter: true,
          headerTemplate,
          footerTemplate,
          margin: {
            top: '18mm',
            bottom: '18mm',
            left: '14mm',
            right: '14mm',
          },
        });

        console.log(
          `${logPrefix} completed bytes=${pdfBytes.byteLength} durationMs=${Date.now() - startedAt} ${formatMemoryForLog()}`,
        );
        return Buffer.from(pdfBytes);
      } finally {
        await closeBrowserSafely(browser, undefined, page, { label: logPrefix });
      }
    },
  );
}

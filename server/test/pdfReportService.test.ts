import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAuditReportHtml,
  generateAuditReportPdf,
  type AuditReportPayload,
} from '../src/services/pdfReportService.ts';

function createSamplePayload(): AuditReportPayload {
  return {
    exportedAt: '2026-12-04T00:15:00.000Z',
    project: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Demo Commerce Portal <script>alert(1)</script>',
      source_type: 'url',
      target_url: 'https://www.w3.org/WAI/demos/bad/before/home.html',
    },
    assessment: {
      id: '22222222-2222-4222-8222-222222222222',
      project_id: '11111111-1111-4111-8111-111111111111',
      source_type: 'url',
      target_label: 'https://www.w3.org/WAI/demos/bad/before/home.html',
      wcag_level: '2.2-AA',
      status: 'completed',
      axe_version: '4.10.2',
      playwright_version: 'playwright',
      created_at: '2026-12-04T00:10:00.000Z',
      completed_at: '2026-12-04T00:10:12.000Z',
    },
    issues: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        rule_id: 'image-alt',
        title: 'Images must have alternative text',
        severity: 'critical',
        priority_score: 92,
        priority_rationale: ['Critical impact', 'Affects primary header navigation'],
        blocks_critical_task: true,
        frequency_count: 3,
        finding_confidence: 1,
        category: 'media',
        wcag_criterion: '1.1.1',
        wcag_level: 'A',
        origin: 'deterministic_axe',
        resolution_status: 'open',
        selector: 'img.hero-banner',
        dom_snippet: '<img class="hero-banner" src="banner.jpg">',
        human_impact_summary: 'Screen-reader users hear only the raw image filename.',
        affected_user_groups: ['Blind users', 'Screen reader users'],
      },
    ],
    aiInsights: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        issue_id: '33333333-3333-4333-8333-333333333333',
        model_name: 'gemini-3.5-flash',
        confidence_score: 0.91,
        barrier_explanation: 'Informative banner lacks an alt attribute.',
        affected_user_needs: ['Descriptive text alternatives'],
        recommended_approach: 'Add concise descriptive alt text reflecting banner purpose.',
        caveats: ['Verify whether image is purely decorative before authoring alt copy.'],
        generated_at: '2026-12-04T00:10:10.000Z',
        issues: {
          title: 'Images must have alternative text',
          selector: 'img.hero-banner',
        },
      },
    ],
    interactionRuns: [
      {
        id: '55555555-5555-4555-8555-555555555555',
        status: 'inconclusive',
        observed_behavior: 'No modal dialog trigger matched on initial page state.',
        executed_at: '2026-12-04T00:10:08.000Z',
        interaction_contracts: {
          name: 'Modal Focus Containment & Escape Dismiss',
          component_type: 'modal_dialog',
          initial_state: 'Trigger visible',
          user_action: 'Press Enter, then Escape',
          expected_transition: 'Modal opens and closes cleanly',
          expected_focus: 'Focus moves inside modal and restores to trigger',
          expected_feedback: 'aria-modal announced',
        },
      },
    ],
    screenReaderSnapshot: {
      page_url: 'https://www.w3.org/WAI/demos/bad/before/home.html',
      captured_at: '2026-12-04T00:10:06.000Z',
      tree_snapshot: [{ role: 'heading', accessibleName: 'Welcome', focusable: false, selector: 'h1' }],
      landmarks: [{ role: 'main', label: null, selector: 'main' }],
      headings: [{ level: 1, text: 'Welcome', selector: 'h1' }],
      focus_order: [{ order: 1, role: 'link', name: 'Home', selector: 'a.home' }],
      live_regions: [],
    },
    repairProposals: [],
    verificationRuns: [],
  };
}

describe('pdfReportService', () => {
  it('escapes untrusted strings and renders all 10 required audit sections honestly', () => {
    const html = buildAuditReportHtml(createSamplePayload());

    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('2. Executive Summary'));
    assert.ok(html.includes('3. Accessibility Findings'));
    assert.ok(html.includes('4. AI-Generated Explanations'));
    assert.ok(html.includes('5. Interaction Contract Results'));
    assert.ok(html.includes('6. Screen-Reader Semantics'));
    assert.ok(html.includes('7. Remediation History'));
    assert.ok(html.includes('8. Verification Results'));
    assert.ok(html.includes('9. Final Assessment Summary'));
    assert.ok(html.includes('10. Methodology and Limitations'));
    assert.ok(html.includes('NOT actual NVDA, JAWS, or VoiceOver testing'));
    assert.ok(html.includes('AI-Generated Content'));
  });

  it('generates a valid multi-section PDF buffer via headless Chromium', async () => {
    const buffer = await generateAuditReportPdf(createSamplePayload());

    assert.equal(Buffer.isBuffer(buffer), true);
    assert.equal(buffer.subarray(0, 5).toString('utf8'), '%PDF-');
    assert.ok(buffer.length > 10_000, `Expected substantial PDF byte size, got ${buffer.length}`);
  });
});

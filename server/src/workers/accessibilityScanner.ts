import fs from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { computeIssuePriority } from '../lib/prioritisation.ts';
import {
  runInteractionContracts,
  type InteractionContractExecutionResult,
} from './interactionContractRunner.ts';

export type WcagTarget = '2.1-AA' | '2.2-AA' | '2.2-AAA';

export interface ScannedIssue {
  ruleId: string;
  title: string;
  severity: 'critical' | 'serious' | 'moderate' | 'minor';
  priorityScore: number;
  priorityRationale: string[];
  blocksCriticalTask: boolean;
  frequencyCount: number;
  findingConfidence: number;
  category: 'semantics' | 'keyboard' | 'contrast' | 'forms' | 'aria' | 'media' | 'structure';
  wcagCriterion: string;
  wcagLevel: 'A' | 'AA' | 'AAA';
  origin: 'deterministic_axe' | 'deterministic_playwright' | 'interaction_contract';
  selector: string;
  domSnippet: string;
  pageUrl: string;
  humanImpactSummary: string;
  affectedUserGroups: string[];
  evidence: Record<string, unknown>;
}

export interface CapturedScreenReaderSnapshot {
  pageUrl: string;
  capturedAt: string;
  landmarks: Array<{ role: string; label: string | null; selector: string }>;
  headings: Array<{ level: number; text: string; selector: string }>;
  focusOrder: Array<{ order: number; role: string; name: string | null; selector: string }>;
  liveRegions: Array<{ mode: 'polite' | 'assertive'; selector: string; currentText: string }>;
  tree: Array<{
    id: string;
    role: string;
    accessibleName: string | null;
    description: string | null;
    states: Record<string, string | boolean>;
    headingLevel?: number;
    landmarkType?: string;
    liveRegion?: 'off' | 'polite' | 'assertive';
    focusable: boolean;
    tabIndex?: number;
    selector: string;
    children: unknown[];
  }>;
}

export interface ScanExecutionResult {
  pageUrl: string;
  pageTitle: string;
  axeVersion: string;
  issues: ScannedIssue[];
  screenReaderSnapshot: CapturedScreenReaderSnapshot;
  interactionContracts: InteractionContractExecutionResult[];
}

const KNOWN_WINDOWS_BROWSERS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];

export function resolveChromiumExecutablePath(): string | undefined {
  const explicit = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (explicit && fs.existsSync(explicit)) return explicit;
  for (const candidate of KNOWN_WINDOWS_BROWSERS) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function isPlaywrightBrowserAvailable(): boolean {
  if (resolveChromiumExecutablePath()) return true;
  try {
    const defaultPath = chromium.executablePath();
    return Boolean(defaultPath && fs.existsSync(defaultPath));
  } catch {
    return false;
  }
}

export async function launchAuditBrowser(): Promise<Browser> {
  const executablePath = resolveChromiumExecutablePath();
  if (executablePath) {
    return chromium.launch({ headless: true, executablePath });
  }
  return chromium.launch({ headless: true });
}

function axeTagsForWcagLevel(level: WcagTarget): string[] {
  if (level === '2.1-AA') return ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
  if (level === '2.2-AAA') {
    return ['wcag2a', 'wcag2aa', 'wcag2aaa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
  }
  return ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
}

function extractWcagMetadata(tags: string[]): { criterion: string; level: 'A' | 'AA' | 'AAA' } {
  let criterion = '4.1.2';
  for (const tag of tags) {
    const match = /^wcag(\d)(\d)(\d+)$/.exec(tag);
    if (match) {
      criterion = `${match[1]}.${match[2]}.${match[3]}`;
      break;
    }
  }
  const level: 'A' | 'AA' | 'AAA' = tags.some((t) => t.endsWith('aaa'))
    ? 'AAA'
    : tags.some((t) => t.endsWith('aa'))
      ? 'AA'
      : 'A';
  return { criterion, level };
}

function mapAxeCategory(
  ruleId: string,
  tags: string[],
): ScannedIssue['category'] {
  if (ruleId.includes('contrast') || tags.includes('cat.color')) return 'contrast';
  if (tags.includes('cat.forms') || ruleId.includes('label')) return 'forms';
  if (tags.includes('cat.keyboard') || ruleId.includes('focus') || ruleId.includes('tabindex')) {
    return 'keyboard';
  }
  if (tags.includes('cat.aria') || ruleId.startsWith('aria-')) return 'aria';
  if (tags.includes('cat.text-alternatives') || ruleId.includes('image') || ruleId.includes('video')) {
    return 'media';
  }
  if (tags.includes('cat.structure') || ruleId.includes('heading') || ruleId.includes('landmark')) {
    return 'structure';
  }
  return 'semantics';
}

function inferAffectedUserGroups(category: ScannedIssue['category']): string[] {
  switch (category) {
    case 'contrast':
      return ['Low-vision users', 'Color-vision deficiency users'];
    case 'keyboard':
      return ['Keyboard-only users', 'Motor-impaired users', 'Screen reader users'];
    case 'aria':
    case 'semantics':
    case 'structure':
      return ['Blind users', 'Screen reader users'];
    case 'forms':
      return ['Screen reader users', 'Cognitive & motor-impaired users'];
    case 'media':
      return ['Blind users', 'Deaf/hard-of-hearing users'];
  }
}

async function captureScreenReaderSemantics(
  page: Page,
  pageUrl: string,
): Promise<CapturedScreenReaderSnapshot> {
  const capturedAt = new Date().toISOString();

  const semanticData = await page.evaluate(() => {
    function buildSelector(el: Element): string {
      if (el.id) return `#${el.id}`;
      const tag = el.tagName.toLowerCase();
      const cls =
        typeof el.className === 'string' && el.className.trim()
          ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}`
          : '';
      return `${tag}${cls}`;
    }

    function computeAccessibleName(el: Element): string | null {
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const text = labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
          .filter(Boolean)
          .join(' ');
        if (text) return text;
      }

      const alt = el.getAttribute('alt');
      if (alt && alt.trim()) return alt.trim();

      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
        if (el.id) {
          const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (label?.textContent?.trim()) return label.textContent.trim();
        }
        const parentLabel = el.closest('label');
        if (parentLabel?.textContent?.trim()) return parentLabel.textContent.trim();
      }

      const text = el.textContent?.trim();
      return text ? text.slice(0, 120) : null;
    }

    const landmarkSelectors =
      'header, nav, main, aside, footer, [role="banner"], [role="navigation"], [role="main"], [role="complementary"], [role="contentinfo"], [role="region"][aria-label], [role="region"][aria-labelledby]';
    const landmarks = Array.from(document.querySelectorAll(landmarkSelectors))
      .slice(0, 40)
      .map((el) => {
        const tag = el.tagName.toLowerCase();
        const role =
          el.getAttribute('role') ??
          (tag === 'header'
            ? 'banner'
            : tag === 'nav'
              ? 'navigation'
              : tag === 'main'
                ? 'main'
                : tag === 'aside'
                  ? 'complementary'
                  : tag === 'footer'
                    ? 'contentinfo'
                    : 'region');
        return {
          role,
          label: computeAccessibleName(el),
          selector: buildSelector(el),
        };
      });

    const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]'))
      .slice(0, 80)
      .map((el) => {
        const tagMatch = /^H([1-6])$/.exec(el.tagName);
        const ariaLevel = Number(el.getAttribute('aria-level'));
        const level = tagMatch ? Number(tagMatch[1]) : Number.isFinite(ariaLevel) && ariaLevel > 0 ? ariaLevel : 2;
        return {
          level,
          text: (el.textContent ?? '').trim().slice(0, 140),
          selector: buildSelector(el),
        };
      });

    const focusableSelector =
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusOrder = Array.from(document.querySelectorAll(focusableSelector))
      .slice(0, 80)
      .map((el, idx) => ({
        order: idx + 1,
        role:
          el.getAttribute('role') ??
          (el.tagName === 'A'
            ? 'link'
            : el.tagName === 'BUTTON'
              ? 'button'
              : el.tagName === 'INPUT'
                ? 'textbox'
                : el.tagName.toLowerCase()),
        name: computeAccessibleName(el),
        selector: buildSelector(el),
      }));

    const liveRegions = Array.from(
      document.querySelectorAll('[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"]'),
    )
      .slice(0, 30)
      .map((el) => {
        const attr = el.getAttribute('aria-live');
        const role = el.getAttribute('role');
        const mode: 'polite' | 'assertive' =
          attr === 'assertive' || role === 'alert' ? 'assertive' : 'polite';
        return {
          mode,
          selector: buildSelector(el),
          currentText: (el.textContent ?? '').trim().slice(0, 180),
        };
      });

    const tree = focusOrder.slice(0, 40).map((item, idx) => ({
      id: `node-${idx + 1}`,
      role: item.role,
      accessibleName: item.name,
      description: null,
      states: {},
      focusable: true,
      tabIndex: 0,
      selector: item.selector,
      children: [],
    }));

    return { landmarks, headings, focusOrder, liveRegions, tree };
  });

  return {
    pageUrl,
    capturedAt,
    ...semanticData,
  };
}

export async function runAccessibilityScan(options: {
  targetUrl: string;
  wcagLevel: WcagTarget;
  includeScreenReaderSnapshot?: boolean;
  includeInteractionContracts?: boolean;
  viewport?: { width: number; height: number };
  timeoutMs?: number;
}): Promise<ScanExecutionResult> {
  const timeoutMs = options.timeoutMs ?? 25000;
  const browser = await launchAuditBrowser();

  try {
    const context = await browser.newContext({
      viewport: options.viewport ?? { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    await page.goto(options.targetUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);

    const finalUrl = page.url();
    const pageTitle = await page.title();

    const axeResults = await new AxeBuilder({ page })
      .withTags(axeTagsForWcagLevel(options.wcagLevel))
      .analyze();

    const issues: ScannedIssue[] = axeResults.violations.map((v) => {
      const severity = (v.impact ?? 'moderate') as ScannedIssue['severity'];
      const { criterion, level } = extractWcagMetadata(v.tags);
      const category = mapAxeCategory(v.id, v.tags);
      const firstNode = v.nodes[0];
      const selector = firstNode?.target?.join(', ') || 'document';
      const domSnippet = firstNode?.html || '';
      const priority = computeIssuePriority({
        ruleId: v.id,
        severity,
        nodeCount: v.nodes.length,
        origin: 'deterministic_axe',
      });

      return {
        ruleId: v.id,
        title: v.help,
        severity,
        priorityScore: priority.priorityScore,
        priorityRationale: priority.priorityRationale,
        blocksCriticalTask: priority.blocksCriticalTask,
        frequencyCount: priority.frequencyCount,
        findingConfidence: priority.findingConfidence,
        category,
        wcagCriterion: criterion,
        wcagLevel: level,
        origin: 'deterministic_axe',
        selector,
        domSnippet,
        pageUrl: finalUrl,
        humanImpactSummary: v.description,
        affectedUserGroups: inferAffectedUserGroups(category),
        evidence: {
          helpUrl: v.helpUrl,
          nodeCount: v.nodes.length,
          failureSummary: firstNode?.failureSummary ?? '',
          tags: v.tags,
        },
      };
    });

    const screenReaderSnapshot =
      options.includeScreenReaderSnapshot === false
        ? {
            pageUrl: finalUrl,
            capturedAt: new Date().toISOString(),
            landmarks: [],
            headings: [],
            focusOrder: [],
            liveRegions: [],
            tree: [],
          }
        : await captureScreenReaderSemantics(page, finalUrl);

    const interactionContracts =
      options.includeInteractionContracts === false
        ? []
        : await runInteractionContracts(page);

    for (const contract of interactionContracts) {
      if (contract.status === 'fail' && contract.failureIssue) {
        const priority = computeIssuePriority({
          ruleId: contract.failureIssue.ruleId,
          severity: contract.failureIssue.severity,
          nodeCount: 1,
          origin: 'interaction_contract',
        });
        issues.push({
          ruleId: contract.failureIssue.ruleId,
          title: contract.failureIssue.title,
          severity: contract.failureIssue.severity,
          priorityScore: priority.priorityScore,
          priorityRationale: priority.priorityRationale,
          blocksCriticalTask: priority.blocksCriticalTask,
          frequencyCount: 1,
          findingConfidence: priority.findingConfidence,
          category: contract.failureIssue.category,
          wcagCriterion: contract.failureIssue.wcagCriterion,
          wcagLevel: contract.failureIssue.wcagLevel,
          origin: 'interaction_contract',
          selector: contract.failureIssue.selector,
          domSnippet: contract.failureIssue.domSnippet,
          pageUrl: finalUrl,
          humanImpactSummary: contract.failureIssue.humanImpactSummary,
          affectedUserGroups: inferAffectedUserGroups(contract.failureIssue.category),
          evidence: {
            contractName: contract.contractName,
            observedBehavior: contract.observedBehavior,
            steps: contract.evidence.steps,
          },
        });
      }
    }

    issues.sort((a, b) => b.priorityScore - a.priorityScore);

    return {
      pageUrl: finalUrl,
      pageTitle,
      axeVersion: axeResults.testEngine?.version ?? 'axe-core',
      issues,
      screenReaderSnapshot,
      interactionContracts,
    };
  } finally {
    await browser.close();
  }
}

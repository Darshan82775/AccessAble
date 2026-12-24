import './playwrightEnv.ts';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type LaunchOptions, type Page } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { serverEnv } from '../config/env.ts';
import {
  formatMemoryForLog,
  getMemoryDiagnostics,
  isShuttingDown,
  registerActiveAbort,
  registerActiveBrowser,
  ShutdownRejectedError,
  throwIfShuttingDown,
  unregisterActiveBrowser,
  withHeavyJobLock,
} from '../lib/heavyJobController.ts';
import { computeIssuePriority } from '../lib/prioritisation.ts';
import { normalizeAndDeduplicateIssues } from '../lib/issueNormalization.ts';
import { SCREENSHOT_LIMITS } from '../lib/screenshotStorage.ts';
import { isPrivateOrReservedIp, validatePublicAssessmentUrl } from '../lib/ssrf.ts';
import {
  runInteractionContracts,
  type InteractionContractExecutionResult,
} from './interactionContractRunner.ts';
import { LOCAL_PLAYWRIGHT_BROWSERS_DIR } from './playwrightEnv.ts';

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
  /** Transient raw JPEG bytes captured in-memory and uploaded to Supabase Storage by the assessment runner. */
  _pendingScreenshotBuffer?: Buffer;
}

export interface CapturedScreenReaderDiagnostics {
  cdpRawCount: number;
  cdpNonIgnoredCount: number;
  cdpFilteredCount: number;
  cdpResolvedCount: number;
  cdpResolveFailedCount: number;
  domFallbackCount: number;
  framesScanned: number;
  cdpError?: string | null;
  domError?: string | null;
}

export interface CapturedScreenReaderSnapshot {
  pageUrl: string;
  capturedAt: string;
  captureStatus?: 'captured' | 'empty' | 'failed';
  captureMethod?: 'cdp' | 'dom_fallback' | 'none';
  captureError?: string | null;
  diagnostics?: CapturedScreenReaderDiagnostics;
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

export interface ScreenReaderCaptureOptions {
  /** Diagnostic/test hook to simulate a real CDP or DOM evaluation failure path cleanly. */
  forceFailure?: {
    cdpError?: string;
    domError?: string;
  };
}

export interface ScanAuthConfig {
  loginUrl?: string;
  username?: string;
  password?: string;
  usernameSelector?: string;
  passwordSelector?: string;
  submitSelector?: string;
  successIndicator?: string;
}

export interface KeyboardSequenceStop {
  step: number;
  selector: string;
  tag: string;
  role: string;
  name: string;
  focusVisible: boolean;
  visibleBox: boolean;
  trapped: boolean;
}

export interface KeyboardInteractionRecord {
  tabSequence: KeyboardSequenceStop[];
  shiftTabVerified: boolean;
  keyboardTrapsDetected: number;
  hiddenFocusableCount: number;
  missingFocusIndicatorCount: number;
  escapeTested: boolean;
  escapeRestoredFocus: boolean;
}

export interface ScanExecutionResult {
  pageUrl: string;
  pageTitle: string;
  axeVersion: string;
  playwrightVersion: string;
  elementsInspected: number;
  rulesExecuted: string[];
  discoveredLinks?: string[];
  keyboardAudit?: KeyboardInteractionRecord;
  issues: ScannedIssue[];
  screenReaderSnapshot: CapturedScreenReaderSnapshot;
  interactionContracts: InteractionContractExecutionResult[];
  /** Transient compressed full-page baseline JPEG (original_assessment) for rendered scans. */
  baselineScreenshotBuffer?: Buffer;
}

export interface PlaywrightWorkerHealthResult {
  status: 'connected' | 'not_configured' | 'unreachable';
  diagnostic?: string;
  executablePath?: string;
  browserVersion?: string;
}

const CONTAINER_CHROMIUM_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-software-rasterizer',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-default-apps',
  '--disable-features=Translate,BackForwardCache,MediaRouter,OptimizationHints',
  '--no-first-run',
  '--mute-audio',
];

/**
 * Serializes headless Chromium launches across scans, verification runs,
 * PDF generation, and health probes via the global single-slot heavy-job lock
 * so 512 MB RAM containers never spawn concurrent browser or build instances.
 */
export async function withAuditBrowserLock<T>(task: () => Promise<T>): Promise<T> {
  return withHeavyJobLock({ type: 'browser_task' }, task);
}

function findBundledHeadlessShellInDir(browsersDir: string): string | undefined {
  if (!browsersDir || !fs.existsSync(browsersDir)) return undefined;
  try {
    const entries = fs
      .readdirSync(browsersDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith('chromium_headless_shell-'))
      .map((d) => d.name)
      .sort()
      .reverse();

    const subCandidates =
      process.platform === 'win32'
        ? [path.join('chrome-headless-shell-win64', 'chrome-headless-shell.exe')]
        : process.platform === 'darwin'
          ? [
              path.join('chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
              path.join('chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
            ]
          : [
              path.join('chrome-headless-shell-linux64', 'chrome-headless-shell'),
              path.join('chrome-headless-shell-linux-arm64', 'chrome-headless-shell'),
            ];

    for (const dirName of entries) {
      for (const rel of subCandidates) {
        const candidate = path.join(browsersDir, dirName, rel);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function findBrowserOnSystemPath(): string | undefined {
  const rawPath = process.env.PATH ?? process.env.Path ?? '';
  if (!rawPath) return undefined;
  const binaryNames =
    process.platform === 'win32'
      ? ['chrome.exe', 'msedge.exe', 'chromium.exe']
      : ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'];

  for (const dir of rawPath.split(path.delimiter)) {
    if (!dir) continue;
    for (const bin of binaryNames) {
      const candidate = path.join(dir, bin);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

export function resolveChromiumExecutablePath(): string | undefined {
  const explicit = (
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
    serverEnv.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  )?.trim();
  if (explicit && fs.existsSync(explicit)) return explicit;

  if (!process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() && fs.existsSync(LOCAL_PLAYWRIGHT_BROWSERS_DIR)) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = LOCAL_PLAYWRIGHT_BROWSERS_DIR;
  }

  const activeBrowsersDir = process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() || LOCAL_PLAYWRIGHT_BROWSERS_DIR;
  const headlessShellPath = findBundledHeadlessShellInDir(activeBrowsersDir);
  if (headlessShellPath) return headlessShellPath;

  try {
    const playwrightBundledPath = chromium.executablePath();
    if (playwrightBundledPath && fs.existsSync(playwrightBundledPath)) {
      return playwrightBundledPath;
    }
  } catch {
    // Fallback to browser on PATH below
  }

  return findBrowserOnSystemPath();
}

export function isPlaywrightBrowserAvailable(): boolean {
  return Boolean(resolveChromiumExecutablePath());
}

export function getChromiumLaunchOptions(executablePath?: string): LaunchOptions {
  const extraArgs = (process.env.PLAYWRIGHT_CHROMIUM_ARGS ?? '')
    .split(/\s+/)
    .map((a) => a.trim())
    .filter(Boolean);

  const args =
    process.platform === 'linux'
      ? [...new Set([...CONTAINER_CHROMIUM_ARGS, ...extraArgs])]
      : extraArgs.length > 0
        ? [...new Set(extraArgs)]
        : undefined;

  return {
    headless: true,
    timeout: serverEnv.PLAYWRIGHT_LAUNCH_TIMEOUT_MS,
    ...(executablePath ? { executablePath } : {}),
    ...(args ? { args } : {}),
  };
}

function getChildProcessSafely(browser: Browser): ChildProcess | null {
  try {
    const candidate = browser as Browser & { process?: () => ChildProcess | null };
    return typeof candidate.process === 'function' ? (candidate.process() ?? null) : null;
  } catch {
    return null;
  }
}

async function terminateProcessTreeSafely(proc: ChildProcess, label: string): Promise<boolean> {
  const pid = proc.pid;
  if (typeof pid !== 'number' || pid <= 0 || proc.exitCode !== null) {
    return false;
  }

  const sendSignalToGroupOrPid = (sig: NodeJS.Signals): boolean => {
    // On Linux (Render Docker), Playwright launches Chromium detached; signaling -pid reaps child renderers too.
    if (process.platform !== 'win32' && pid > 1) {
      try {
        process.kill(-pid, sig);
        return true;
      } catch {
        // Fallback to direct pid if process is not a process-group leader
      }
    }
    proc.kill(sig);
    return true;
  };

  let terminated = false;
  try {
    terminated = sendSignalToGroupOrPid('SIGTERM');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`${label} browser_sigterm_failed pid=${pid} error="${msg}"`);
  }

  await new Promise<void>((resolve) => {
    if (proc.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, 250);
    proc.once?.('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });

  if (proc.exitCode === null) {
    try {
      terminated = sendSignalToGroupOrPid('SIGKILL');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`${label} browser_sigkill_failed pid=${pid} error="${msg}"`);
    }
  }

  return terminated;
}

export interface BrowserCleanupOutcome {
  closedCleanly: boolean;
  forceKilled: boolean;
}

export async function closeBrowserSafely(
  browser: Browser | null | undefined,
  context?: BrowserContext | null,
  page?: Page | null,
  options?: { closeTimeoutMs?: number; label?: string },
): Promise<BrowserCleanupOutcome> {
  const label = options?.label ?? '[browser-cleanup]';
  const closeTimeoutMs = options?.closeTimeoutMs ?? 5000;

  if (page) {
    await page.close().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`${label} page_close_error error="${msg}"`);
    });
  }
  if (context) {
    await context.close().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`${label} context_close_error error="${msg}"`);
    });
  }
  if (!browser) {
    return { closedCleanly: true, forceKilled: false };
  }

  unregisterActiveBrowser(browser);
  const childProc = getChildProcessSafely(browser);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  try {
    const closePromise = Promise.resolve()
      .then(() => browser.close())
      .then(() => true)
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`${label} browser_close_error error="${msg}"`);
        return false;
      });

    const timeoutPromise = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        resolve(false);
      }, Math.max(25, closeTimeoutMs));
    });

    const closedWithoutTimeout = await Promise.race([closePromise, timeoutPromise]);

    if (!timedOut) {
      console.log(
        `${label} browser_cleanup closedCleanly=${closedWithoutTimeout} forceKilled=false ${formatMemoryForLog()}`,
      );
      return { closedCleanly: closedWithoutTimeout, forceKilled: false };
    }

    let forceKilled = false;
    if (childProc) {
      forceKilled = await terminateProcessTreeSafely(childProc, label);
    }
    console.warn(
      `${label} browser_cleanup_timeout timeoutMs=${closeTimeoutMs} pid=${childProc?.pid ?? 'none'} forceKilled=${forceKilled} ${formatMemoryForLog()}`,
    );
    return { closedCleanly: false, forceKilled };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`${label} unexpected_cleanup_error error="${msg}"`);
    return { closedCleanly: false, forceKilled: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function launchAuditBrowser(): Promise<Browser> {
  const executablePath = resolveChromiumExecutablePath();
  return chromium.launch(getChromiumLaunchOptions(executablePath));
}

const HEALTH_SUCCESS_TTL_MS = 5 * 60 * 1000;
const HEALTH_FAILURE_TTL_MS = 15 * 1000;
let cachedHealthProbe: { checkedAt: number; result: PlaywrightWorkerHealthResult } | null = null;
let inFlightHealthProbe: Promise<PlaywrightWorkerHealthResult> | null = null;

export function resetPlaywrightHealthCache(): void {
  cachedHealthProbe = null;
}

export async function checkPlaywrightWorkerStatus(options?: {
  forceRefresh?: boolean;
}): Promise<PlaywrightWorkerHealthResult> {
  const executablePath = resolveChromiumExecutablePath();
  if (!executablePath) {
    const res: PlaywrightWorkerHealthResult = {
      status: 'not_configured',
      diagnostic:
        'No Chromium executable found. Install Playwright Chromium ("npx playwright install chromium"), deploy via server/Dockerfile, or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.',
    };
    cachedHealthProbe = { checkedAt: Date.now(), result: res };
    return res;
  }

  const now = Date.now();
  if (!options?.forceRefresh && cachedHealthProbe) {
    const ttl =
      cachedHealthProbe.result.status === 'connected'
        ? HEALTH_SUCCESS_TTL_MS
        : HEALTH_FAILURE_TTL_MS;
    if (now - cachedHealthProbe.checkedAt < ttl) {
      return cachedHealthProbe.result;
    }
  }

  if (inFlightHealthProbe) {
    return inFlightHealthProbe;
  }

  if (isShuttingDown()) {
    return {
      status: 'unreachable',
      diagnostic: 'Server is shutting down.',
      executablePath,
    };
  }

  inFlightHealthProbe = withHeavyJobLock({ type: 'health_probe' }, async () => {
    let browser: Browser | null = null;
    let context: BrowserContext | null = null;
    let page: Page | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const probePromise = (async (): Promise<PlaywrightWorkerHealthResult> => {
        browser = await chromium.launch(getChromiumLaunchOptions(executablePath));
        registerActiveBrowser(browser, async () => {
          await closeBrowserSafely(browser, context, page, { closeTimeoutMs: 1500, label: '[health-probe]' });
        });
        const version = browser.version();
        context = await browser.newContext();
        page = await context.newPage();
        await page.setContent('<!doctype html><html lang="en"><body><main>ok</main></body></html>');
        return {
          status: 'connected',
          executablePath,
          browserVersion: version,
        };
      })();
      probePromise.catch(() => undefined);

      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Playwright Chromium health launch timed out after 25000ms.'));
        }, 25000);
      });

      const result = await Promise.race([probePromise, timeoutPromise]);
      cachedHealthProbe = { checkedAt: Date.now(), result };
      return result;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Chromium failed to launch in this runtime.';
      const result: PlaywrightWorkerHealthResult = {
        status: 'unreachable',
        diagnostic: message.slice(0, 400),
        executablePath,
      };
      cachedHealthProbe = { checkedAt: Date.now(), result };
      return result;
    } finally {
      if (timer) clearTimeout(timer);
      await closeBrowserSafely(browser, context, page);
    }
  }).finally(() => {
    inFlightHealthProbe = null;
  });

  return inFlightHealthProbe;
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

export async function captureScreenReaderSemantics(
  page: Page,
  pageUrl: string,
  captureOptions?: ScreenReaderCaptureOptions,
): Promise<CapturedScreenReaderSnapshot> {
  const capturedAt = new Date().toISOString();

  type FrameDomResult = {
    landmarks: CapturedScreenReaderSnapshot['landmarks'];
    headings: CapturedScreenReaderSnapshot['headings'];
    focusOrder: CapturedScreenReaderSnapshot['focusOrder'];
    liveRegions: CapturedScreenReaderSnapshot['liveRegions'];
    domTree: CapturedScreenReaderSnapshot['tree'];
  };

  let semanticData: FrameDomResult = {
    landmarks: [],
    headings: [],
    focusOrder: [],
    liveRegions: [],
    domTree: [],
  };
  let domError: string | null = null;
  let framesScanned = 0;

  try {
    if (captureOptions?.forceFailure?.domError) {
      throw new Error(captureOptions.forceFailure.domError);
    }

    const candidateFrames = page
      .frames()
      .filter((f) => !f.isDetached())
      .slice(0, 6);

    for (let frameIdx = 0; frameIdx < candidateFrames.length; frameIdx += 1) {
      const frame = candidateFrames[frameIdx];
      const isMainFrame = frameIdx === 0;
      try {
        const frameData = await frame.evaluate(() => {
          function escapeIdent(value: string): string {
            return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
              ? CSS.escape(value)
              : value.replace(/[^A-Za-z0-9_-]/g, '\\$&');
          }

          function queryDeep(selector: string): Element[] {
            const matches: Element[] = [];
            const visit = (root: Document | ShadowRoot) => {
              const stack: Element[] = Array.from(root.children);
              let idx = 0;
              while (idx < stack.length) {
                const el = stack[idx++];
                if (el.matches(selector)) {
                  matches.push(el);
                }
                if (el.shadowRoot) {
                  visit(el.shadowRoot);
                }
                for (let c = el.children.length - 1; c >= 0; c -= 1) {
                  stack.splice(idx, 0, el.children[c]);
                }
              }
            };
            visit(document);
            return matches;
          }

          function findByIdAcrossRoots(el: Element, id: string): Element | null {
            const root = el.getRootNode();
            if (root instanceof ShadowRoot) {
              const local = root.getElementById(id);
              if (local) return local;
            }
            return document.getElementById(id);
          }

          function buildSelector(el: Element): string {
            if (el.id) return `#${escapeIdent(el.id)}`;
            const tag = el.tagName.toLowerCase();
            const nameAttr = el.getAttribute('name');
            if (nameAttr && nameAttr.trim()) {
              return `${tag}[name="${nameAttr.trim().replace(/"/g, '\\"')}"]`;
            }
            const cls =
              typeof el.className === 'string' && el.className.trim()
                ? `.${el.className
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((c) => escapeIdent(c))
                    .join('.')}`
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
                .map((id) => findByIdAcrossRoots(el, id)?.textContent?.trim() ?? '')
                .filter(Boolean)
                .join(' ');
              if (text) return text;
            }

            const alt = el.getAttribute('alt');
            if (alt && alt.trim()) return alt.trim();

            if (el.tagName === 'IFRAME') {
              const title = el.getAttribute('title');
              if (title && title.trim()) return title.trim();
            }

            if (
              el instanceof HTMLInputElement ||
              el instanceof HTMLSelectElement ||
              el instanceof HTMLTextAreaElement
            ) {
              if (el.id) {
                const root = el.getRootNode();
                const selector = `label[for="${CSS.escape(el.id)}"]`;
                const label =
                  (root instanceof ShadowRoot ? root.querySelector(selector) : null) ??
                  document.querySelector(selector);
                if (label?.textContent?.trim()) return label.textContent.trim();
              }
              const parentLabel = el.closest('label');
              if (parentLabel?.textContent?.trim()) return parentLabel.textContent.trim();
            }

            const text = el.textContent?.trim();
            return text ? text.slice(0, 140) : null;
          }

          function computeAccessibleDescription(el: Element): string | null {
            const ariaDesc = el.getAttribute('aria-description');
            if (ariaDesc && ariaDesc.trim()) return ariaDesc.trim().slice(0, 180);

            const describedBy = el.getAttribute('aria-describedby');
            if (describedBy) {
              const text = describedBy
                .split(/\s+/)
                .map((id) => findByIdAcrossRoots(el, id)?.textContent?.trim() ?? '')
                .filter(Boolean)
                .join(' ');
              if (text) return text.slice(0, 180);
            }

            const title = el.getAttribute('title');
            if (title && title.trim()) return title.trim().slice(0, 180);
            return null;
          }

          function inferRole(el: Element): string {
            const explicitRole = el.getAttribute('role');
            if (explicitRole && explicitRole.trim()) return explicitRole.trim().toLowerCase();
            const tag = el.tagName.toLowerCase();
            if (tag === 'header') return 'banner';
            if (tag === 'nav') return 'navigation';
            if (tag === 'main') return 'main';
            if (tag === 'aside') return 'complementary';
            if (tag === 'footer') return 'contentinfo';
            if (tag === 'section' && (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby'))) {
              return 'region';
            }
            if (tag === 'a') return 'link';
            if (tag === 'button' || tag === 'summary') return 'button';
            if (tag === 'img') return 'image';
            if (tag === 'form') return 'form';
            if (tag === 'select') return 'combobox';
            if (tag === 'textarea') return 'textbox';
            if (tag === 'p') return 'paragraph';
            if (tag === 'ul' || tag === 'ol') return 'list';
            if (tag === 'li') return 'listitem';
            if (tag === 'iframe') return 'Iframe';
            if (tag === 'input') {
              const type = (el.getAttribute('type') ?? 'text').toLowerCase();
              if (type === 'checkbox') return 'checkbox';
              if (type === 'radio') return 'radio';
              if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
              return 'textbox';
            }
            if (/^h[1-6]$/.test(tag)) return 'heading';
            return tag;
          }

          const landmarkSelectors =
            'header, nav, main, aside, footer, section[aria-label], section[aria-labelledby], [role="banner"], [role="navigation"], [role="main"], [role="complementary"], [role="contentinfo"], [role="region"][aria-label], [role="region"][aria-labelledby]';
          const landmarks = queryDeep(landmarkSelectors)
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

          const headings = queryDeep('h1, h2, h3, h4, h5, h6, [role="heading"]')
            .slice(0, 80)
            .map((el) => {
              const tagMatch = /^H([1-6])$/.exec(el.tagName);
              const ariaLevel = Number(el.getAttribute('aria-level'));
              const level = tagMatch
                ? Number(tagMatch[1])
                : Number.isFinite(ariaLevel) && ariaLevel > 0
                  ? ariaLevel
                  : 2;
              return {
                level,
                text: (el.textContent ?? '').trim().slice(0, 140),
                selector: buildSelector(el),
              };
            });

          const focusableSelector =
            'a[href], button:not([disabled]), summary, input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
          const focusOrder = queryDeep(focusableSelector)
            .slice(0, 80)
            .map((el, idx) => ({
              order: idx + 1,
              role: inferRole(el),
              name: computeAccessibleName(el),
              selector: buildSelector(el),
            }));

          const liveRegions = queryDeep(
            '[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"]',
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

          // DOM semantic fallback covers non-focusable semantics, shadow DOM, images, tables, lists, iframes, and focusable controls
          const semanticNodeSelector = [
            landmarkSelectors,
            'h1, h2, h3, h4, h5, h6, [role="heading"]',
            focusableSelector,
            'img[alt], img[aria-label], [role="img"], figure, form, table, article, ul, ol, li, dialog, p, blockquote, iframe',
            '[role="dialog"], [role="alertdialog"], [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="status"], [role="alert"], [role="region"], [aria-live]',
          ].join(', ');

          const seenElements = new Set<Element>();
          const domTree: CapturedScreenReaderSnapshot['tree'] = [];
          for (const el of queryDeep(semanticNodeSelector)) {
            if (seenElements.has(el) || domTree.length >= 100) continue;
            if (el.closest('[aria-hidden="true"]')) continue;
            // Skip bare paragraphs/listitems without meaningful text or aria label
            const tagLower = el.tagName.toLowerCase();
            if ((tagLower === 'p' || tagLower === 'blockquote') && !el.textContent?.trim() && !el.getAttribute('aria-label')) {
              continue;
            }
            seenElements.add(el);

            const role = inferRole(el);
            const isInteractive = el.matches(focusableSelector);
            const states: Record<string, string | boolean> = {};
            for (const attr of [
              'aria-expanded',
              'aria-pressed',
              'aria-checked',
              'aria-selected',
              'aria-disabled',
              'aria-invalid',
              'aria-current',
              'aria-live',
              'aria-modal',
            ]) {
              const val = el.getAttribute(attr);
              if (val !== null) {
                states[attr.replace(/^aria-/, '')] =
                  val === 'true' ? true : val === 'false' ? false : val;
              }
            }
            if ((el as HTMLInputElement).required) states.required = true;
            if ((el as HTMLButtonElement).disabled) states.disabled = true;

            const tagHeadingMatch = /^H([1-6])$/.exec(el.tagName);
            const ariaLevel = Number(el.getAttribute('aria-level'));
            const headingLevel =
              role === 'heading'
                ? tagHeadingMatch
                  ? Number(tagHeadingMatch[1])
                  : Number.isFinite(ariaLevel) && ariaLevel > 0
                    ? ariaLevel
                    : 2
                : undefined;
            const landmarkRoles = new Set([
              'banner',
              'navigation',
              'main',
              'complementary',
              'contentinfo',
              'region',
              'search',
              'form',
            ]);
            const liveAttr = el.getAttribute('aria-live');
            const liveRegion: 'off' | 'polite' | 'assertive' | undefined =
              liveAttr === 'assertive' || role === 'alert'
                ? 'assertive'
                : liveAttr === 'polite' || role === 'status'
                  ? 'polite'
                  : undefined;

            domTree.push({
              id: `node-${domTree.length + 1}`,
              role,
              accessibleName: computeAccessibleName(el),
              description: computeAccessibleDescription(el),
              states,
              ...(headingLevel ? { headingLevel } : {}),
              ...(landmarkRoles.has(role) ? { landmarkType: role } : {}),
              ...(liveRegion ? { liveRegion } : {}),
              focusable: isInteractive,
              ...(isInteractive ? { tabIndex: (el as HTMLElement).tabIndex } : {}),
              selector: buildSelector(el),
              children: [],
            });
          }

          return { landmarks, headings, focusOrder, liveRegions, domTree };
        });

        framesScanned += 1;
        semanticData.landmarks.push(...frameData.landmarks);
        semanticData.headings.push(...frameData.headings);
        const orderOffset = semanticData.focusOrder.length;
        semanticData.focusOrder.push(
          ...frameData.focusOrder.map((f, i) => ({ ...f, order: orderOffset + i + 1 })),
        );
        semanticData.liveRegions.push(...frameData.liveRegions);
        for (const node of frameData.domTree) {
          if (semanticData.domTree.length >= 100) break;
          semanticData.domTree.push({
            ...node,
            id: `node-${semanticData.domTree.length + 1}`,
          });
        }
      } catch (frameErr) {
        if (isMainFrame) {
          throw frameErr;
        }
        // Child cross-origin or detached frames degrade gracefully without blocking main frame DOM capture
      }
    }
  } catch (err) {
    domError = err instanceof Error ? err.message : String(err);
    console.warn(`[screen-reader-snapshot] DOM semantic evaluation failed: ${domError}`);
  }

  // Prefer the real Chromium CDP Accessibility Tree across main frame and accessible child frames
  let cdpTree: CapturedScreenReaderSnapshot['tree'] = [];
  let cdpError: string | null = null;
  let cdpRawCount = 0;
  let cdpNonIgnoredCount = 0;
  let cdpFilteredCount = 0;
  let cdpResolvedCount = 0;
  let cdpResolveFailedCount = 0;

  let cdp: Awaited<ReturnType<BrowserContext['newCDPSession']>> | null = null;
  try {
    if (captureOptions?.forceFailure?.cdpError) {
      throw new Error(captureOptions.forceFailure.cdpError);
    }

    cdp = await page.context().newCDPSession(page);
    type CdpAxValue = { value?: unknown };
    type CdpAxNode = {
      nodeId: string;
      ignored?: boolean;
      role?: CdpAxValue;
      name?: CdpAxValue;
      description?: CdpAxValue;
      childIds?: string[];
      backendDOMNodeId?: number;
      properties?: Array<{ name: string; value?: CdpAxValue }>;
    };

    const frameIdsToQuery: Array<string | undefined> = [undefined];
    try {
      type FrameTreeNode = {
        frame?: { id?: string; url?: string };
        childFrames?: FrameTreeNode[];
      };
      const frameTreeRes = (await cdp.send('Page.getFrameTree')) as {
        frameTree?: FrameTreeNode;
      };
      const collectChildFrameIds = (node?: FrameTreeNode) => {
        for (const child of node?.childFrames ?? []) {
          if (frameIdsToQuery.length >= 6) break;
          const id = child.frame?.id;
          if (id) frameIdsToQuery.push(id);
          collectChildFrameIds(child);
        }
      };
      collectChildFrameIds(frameTreeRes?.frameTree);
    } catch {
      // Page.getFrameTree optional; proceed with main frame AX tree
    }

    const landmarkRoles = new Set([
      'banner',
      'navigation',
      'main',
      'complementary',
      'contentinfo',
      'region',
      'search',
      'form',
    ]);
    const interactiveRoles = new Set([
      'link',
      'button',
      'textbox',
      'searchbox',
      'checkbox',
      'radio',
      'combobox',
      'listbox',
      'option',
      'switch',
      'slider',
      'spinbutton',
      'tab',
      'tabpanel',
      'menuitem',
      'menuitemcheckbox',
      'menuitemradio',
      'treeitem',
    ]);
    const structuralRoles = new Set([
      'RootWebArea',
      'heading',
      'image',
      'img',
      'dialog',
      'alertdialog',
      'alert',
      'status',
      'log',
      'timer',
      'marquee',
      'table',
      'row',
      'cell',
      'columnheader',
      'rowheader',
      'list',
      'listitem',
      'article',
      'paragraph',
      'figure',
      'blockquote',
      'region',
      'group',
      'toolbar',
      'Iframe',
    ]);

    const extractStates = (node: CdpAxNode): Record<string, string | boolean> => {
      const states: Record<string, string | boolean> = {};
      for (const prop of node.properties ?? []) {
        const val = prop.value?.value;
        if (val === undefined || val === null) continue;
        if (typeof val === 'boolean' || typeof val === 'string' || typeof val === 'number') {
          if (prop.name === 'url' || prop.name === 'describedby') continue;
          states[prop.name] = typeof val === 'number' ? String(val) : val;
        }
      }
      return states;
    };

    const collectedEntries: Array<{ axNode: CdpAxNode; name: string; isChildFrame: boolean }> = [];

    for (let fIdx = 0; fIdx < frameIdsToQuery.length; fIdx += 1) {
      if (collectedEntries.length >= 100) break;
      const frameId = frameIdsToQuery[fIdx];
      const isMainFrame = fIdx === 0;
      let axResult: { nodes?: CdpAxNode[] };
      try {
        axResult = (await cdp.send(
          'Accessibility.getFullAXTree',
          frameId ? { frameId } : undefined,
        )) as { nodes?: CdpAxNode[] };
      } catch (frameAxErr) {
        if (isMainFrame) {
          throw frameAxErr;
        }
        continue;
      }

      const rawNodes = axResult?.nodes ?? [];
      cdpRawCount += rawNodes.length;
      cdpNonIgnoredCount += rawNodes.filter((n) => !n.ignored).length;
      if (rawNodes.length === 0) continue;

      const nodeMap = new Map<string, CdpAxNode>();
      for (const n of rawNodes) {
        nodeMap.set(n.nodeId, n);
      }

      const readStaticText = (node: CdpAxNode): string => {
        const directName = typeof node.name?.value === 'string' ? node.name.value.trim() : '';
        if (directName) return directName.slice(0, 140);
        const parts: string[] = [];
        for (const childId of node.childIds ?? []) {
          const child = nodeMap.get(childId);
          if (!child) continue;
          const childRole = String(child.role?.value ?? '');
          if (childRole === 'StaticText') {
            const text = typeof child.name?.value === 'string' ? child.name.value.trim() : '';
            if (text) parts.push(text);
          }
        }
        return parts.join(' ').trim().slice(0, 140);
      };

      const root = rawNodes.find((n) => n.role?.value === 'RootWebArea') ?? rawNodes[0];
      const visited = new Set<string>();

      const walk = (nodeId: string) => {
        if (collectedEntries.length >= 100 || visited.has(nodeId)) return;
        visited.add(nodeId);
        const node = nodeMap.get(nodeId);
        if (!node) return;

        const role = String(node.role?.value ?? '').trim();
        const isSkipRole =
          !role ||
          role === 'none' ||
          role === 'presentation' ||
          role === 'InlineTextBox' ||
          role === 'LineBreak' ||
          role === 'StaticText' ||
          role === 'LabelText';

        if (!node.ignored && !isSkipRole) {
          const states = extractStates(node);
          const name = readStaticText(node);
          const desc =
            typeof node.description?.value === 'string' ? node.description.value.trim() : '';
          const isFocusable = states.focusable === true;
          const isImportantGeneric =
            role === 'generic' &&
            (Boolean(name) || Boolean(desc) || isFocusable || Boolean(states.live));

          // Skip child-frame RootWebArea unless it carries a distinct name
          const skipChildRoot = !isMainFrame && role === 'RootWebArea';

          if (
            !skipChildRoot &&
            (structuralRoles.has(role) ||
              landmarkRoles.has(role) ||
              interactiveRoles.has(role) ||
              isFocusable ||
              Boolean(states.live) ||
              isImportantGeneric ||
              (role !== 'generic' && Boolean(name)))
          ) {
            collectedEntries.push({ axNode: node, name, isChildFrame: !isMainFrame });
          }
        }

        for (const childId of node.childIds ?? []) {
          if (collectedEntries.length >= 100) break;
          walk(childId);
        }
      };

      if (root) {
        walk(root.nodeId);
      }
    }

    cdpFilteredCount = collectedEntries.length;
    const nonRootCount = collectedEntries.filter((e) => e.axNode.role?.value !== 'RootWebArea').length;

    if (nonRootCount > 0 || semanticData.domTree.length === 0) {
      const resolvedNodes: CapturedScreenReaderSnapshot['tree'] = [];
      for (const entry of collectedEntries) {
        const { axNode, name } = entry;
        const roleRaw = String(axNode.role?.value ?? 'generic');
        const role = roleRaw === 'img' ? 'image' : roleRaw;
        const states = extractStates(axNode);
        const descRaw =
          typeof axNode.description?.value === 'string'
            ? axNode.description.value.trim().slice(0, 180)
            : '';
        const focusable = states.focusable === true;
        let selector = role === 'RootWebArea' ? 'document' : role;

        if (axNode.backendDOMNodeId && role !== 'RootWebArea') {
          try {
            const resolved = (await cdp.send('DOM.resolveNode', {
              backendNodeId: axNode.backendDOMNodeId,
            })) as { object?: { objectId?: string } };
            const objectId = resolved?.object?.objectId;
            if (objectId) {
              try {
                const evalRes = (await cdp.send('Runtime.callFunctionOn', {
                  objectId,
                  returnByValue: true,
                  functionDeclaration: `function() {
                    const el = this;
                    if (!(el instanceof Element)) return el.nodeName === '#document' ? 'document' : '';
                    if (el.id) return '#' + el.id;
                    const tag = el.tagName.toLowerCase();
                    const nameAttr = el.getAttribute('name');
                    if (nameAttr && nameAttr.trim()) return tag + '[name="' + nameAttr.trim().replace(/"/g, '\\\\"') + '"]';
                    const cls = typeof el.className === 'string' && el.className.trim()
                      ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.')
                      : '';
                    return tag + cls;
                  }`,
                })) as { result?: { value?: unknown } };
                if (typeof evalRes?.result?.value === 'string' && evalRes.result.value) {
                  selector = evalRes.result.value;
                  cdpResolvedCount += 1;
                }
              } finally {
                await cdp.send('Runtime.releaseObject', { objectId }).catch(() => undefined);
              }
            }
          } catch {
            cdpResolveFailedCount += 1;
          }
        }

        const rawLevel = Number(states.level);
        const headingLevel =
          role === 'heading' && Number.isFinite(rawLevel) && rawLevel > 0 ? rawLevel : undefined;
        const liveProp = typeof states.live === 'string' ? states.live : undefined;
        const liveRegion: 'off' | 'polite' | 'assertive' | undefined =
          liveProp === 'assertive' || role === 'alert'
            ? 'assertive'
            : liveProp === 'polite' || role === 'status'
              ? 'polite'
              : undefined;

        // If RootWebArea has no accessible name and zero non-root nodes, skip bare RootWebArea so an empty page reports empty cleanly
        if (role === 'RootWebArea' && nonRootCount === 0 && !name) {
          continue;
        }

        resolvedNodes.push({
          id: `node-${resolvedNodes.length + 1}`,
          role,
          accessibleName: name || null,
          description: descRaw || null,
          states,
          ...(headingLevel ? { headingLevel } : {}),
          ...(landmarkRoles.has(role) ? { landmarkType: role } : {}),
          ...(liveRegion ? { liveRegion } : {}),
          focusable,
          ...(focusable ? { tabIndex: 0 } : {}),
          selector,
          children: [],
        });
      }
      cdpTree = resolvedNodes;
    }
  } catch (err) {
    cdpError = err instanceof Error ? err.message : String(err);
    console.warn(`[screen-reader-snapshot] CDP Accessibility.getFullAXTree fallback to DOM walker: ${cdpError}`);
  } finally {
    if (cdp) {
      await cdp.detach().catch(() => undefined);
    }
  }

  // Merge DOM fallback child-frame nodes if CDP returned only host RootWebArea/Iframe while DOM found deeper iframe nodes
  let tree: CapturedScreenReaderSnapshot['tree'] = cdpTree.length > 0 ? cdpTree : semanticData.domTree;
  let captureMethod: CapturedScreenReaderSnapshot['captureMethod'] =
    cdpTree.length > 0 ? 'cdp' : !domError ? 'dom_fallback' : 'none';

  if (cdpTree.length > 0 && semanticData.domTree.length > cdpTree.length && cdpTree.every((n) => n.role === 'RootWebArea' || n.role === 'Iframe')) {
    tree = semanticData.domTree;
    captureMethod = 'dom_fallback';
  }

  const diagnostics: CapturedScreenReaderDiagnostics = {
    cdpRawCount,
    cdpNonIgnoredCount,
    cdpFilteredCount,
    cdpResolvedCount,
    cdpResolveFailedCount,
    domFallbackCount: semanticData.domTree.length,
    framesScanned,
    cdpError,
    domError,
  };

  if (cdpError && domError) {
    const combinedError = `Accessibility snapshot capture failed in both CDP (${cdpError}) and DOM fallback (${domError}).`;
    return {
      pageUrl,
      capturedAt,
      captureStatus: 'failed',
      captureMethod: 'none',
      captureError: combinedError,
      diagnostics,
      landmarks: [],
      headings: [],
      focusOrder: [],
      liveRegions: [],
      tree: [],
    };
  }

  const captureStatus: CapturedScreenReaderSnapshot['captureStatus'] =
    tree.length > 0 ? 'captured' : 'empty';

  return {
    pageUrl,
    capturedAt,
    captureStatus,
    captureMethod,
    captureError: null,
    diagnostics,
    landmarks: semanticData.landmarks,
    headings: semanticData.headings,
    focusOrder: semanticData.focusOrder,
    liveRegions: semanticData.liveRegions,
    tree,
  };
}

function formatScanTargetForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.slice(0, 120);
  }
}

function getRssMb(): number {
  return getMemoryDiagnostics().rssMB;
}

async function runStageWithTimeout<T>(
  stageName: string,
  timeoutMs: number,
  task: Promise<T>,
  abortPromise: Promise<never>,
): Promise<T> {
  const safeTimeout = Math.max(250, timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Scanner stage "${stageName}" timed out after ${safeTimeout}ms.`));
      }, safeTimeout);
    });
    return await Promise.race([task, abortPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function recordKeyboardInteractionSequence(
  page: Page,
): Promise<KeyboardInteractionRecord> {
  const tabSequence: KeyboardSequenceStop[] = [];
  let consecutiveSameCount = 0;
  let prevSignature = '';
  let keyboardTrapsDetected = 0;

  // Click document body or reset focus cleanly before recording sequence from top
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
  });

  const maxSteps = 20;
  for (let step = 1; step <= maxSteps; step += 1) {
    await page.keyboard.press('Tab').catch(() => undefined);
    const info = await page
      .evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el === document.documentElement) {
          return null;
        }
        const tag = el.tagName.toLowerCase();
        const role = el.getAttribute('role') || tag;
        const name = (
          el.getAttribute('aria-label') ||
          el.textContent?.trim() ||
          el.getAttribute('title') ||
          el.getAttribute('placeholder') ||
          ''
        )
          .replace(/\s+/g, ' ')
          .slice(0, 60);

        const rect = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        const visibleBox =
          cs.display !== 'none' &&
          cs.visibility !== 'hidden' &&
          rect.width > 0 &&
          rect.height > 0;

        const hasOutline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth || '0') > 0;
        const hasShadow = Boolean(cs.boxShadow && cs.boxShadow !== 'none');
        const focusVisible = hasOutline || hasShadow;

        const id = el.id ? `#${el.id}` : '';
        const cls =
          typeof el.className === 'string' && el.className.trim()
            ? `.${el.className.trim().split(/\s+/)[0]}`
            : '';
        const selector = id ? `${tag}${id}` : `${tag}${cls}`;

        return { selector, tag, role, name, focusVisible, visibleBox };
      })
      .catch(() => null);

    if (!info) break;

    const sig = `${info.selector}::${info.name}`;
    if (sig === prevSignature) {
      consecutiveSameCount += 1;
    } else {
      consecutiveSameCount = 1;
      prevSignature = sig;
    }

    const trapped = consecutiveSameCount >= 3;
    if (trapped) {
      keyboardTrapsDetected += 1;
      tabSequence.push({ step, ...info, trapped: true });
      break;
    }

    tabSequence.push({ step, ...info, trapped: false });
  }

  let shiftTabVerified = true;
  if (tabSequence.length >= 2) {
    const beforeShift = tabSequence[tabSequence.length - 1].selector;
    await page.keyboard.press('Shift+Tab').catch(() => undefined);
    const afterShiftTag = await page
      .evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return 'BODY';
        return el.id ? `${el.tagName.toLowerCase()}#${el.id}` : el.tagName.toLowerCase();
      })
      .catch(() => beforeShift);
    shiftTabVerified = afterShiftTag !== beforeShift;
  }

  let escapeTested = false;
  let escapeRestoredFocus = true;
  const openOverlayCount = await page
    .locator('[role="dialog"]:visible, dialog[open], [aria-expanded="true"]')
    .count()
    .catch(() => 0);
  if (openOverlayCount > 0) {
    escapeTested = true;
    await page.keyboard.press('Escape').catch(() => undefined);
    await page.waitForTimeout(150);
    const remainingOpen = await page
      .locator('[role="dialog"]:visible, dialog[open]')
      .count()
      .catch(() => 0);
    escapeRestoredFocus = remainingOpen === 0;
  }

  return {
    tabSequence,
    shiftTabVerified,
    keyboardTrapsDetected,
    hiddenFocusableCount: tabSequence.filter((s) => !s.visibleBox).length,
    missingFocusIndicatorCount: tabSequence.filter((s) => s.visibleBox && !s.focusVisible).length,
    escapeTested,
    escapeRestoredFocus,
  };
}

async function captureHighlightedIssueScreenshots(
  page: Page,
  issues: ScannedIssue[],
): Promise<void> {
  let captured = 0;
  for (const issue of issues) {
    if (captured >= SCREENSHOT_LIMITS.maxPerScan) {
      issue.evidence = {
        ...issue.evidence,
        screenshotReason: `Screenshot skipped: reached max ${SCREENSHOT_LIMITS.maxPerScan} screenshots per assessment.`,
      };
      continue;
    }
    if (!issue.selector || issue.selector === 'document') {
      issue.evidence = {
        ...issue.evidence,
        screenshotReason: 'Screenshot skipped: document-level finding has no single bounded element.',
      };
      continue;
    }
    try {
      const locator = page.locator(issue.selector).first();
      if ((await locator.count()) === 0) {
        issue.evidence = {
          ...issue.evidence,
          screenshotReason: 'Screenshot skipped: element selector was no longer present during capture.',
        };
        continue;
      }
      const box = await locator.boundingBox().catch(() => null);
      if (!box || box.width <= 0 || box.height <= 0) {
        issue.evidence = {
          ...issue.evidence,
          screenshotReason: 'Screenshot skipped: element had zero rendered bounding box.',
        };
        continue;
      }

      await locator.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => undefined);
      await locator.evaluate((el) => {
        const h = el as HTMLElement;
        h.dataset.accessableOrigOutline = h.style.outline;
        h.dataset.accessableOrigOffset = h.style.outlineOffset;
        h.style.outline = '4px solid #F43F5E';
        h.style.outlineOffset = '3px';
      });

      const jpegBuf = await page.screenshot({
        type: 'jpeg',
        quality: SCREENSHOT_LIMITS.jpegQuality,
        timeout: 2500,
      });

      await locator
        .evaluate((el) => {
          const h = el as HTMLElement;
          h.style.outline = h.dataset.accessableOrigOutline ?? '';
          h.style.outlineOffset = h.dataset.accessableOrigOffset ?? '';
          delete h.dataset.accessableOrigOutline;
          delete h.dataset.accessableOrigOffset;
        })
        .catch(() => undefined);

      // Keep storage object payload bounded (~15-75KB JPEG max) and store in Supabase Storage rather than DB JSONB
      if (jpegBuf.byteLength > 0 && jpegBuf.byteLength <= SCREENSHOT_LIMITS.maxBytes) {
        issue._pendingScreenshotBuffer = Buffer.from(jpegBuf);
        captured += 1;
      } else {
        issue.evidence = {
          ...issue.evidence,
          screenshotReason: `Screenshot skipped: compressed JPEG (${jpegBuf.byteLength} bytes) exceeded ${SCREENSHOT_LIMITS.maxBytes} byte payload cap.`,
        };
      }
    } catch {
      issue.evidence = {
        ...issue.evidence,
        screenshotReason: 'Screenshot skipped: Playwright could not capture highlighted element.',
      };
    }
  }
}

export interface ReusableScanSession {
  browser: Browser;
  context: BrowserContext;
  alreadyAuthenticated?: boolean;
}

export async function installPublicSsrfRouteGuard(
  context: BrowserContext,
  validator: typeof validatePublicAssessmentUrl = validatePublicAssessmentUrl,
): Promise<void> {
  // Very brief cache (1s) for non-document assets only; document navigations always re-validate DNS to defend against TOCTOU DNS rebinding.
  const recentSubresourceCache = new Map<string, { allowed: boolean; expiresAt: number }>();
  await context.route(/^https?:\/\//i, async (route) => {
    const request = route.request();
    const reqUrl = request.url();
    const isDocumentNav = request.isNavigationRequest() || request.resourceType() === 'document';
    let hostKey: string;
    try {
      hostKey = new URL(reqUrl).hostname.toLowerCase();
    } catch {
      await route.abort('blockedbyclient').catch(() => undefined);
      return;
    }

    const now = Date.now();
    const cached = !isDocumentNav ? recentSubresourceCache.get(hostKey) : undefined;
    let allowed: boolean;
    if (cached && cached.expiresAt > now) {
      allowed = cached.allowed;
    } else {
      const verdict = await validator(reqUrl).catch(() => ({ allowed: false }));
      allowed = verdict.allowed;
      if (!isDocumentNav) {
        recentSubresourceCache.set(hostKey, { allowed, expiresAt: now + 1000 });
      }
    }

    if (!allowed) {
      await route.abort('blockedbyclient').catch(() => undefined);
      return;
    }
    await route.continue().catch(() => undefined);
  });
}

export async function runAccessibilityScan(options: {
  targetUrl: string;
  wcagLevel: WcagTarget;
  includeScreenReaderSnapshot?: boolean;
  includeInteractionContracts?: boolean;
  includeKeyboardAudit?: boolean;
  captureScreenshots?: boolean;
  viewport?: { width: number; height: number };
  timeoutMs?: number;
  navigationTimeoutMs?: number;
  overallTimeoutMs?: number;
  assessmentId?: string;
  screenReaderCaptureOptions?: ScreenReaderCaptureOptions;
  authConfig?: ScanAuthConfig;
  enforcePublicSsrf?: boolean;
  existingSession?: ReusableScanSession;
}): Promise<ScanExecutionResult> {
  const navigationTimeoutMs =
    options.navigationTimeoutMs ?? options.timeoutMs ?? serverEnv.PLAYWRIGHT_NAVIGATION_TIMEOUT_MS;
  const stepTimeoutMs = options.timeoutMs ?? Math.min(navigationTimeoutMs, 25000);
  const overallTimeoutMs =
    options.overallTimeoutMs ??
    Math.max(navigationTimeoutMs + 20000, serverEnv.PLAYWRIGHT_SCAN_TIMEOUT_MS);
  const safeTarget = formatScanTargetForLog(options.targetUrl);
  const logPrefix = options.assessmentId ? `[scanner:${options.assessmentId}]` : '[scanner]';
  const lockWaitStartedAt = Date.now();

  console.log(
    `${logPrefix} queued target=${safeTarget} wcag=${options.wcagLevel} navTimeoutMs=${navigationTimeoutMs} overallTimeoutMs=${overallTimeoutMs} ${formatMemoryForLog()}`,
  );

  return withHeavyJobLock(
    {
      type: 'url_assessment',
      id: options.assessmentId,
      label: safeTarget,
    },
    async () => {
    const startedAt = Date.now();
    const lockWaitMs = startedAt - lockWaitStartedAt;
    let browser: Browser | null = null;
    let context: BrowserContext | null = null;
    let page: Page | null = null;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    let currentStage = 'chromium_launch';
    let abortReject: ((err: Error) => void) | null = null;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      abortReject = reject;
    });
    abortPromise.catch(() => undefined);
    const unregisterAbort = registerActiveAbort(() => {
      abortReject?.(new ShutdownRejectedError(`Scan aborted during "${currentStage}" due to shutdown.`));
    });

    const remainingBudgetMs = () => Math.max(250, overallTimeoutMs - (Date.now() - startedAt));
    const logStage = (stage: string, details = '') => {
      const suffix = details ? ` ${details}` : '';
      console.log(
        `${logPrefix} stage=${stage} elapsedMs=${Date.now() - startedAt} ${formatMemoryForLog()}${suffix}`,
      );
    };

    logStage('lock_acquired', `lockWaitMs=${lockWaitMs} target=${safeTarget}`);

    const executeScan = async (): Promise<ScanExecutionResult> => {
      throwIfShuttingDown(currentStage);
      let failedRequests = 0;

      if (options.existingSession) {
        browser = options.existingSession.browser;
        context = options.existingSession.context;
        logStage('chromium_reused', `version="${browser.version()}"`);
      } else {
        const executablePath = resolveChromiumExecutablePath();
        const launchedBrowser = await launchAuditBrowser();
        if (timedOut || isShuttingDown()) {
          await closeBrowserSafely(launchedBrowser, undefined, undefined, { label: logPrefix });
          if (isShuttingDown()) throw new ShutdownRejectedError();
          throw new Error(`Accessibility scan timed out after ${overallTimeoutMs}ms for ${options.targetUrl}`);
        }
        browser = launchedBrowser;
        registerActiveBrowser(browser, async () => {
          await closeBrowserSafely(browser, context, page, { closeTimeoutMs: 1500, label: logPrefix });
        });
        const browserVersion = browser.version();

        browser.on('disconnected', () => {
          if (!timedOut && currentStage !== 'completed' && currentStage !== 'closing') {
            const err = new Error(
              `Chromium browser disconnected unexpectedly during "${currentStage}" for ${safeTarget}.`,
            );
            console.error(`${logPrefix} ${err.message} rssMB=${getRssMb()}`);
            abortReject?.(err);
          }
        });

        logStage('chromium_launched', `version="${browserVersion}" executable="${executablePath ?? 'default'}"`);

        currentStage = 'context_setup';
        context = await browser.newContext({
          viewport: options.viewport ?? { width: 1440, height: 900 },
          serviceWorkers: 'block',
        });
        if (options.enforcePublicSsrf) {
          await installPublicSsrfRouteGuard(context);
        }
      }

      page = await context.newPage();
      page.setDefaultTimeout(stepTimeoutMs);
      page.setDefaultNavigationTimeout(navigationTimeoutMs);

      page.on('crash', () => {
        const err = new Error(
          `Chromium page crashed during "${currentStage}" (likely container memory exhaustion) for ${safeTarget}.`,
        );
        console.error(`${logPrefix} ${err.message} rssMB=${getRssMb()}`);
        abortReject?.(err);
      });
      page.on('requestfailed', () => {
        failedRequests += 1;
      });
      if (options.enforcePublicSsrf) {
        page.on('response', (response) => {
          void response
            .serverAddr()
            .then((addr) => {
              if (addr?.ipAddress && isPrivateOrReservedIp(addr.ipAddress)) {
                abortReject?.(
                  new Error(
                    `SSRF blocked: socket resolved to private/reserved IP (${addr.ipAddress}), indicating possible DNS rebinding.`,
                  ),
                );
              }
            })
            .catch(() => undefined);
        });
      }

      currentStage = 'navigation';
      throwIfShuttingDown(currentStage);

      // Section 2C: Optional isolated login flow before navigating to protected target
      const loginUsername = options.authConfig?.username?.trim();
      const loginPassword = options.authConfig?.password;
      if (loginUsername && loginPassword && !options.existingSession?.alreadyAuthenticated) {
        const auth = options.authConfig!;
        const explicitLoginUrl = auth.loginUrl?.trim();
        let loginTarget = options.targetUrl;
        if (explicitLoginUrl) {
          const ssrfCheck = await validatePublicAssessmentUrl(explicitLoginUrl);
          if (!ssrfCheck.allowed || !ssrfCheck.normalizedUrl) {
            throw new Error(
              `Authentication failed: login URL rejected (${ssrfCheck.reason ?? 'invalid URL'}).`,
            );
          }
          loginTarget = ssrfCheck.normalizedUrl;
        }

        const loginBudgetMs = Math.min(navigationTimeoutMs, remainingBudgetMs());
        await Promise.race([
          page.goto(loginTarget, {
            waitUntil: 'domcontentloaded',
            timeout: loginBudgetMs,
          }),
          abortPromise,
        ]);

        const userSel =
          auth.usernameSelector?.trim() ||
          'input[type="email"], input[name*="email" i], input[name*="user" i], input[id*="email" i], input[id*="user" i], input[type="text"]';
        const passSel = auth.passwordSelector?.trim() || 'input[type="password"]';
        const submitSel =
          auth.submitSelector?.trim() ||
          'button[type="submit"], input[type="submit"], button:has-text("Sign in"), button:has-text("Log in")';

        const userLoc = page.locator(userSel).first();
        const passLoc = page.locator(passSel).first();
        if ((await userLoc.count()) === 0 || (await passLoc.count()) === 0) {
          throw new Error(
            'Authentication failed: username or password input could not be located on login page.',
          );
        }

        await userLoc.fill(loginUsername, { timeout: 5000 });
        await passLoc.fill(loginPassword, { timeout: 5000 });
        const loginUrlBeforeSubmit = page.url();

        const submitLoc = page.locator(submitSel).first();
        if ((await submitLoc.count()) > 0) {
          await submitLoc.click({ timeout: 5000 });
        } else {
          await passLoc.press('Enter', { timeout: 5000 });
        }

        await page.waitForTimeout(1500);
        await page.waitForLoadState('load', { timeout: 5000 }).catch(() => undefined);

        if (auth.successIndicator?.trim()) {
          const matched = await page
            .locator(auth.successIndicator.trim())
            .first()
            .isVisible()
            .catch(() => false);
          if (!matched) {
            throw new Error(
              `Authentication failed: expected post-login selector "${auth.successIndicator}" did not appear.`,
            );
          }
        } else {
          const stillHasPassword = await page
            .locator('input[type="password"]')
            .first()
            .isVisible()
            .catch(() => false);
          const stayedOnLoginUrl =
            page.url() === loginUrlBeforeSubmit && loginTarget !== options.targetUrl;
          if (stillHasPassword && stayedOnLoginUrl) {
            throw new Error(
              'Authentication failed: login form remained visible after submitting credentials.',
            );
          }
        }
        logStage('auth_completed', 'Session authenticated in isolated incognito context');
      }

      const navBudgetMs = Math.min(navigationTimeoutMs, remainingBudgetMs());
      logStage('navigation_started', `target=${safeTarget} timeoutMs=${navBudgetMs}`);

      let navResponseStatus: number | null = null;
      try {
        const response = await Promise.race([
          page.goto(options.targetUrl, {
            waitUntil: 'domcontentloaded',
            timeout: navBudgetMs,
          }),
          abortPromise,
        ]);
        navResponseStatus = response?.status() ?? null;
        if (options.enforcePublicSsrf && response) {
          const serverAddr = await response.serverAddr().catch(() => null);
          if (serverAddr?.ipAddress && isPrivateOrReservedIp(serverAddr.ipAddress)) {
            throw new Error(
              `SSRF blocked: remote socket IP (${serverAddr.ipAddress}) is in a private/reserved range.`,
            );
          }
        }
      } catch (navErr) {
        const msg = navErr instanceof Error ? navErr.message : String(navErr);
        if (/timeout/i.test(msg)) {
          throw new Error(
            `Navigation timed out after ${navBudgetMs}ms waiting for domcontentloaded at ${options.targetUrl}`,
          );
        }
        if (/crashed|disconnected/i.test(msg)) {
          throw navErr instanceof Error ? navErr : new Error(msg);
        }
        throw new Error(`Navigation to ${options.targetUrl} failed: ${msg.split('\n')[0]}`);
      }

      const finalUrl = page.url();
      if (options.enforcePublicSsrf) {
        const finalCheck = await validatePublicAssessmentUrl(finalUrl);
        if (!finalCheck.allowed) {
          throw new Error(
            `Navigation blocked: redirected to disallowed internal/private address (${finalCheck.reason ?? 'SSRF policy'}).`,
          );
        }
      }
      logStage(
        'navigation_domcontentloaded',
        `status=${navResponseStatus ?? 'none'} finalUrl=${formatScanTargetForLog(finalUrl)} failedRequests=${failedRequests}`,
      );

      currentStage = 'readiness';
      const loadBudgetMs = Math.min(1800, remainingBudgetMs());
      await Promise.race([
        page.waitForLoadState('load', { timeout: loadBudgetMs }).catch(() => undefined),
        abortPromise,
      ]);

      // Wait briefly for client-side routers / React Suspense fallbacks to finish initial hydration
      // without blocking on long-lived analytics or polling requests like networkidle does.
      const hydrationBudgetMs = Math.min(2500, remainingBudgetMs());
      await Promise.race([
        page
          .waitForFunction(
            () => {
              if (document.readyState === 'loading' || !document.body) return false;
              const text = document.body.innerText.trim();
              const nodes = document.querySelectorAll('*').length;
              const looksLikeLoadingShell =
                nodes < 60 && /^(loading|initializing|please wait)\b/i.test(text);
              if (looksLikeLoadingShell) return false;
              return (
                text.length > 0 ||
                document.querySelectorAll('main, h1, h2, p, a, button, input, img, svg, iframe, [role]').length > 0
              );
            },
            undefined,
            { timeout: hydrationBudgetMs },
          )
          .catch(() => undefined),
        abortPromise,
      ]);

      // Confirm DOM structure has settled across two short frames before running axe-core
      const settleDeadline = Date.now() + Math.min(1200, remainingBudgetMs());
      let prevNodes = await page.evaluate(() => document.querySelectorAll('*').length).catch(() => 0);
      while (Date.now() < settleDeadline && !timedOut) {
        await page.waitForTimeout(200);
        const nextNodes = await page.evaluate(() => document.querySelectorAll('*').length).catch(() => prevNodes);
        if (nextNodes === prevNodes) break;
        prevNodes = nextNodes;
      }

      await page
        .evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        )
        .catch(() => undefined);

      const pageInfo = await runStageWithTimeout(
        'page_metadata',
        Math.min(5000, remainingBudgetMs()),
        page.evaluate(() => ({
          title: document.title,
          readyState: document.readyState,
          domNodes: document.querySelectorAll('*').length,
        })),
        abortPromise,
      );
      const pageTitle = pageInfo.title;
      logStage(
        'readiness_settled',
        `readyState=${pageInfo.readyState} domNodes=${pageInfo.domNodes} failedRequests=${failedRequests}`,
      );

      currentStage = 'axe_core';
      throwIfShuttingDown(currentStage);
      const axeBudgetMs = Math.min(25000, remainingBudgetMs());
      logStage('axe_started', `budgetMs=${axeBudgetMs}`);
      const axeResults = await runStageWithTimeout(
        'axe_core',
        axeBudgetMs,
        new AxeBuilder({ page })
          .withTags(axeTagsForWcagLevel(options.wcagLevel))
          .analyze(),
        abortPromise,
      );
      logStage('axe_completed', `violations=${axeResults.violations.length}`);

      const rulesExecuted = Array.from(
        new Set([
          ...(axeResults.violations ?? []).map((v) => v.id),
          ...(axeResults.passes ?? []).map((p) => p.id),
        ]),
      );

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
            affectedElements: v.nodes.slice(0, 20).map((n) => ({
              selector: n.target?.join(', ') || 'document',
              domSnippet: n.html || '',
              pageUrl: finalUrl,
              failureSummary: n.failureSummary ?? '',
            })),
          },
        };
      });

      currentStage = 'screen_reader_snapshot';
      throwIfShuttingDown(currentStage);
      const screenReaderSnapshot =
        options.includeScreenReaderSnapshot === false
          ? {
              pageUrl: finalUrl,
              capturedAt: new Date().toISOString(),
              captureStatus: 'empty' as const,
              captureMethod: 'none' as const,
              captureError: null,
              landmarks: [],
              headings: [],
              focusOrder: [],
              liveRegions: [],
              tree: [],
            }
          : await runStageWithTimeout(
              'screen_reader_snapshot',
              Math.min(10000, remainingBudgetMs()),
              captureScreenReaderSemantics(page, finalUrl, options.screenReaderCaptureOptions),
              abortPromise,
            );
      const diag = screenReaderSnapshot.diagnostics;
      logStage(
        'screen_reader_completed',
        `status=${screenReaderSnapshot.captureStatus ?? 'captured'} method=${screenReaderSnapshot.captureMethod ?? 'unknown'} tree=${screenReaderSnapshot.tree.length} cdpRaw=${diag?.cdpRawCount ?? 0} cdpFiltered=${diag?.cdpFilteredCount ?? 0} cdpResolved=${diag?.cdpResolvedCount ?? 0} domFallback=${diag?.domFallbackCount ?? 0} frames=${diag?.framesScanned ?? 0} headings=${screenReaderSnapshot.headings.length} landmarks=${screenReaderSnapshot.landmarks.length} focus=${screenReaderSnapshot.focusOrder.length}${screenReaderSnapshot.captureError ? ` error="${screenReaderSnapshot.captureError}"` : ''}`,
      );

      currentStage = 'interaction_contracts';
      throwIfShuttingDown(currentStage);
      const contractActionTimeoutMs = Math.min(2500, stepTimeoutMs);
      const interactionContracts =
        options.includeInteractionContracts === false
          ? []
          : await runStageWithTimeout(
              'interaction_contracts',
              Math.min(15000, remainingBudgetMs()),
              runInteractionContracts(page, { actionTimeoutMs: contractActionTimeoutMs }),
              abortPromise,
            );
      logStage(
        'contracts_completed',
        `results=${interactionContracts.map((c) => `${c.componentType}:${c.status}`).join(',')}`,
      );

      // Section 2D: Real Keyboard Interaction Recording
      let keyboardAudit: KeyboardInteractionRecord | undefined;
      if (options.includeKeyboardAudit !== false && remainingBudgetMs() > 3000) {
        keyboardAudit = await runStageWithTimeout(
          'keyboard_recording',
          Math.min(8000, remainingBudgetMs()),
          recordKeyboardInteractionSequence(page),
          abortPromise,
        ).catch(() => undefined);

        if (keyboardAudit && keyboardAudit.keyboardTrapsDetected > 0) {
          const trapPriority = computeIssuePriority({
            ruleId: 'keyboard-trap',
            severity: 'critical',
            nodeCount: keyboardAudit.keyboardTrapsDetected,
            origin: 'deterministic_playwright',
          });
          issues.push({
            ruleId: 'keyboard-trap',
            title: 'Keyboard focus trap blocks Tab traversal',
            severity: 'critical',
            priorityScore: trapPriority.priorityScore,
            priorityRationale: trapPriority.priorityRationale,
            blocksCriticalTask: true,
            frequencyCount: keyboardAudit.keyboardTrapsDetected,
            findingConfidence: trapPriority.findingConfidence,
            category: 'keyboard',
            wcagCriterion: '2.1.2',
            wcagLevel: 'A',
            origin: 'deterministic_playwright',
            selector:
              keyboardAudit.tabSequence.find((s) => s.trapped)?.selector || 'document',
            domSnippet:
              keyboardAudit.tabSequence.find((s) => s.trapped)?.tag || 'interactive element',
            pageUrl: finalUrl,
            humanImpactSummary:
              'Keyboard-only and switch users cannot navigate past this component using Tab / Shift+Tab.',
            affectedUserGroups: inferAffectedUserGroups('keyboard'),
            evidence: {
              trapsDetected: keyboardAudit.keyboardTrapsDetected,
              tabStepsRecorded: keyboardAudit.tabSequence.length,
            },
          });
        }

        if (keyboardAudit && keyboardAudit.missingFocusIndicatorCount > 0) {
          const focusPriority = computeIssuePriority({
            ruleId: 'focus-visible-indicator',
            severity: 'serious',
            nodeCount: keyboardAudit.missingFocusIndicatorCount,
            origin: 'deterministic_playwright',
          });
          const firstMissing = keyboardAudit.tabSequence.find((s) => !s.focusVisible);
          issues.push({
            ruleId: 'focus-visible-indicator',
            title: 'Focused interactive element lacks a visible focus indicator',
            severity: 'serious',
            priorityScore: focusPriority.priorityScore,
            priorityRationale: focusPriority.priorityRationale,
            blocksCriticalTask: false,
            frequencyCount: keyboardAudit.missingFocusIndicatorCount,
            findingConfidence: focusPriority.findingConfidence,
            category: 'keyboard',
            wcagCriterion: '2.4.7',
            wcagLevel: 'AA',
            origin: 'deterministic_playwright',
            selector: firstMissing?.selector || 'interactive element',
            domSnippet: `<${firstMissing?.tag ?? 'button'}>${firstMissing?.name ?? ''}</${firstMissing?.tag ?? 'button'}>`,
            pageUrl: finalUrl,
            humanImpactSummary:
              'Sighted keyboard users lose track of where focus rests when outline and focus-ring styles are suppressed.',
            affectedUserGroups: inferAffectedUserGroups('keyboard'),
            evidence: {
              missingFocusIndicatorCount: keyboardAudit.missingFocusIndicatorCount,
            },
          });
        }
      }

      // Stage 1 (original_assessment) & Stage 2 (issue_highlighted) Screenshots for genuinely rendered pages
      let baselineScreenshotBuffer: Buffer | undefined;
      if (options.captureScreenshots !== false && remainingBudgetMs() > 2500) {
        try {
          const baseBuf = await page.screenshot({
            type: 'jpeg',
            quality: SCREENSHOT_LIMITS.jpegQuality,
            timeout: 2500,
          });
          if (baseBuf.byteLength > 0 && baseBuf.byteLength <= SCREENSHOT_LIMITS.maxBytes) {
            baselineScreenshotBuffer = Buffer.from(baseBuf);
          }
        } catch {
          // Baseline viewport screenshot best-effort; never fail scan
        }
        if (issues.length > 0) {
          await captureHighlightedIssueScreenshots(page, issues.slice(0, 6)).catch(() => undefined);
        }
      }

      // Section 3.3: 320px Responsive Reflow & 200% Text Scaling Check (WCAG 1.4.10 / 1.4.4)
      if (remainingBudgetMs() > 3000) {
        const originalViewport = options.viewport ?? { width: 1440, height: 900 };
        const reflowRes = await page
          .evaluate(() => {
            const origFont = document.documentElement.style.fontSize;
            document.documentElement.style.fontSize = '200%';
            const overflowAt200 =
              document.documentElement.scrollWidth > window.innerWidth + 24;
            const scrollW200 = document.documentElement.scrollWidth;
            const innerW200 = window.innerWidth;
            document.documentElement.style.fontSize = origFont;
            return { overflowAt200, scrollW200, innerW200 };
          })
          .catch(() => ({ overflowAt200: false, scrollW200: 0, innerW200: 0 }));

        await page.setViewportSize({ width: 320, height: 700 }).catch(() => undefined);
        const reflow320 = await page
          .evaluate(() => ({
            overflowAt320: document.documentElement.scrollWidth > window.innerWidth + 8,
            scrollW320: document.documentElement.scrollWidth,
            innerW320: window.innerWidth,
          }))
          .catch(() => ({ overflowAt320: false, scrollW320: 0, innerW320: 0 }));
        await page.setViewportSize(originalViewport).catch(() => undefined);

        if (reflow320.overflowAt320 || reflowRes.overflowAt200) {
          const reflowPriority = computeIssuePriority({
            ruleId: 'responsive-reflow-200',
            severity: 'serious',
            nodeCount: 1,
            origin: 'deterministic_playwright',
          });
          issues.push({
            ruleId: 'responsive-reflow-200',
            title: 'Horizontal overflow or clipping detected under 320px reflow / 200% text scaling',
            severity: 'serious',
            priorityScore: reflowPriority.priorityScore,
            priorityRationale: reflowPriority.priorityRationale,
            blocksCriticalTask: false,
            frequencyCount: 1,
            findingConfidence: reflowPriority.findingConfidence,
            category: 'structure',
            wcagCriterion: reflow320.overflowAt320 ? '1.4.10' : '1.4.4',
            wcagLevel: 'AA',
            origin: 'deterministic_playwright',
            selector: 'html, body',
            domSnippet: `320px viewport scrollWidth=${reflow320.scrollW320}px; 200% text scrollWidth=${reflowRes.scrollW200}px`,
            pageUrl: finalUrl,
            humanImpactSummary:
              'Low-vision users zooming pages to 200%–400% experience horizontal scrolling or overlapping text.',
            affectedUserGroups: ['Low-vision users', 'Screen magnifier users', 'Mobile users'],
            evidence: {
              overflowAt320: reflow320.overflowAt320,
              scrollWidthAt320: reflow320.scrollW320,
              overflowAt200: reflowRes.overflowAt200,
              scrollWidthAt200: reflowRes.scrollW200,
            },
          });
        }
      }

      // Collect same-origin links for multi-page crawl discovery
      const discoveredLinks = await page
        .evaluate(() => {
          const origin = window.location.origin;
          const hrefs: string[] = [];
          for (const a of Array.from(document.querySelectorAll('a[href]'))) {
            try {
              const u = new URL((a as HTMLAnchorElement).href, window.location.href);
              if (u.origin === origin && /^https?:$/i.test(u.protocol)) {
                u.hash = '';
                hrefs.push(u.toString());
              }
            } catch {
              // ignore malformed href
            }
            if (hrefs.length >= 60) break;
          }
          return Array.from(new Set(hrefs));
        })
        .catch(() => [] as string[]);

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

      const deduplicatedIssues = normalizeAndDeduplicateIssues(issues);
      deduplicatedIssues.sort((a, b) => b.priorityScore - a.priorityScore);
      currentStage = 'completed';
      logStage(
        'scan_completed',
        `issues=${deduplicatedIssues.length} raw=${issues.length} failedRequests=${failedRequests}`,
      );

      return {
        pageUrl: finalUrl,
        pageTitle,
        axeVersion: axeResults.testEngine?.version ?? 'axe-core',
        playwrightVersion: `playwright/chromium ${browser.version()}`,
        elementsInspected: pageInfo.domNodes,
        rulesExecuted,
        discoveredLinks,
        keyboardAudit,
        issues: deduplicatedIssues,
        screenReaderSnapshot,
        interactionContracts,
        baselineScreenshotBuffer,
      };
    };

    try {
      const scanPromise = executeScan();
      // Attach no-op rejection handler so late post-timeout rejections cannot trigger unhandledRejection
      scanPromise.catch(() => undefined);

      const deadlinePromise = new Promise<never>((_resolve, reject) => {
        deadlineTimer = setTimeout(() => {
          timedOut = true;
          const err = new Error(
            `Accessibility scan timed out after ${overallTimeoutMs}ms during "${currentStage}" for ${options.targetUrl}`,
          );
          console.error(`${logPrefix} ${err.message} rssMB=${getRssMb()}`);
          reject(err);
        }, overallTimeoutMs);
      });

      return await Promise.race([scanPromise, deadlinePromise]);
    } finally {
      unregisterAbort();
      if (deadlineTimer) clearTimeout(deadlineTimer);
      currentStage = 'closing';
      if (options.existingSession) {
        const activePage = page as Page | null;
        if (activePage) {
          await activePage.close().catch(() => undefined);
        }
      } else {
        await closeBrowserSafely(browser, context, page, { label: logPrefix });
      }
      logStage('browser_closed');
    }
  });
}

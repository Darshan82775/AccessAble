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
  playwrightVersion: string;
  issues: ScannedIssue[];
  screenReaderSnapshot: CapturedScreenReaderSnapshot;
  interactionContracts: InteractionContractExecutionResult[];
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

export async function runAccessibilityScan(options: {
  targetUrl: string;
  wcagLevel: WcagTarget;
  includeScreenReaderSnapshot?: boolean;
  includeInteractionContracts?: boolean;
  viewport?: { width: number; height: number };
  timeoutMs?: number;
  navigationTimeoutMs?: number;
  overallTimeoutMs?: number;
  assessmentId?: string;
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
      let failedRequests = 0;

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

      currentStage = 'navigation';
      throwIfShuttingDown(currentStage);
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
                document.querySelectorAll('main, h1, h2, p, a, button, input, img, svg').length > 0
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

      currentStage = 'screen_reader_snapshot';
      throwIfShuttingDown(currentStage);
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
          : await runStageWithTimeout(
              'screen_reader_snapshot',
              Math.min(10000, remainingBudgetMs()),
              captureScreenReaderSemantics(page, finalUrl),
              abortPromise,
            );
      logStage(
        'screen_reader_completed',
        `headings=${screenReaderSnapshot.headings.length} landmarks=${screenReaderSnapshot.landmarks.length}`,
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
      currentStage = 'completed';
      logStage('scan_completed', `issues=${issues.length} failedRequests=${failedRequests}`);

      return {
        pageUrl: finalUrl,
        pageTitle,
        axeVersion: axeResults.testEngine?.version ?? 'axe-core',
        playwrightVersion: `playwright/chromium ${browserVersion}`,
        issues,
        screenReaderSnapshot,
        interactionContracts,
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
      await closeBrowserSafely(browser, context, page, { label: logPrefix });
      logStage('browser_closed');
    }
  });
}

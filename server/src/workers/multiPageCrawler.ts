import { formatMemoryForLog, withHeavyJobLock } from '../lib/heavyJobController.ts';
import { normalizeAndDeduplicateIssues, normalizePageUrlForKey } from '../lib/issueNormalization.ts';
import {
  fetchPublicTextWithSsrfCheck,
  validatePublicAssessmentUrl,
} from '../lib/ssrf.ts';
import {
  closeBrowserSafely,
  installPublicSsrfRouteGuard,
  launchAuditBrowser,
  runAccessibilityScan,
  type KeyboardInteractionRecord,
  type ReusableScanSession,
  type ScanAuthConfig,
  type ScanExecutionResult,
  type WcagTarget,
} from './accessibilityScanner.ts';
import { buildModeCapabilities, type ScanCoverageTelemetry } from './sourceAccessibilityAnalyzer.ts';

export interface MultiPageCrawlConfig {
  maxPages?: number;
  crawlDepth?: number;
  respectRobotsTxt?: boolean;
}

export interface MultiPageCrawlResult {
  primaryResult: ScanExecutionResult;
  combinedIssues: ScanExecutionResult['issues'];
  keyboardAudit?: KeyboardInteractionRecord;
  scanCoverage: ScanCoverageTelemetry & {
    pagesSkipped: Array<{ url: string; reason: string }>;
    failedPages: Array<{ url: string; error: string }>;
    pageResults: Array<{
      url: string;
      pageTitle: string;
      issuesCount: number;
      elementsInspected: number;
    }>;
  };
}

async function fetchRobotsDisallowedPrefixes(
  origin: string,
  urlValidator?: typeof validatePublicAssessmentUrl,
): Promise<string[]> {
  try {
    const res = await fetchPublicTextWithSsrfCheck(`${origin}/robots.txt`, {
      timeoutMs: 3500,
      maxBytes: 128_000,
      urlValidator,
    });
    if (!res.ok) return [];
    const text = res.text;
    const disallowed: string[] = [];
    let activeForUs = false;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.split('#')[0].trim();
      if (!line) continue;
      const [keyRaw, ...rest] = line.split(':');
      const key = keyRaw.trim().toLowerCase();
      const val = rest.join(':').trim();
      if (key === 'user-agent') {
        activeForUs = val === '*' || val.toLowerCase().includes('accessable');
      } else if (activeForUs && key === 'disallow' && val) {
        disallowed.push(val);
      }
    }
    return disallowed;
  } catch {
    return [];
  }
}

async function fetchSitemapUrls(
  origin: string,
  limit = 30,
  urlValidator?: typeof validatePublicAssessmentUrl,
): Promise<string[]> {
  try {
    const res = await fetchPublicTextWithSsrfCheck(`${origin}/sitemap.xml`, {
      timeoutMs: 3500,
      maxBytes: 512_000,
      urlValidator,
    });
    if (!res.ok) return [];
    const xml = res.text;
    const urls: string[] = [];
    const matches = xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi);
    for (const match of matches) {
      if (urls.length >= limit) break;
      try {
        const parsed = new URL(match[1].trim());
        if (parsed.origin === origin) {
          parsed.hash = '';
          urls.push(parsed.toString());
        }
      } catch {
        // ignore invalid loc
      }
    }
    return Array.from(new Set(urls));
  } catch {
    return [];
  }
}

function isBlockedByRobots(urlStr: string, disallowedPrefixes: string[]): boolean {
  try {
    const pathname = new URL(urlStr).pathname;
    return disallowedPrefixes.some((prefix) => {
      if (prefix === '/') return true;
      return pathname.startsWith(prefix);
    });
  } catch {
    return false;
  }
}

export async function executeMultiPageCrawl(params: {
  entryUrl: string;
  wcagLevel: WcagTarget;
  includeScreenReaderSnapshot: boolean;
  includeKeyboardAudit: boolean;
  viewport?: { width: number; height: number };
  crawlConfig?: MultiPageCrawlConfig;
  authConfig?: ScanAuthConfig;
  assessmentId?: string;
  urlValidator?: typeof validatePublicAssessmentUrl;
}): Promise<MultiPageCrawlResult> {
  const maxPages = Math.min(8, Math.max(1, params.crawlConfig?.maxPages ?? 1));
  const maxDepth = Math.min(3, Math.max(1, params.crawlConfig?.crawlDepth ?? 2));
  const respectRobots = params.crawlConfig?.respectRobotsTxt !== false;

  const entryParsed = new URL(params.entryUrl);
  const origin = entryParsed.origin;

  const disallowedPrefixes = respectRobots
    ? await fetchRobotsDisallowedPrefixes(origin, params.urlValidator)
    : [];
  const sitemapUrls =
    maxPages > 1 ? await fetchSitemapUrls(origin, 25, params.urlValidator) : [];

  const queue: Array<{ url: string; depth: number }> = [{ url: params.entryUrl, depth: 0 }];
  const queuedKeys = new Set<string>([normalizePageUrlForKey(params.entryUrl)]);

  for (const smUrl of sitemapUrls) {
    const key = normalizePageUrlForKey(smUrl);
    if (!queuedKeys.has(key)) {
      queuedKeys.add(key);
      queue.push({ url: smUrl, depth: 1 });
    }
  }

  const visitedKeys = new Set<string>();
  const scannedResults: ScanExecutionResult[] = [];
  const pagesSkipped: Array<{ url: string; reason: string }> = [];
  const failedPages: Array<{ url: string; error: string }> = [];
  const pageResults: Array<{
    url: string;
    pageTitle: string;
    issuesCount: number;
    elementsInspected: number;
  }> = [];

  const validateUrl = params.urlValidator ?? validatePublicAssessmentUrl;
  const crawlLabel = params.entryUrl;

  await withHeavyJobLock(
    {
      type: 'url_assessment',
      id: params.assessmentId,
      label: `multi-crawl:${crawlLabel}`,
    },
    async () => {
      const browser = await launchAuditBrowser();
      const context = await browser.newContext({
        viewport: params.viewport ?? { width: 1440, height: 900 },
        serviceWorkers: 'block',
      });
      await installPublicSsrfRouteGuard(context, validateUrl);
      const sharedSession: ReusableScanSession = {
        browser,
        context,
        alreadyAuthenticated: false,
      };
      console.log(`[multi-crawl] shared_browser_launched ${formatMemoryForLog()}`);

      try {
        while (queue.length > 0 && scannedResults.length < maxPages) {
          const nextItem = queue.shift()!;
          const normKey = normalizePageUrlForKey(nextItem.url);
          if (visitedKeys.has(normKey)) {
            continue;
          }
          visitedKeys.add(normKey);

          if (
            respectRobots &&
            scannedResults.length > 0 &&
            isBlockedByRobots(nextItem.url, disallowedPrefixes)
          ) {
            pagesSkipped.push({ url: nextItem.url, reason: 'Blocked by robots.txt Disallow directive' });
            continue;
          }

          const ssrf = await validateUrl(nextItem.url);
          if (!ssrf.allowed || !ssrf.normalizedUrl) {
            pagesSkipped.push({
              url: nextItem.url,
              reason: ssrf.reason ?? 'Failed public URL safety check',
            });
            continue;
          }

          try {
            const scanRes = await runAccessibilityScan({
              targetUrl: ssrf.normalizedUrl,
              wcagLevel: params.wcagLevel,
              includeScreenReaderSnapshot:
                scannedResults.length === 0 ? params.includeScreenReaderSnapshot : false,
              includeKeyboardAudit: scannedResults.length === 0 ? params.includeKeyboardAudit : false,
              includeInteractionContracts: scannedResults.length === 0,
              captureScreenshots: scannedResults.length < 3,
              viewport: params.viewport,
              authConfig: params.authConfig,
              enforcePublicSsrf: !params.urlValidator,
              existingSession: sharedSession,
              assessmentId: params.assessmentId,
            });

            // Once first page succeeds (including optional login), keep reusing authenticated context without re-submitting credentials
            sharedSession.alreadyAuthenticated = true;

            scannedResults.push(scanRes);
            pageResults.push({
              url: scanRes.pageUrl,
              pageTitle: scanRes.pageTitle,
              issuesCount: scanRes.issues.length,
              elementsInspected: scanRes.elementsInspected,
            });

            if (nextItem.depth < maxDepth && scannedResults.length + queue.length < 35) {
              for (const link of scanRes.discoveredLinks ?? []) {
                const linkKey = normalizePageUrlForKey(link);
                if (!visitedKeys.has(linkKey) && !queuedKeys.has(linkKey)) {
                  queuedKeys.add(linkKey);
                  queue.push({ url: link, depth: nextItem.depth + 1 });
                }
              }
            }
          } catch (err) {
            // If login or entry page failed, abort immediately instead of crawling logged-out pages
            if (scannedResults.length === 0) {
              throw err;
            }
            failedPages.push({
              url: nextItem.url,
              error: err instanceof Error ? err.message : 'Page scan failed',
            });
          }
        }
      } finally {
        await closeBrowserSafely(browser, context, undefined, { label: '[multi-crawl]' });
      }
    },
  );

  for (const remaining of queue) {
    if (pagesSkipped.length < 25) {
      pagesSkipped.push({
        url: remaining.url,
        reason: `Skipped beyond configured crawl limit (maxPages=${maxPages})`,
      });
    }
  }

  const primaryResult = scannedResults[0];
  if (!primaryResult) {
    throw new Error('Multi-page crawl could not complete any page scan.');
  }

  const allRawIssues = scannedResults.flatMap((r) => r.issues);
  const combinedIssues = normalizeAndDeduplicateIssues(allRawIssues);
  combinedIssues.sort((a, b) => b.priorityScore - a.priorityScore);

  const combinedRules = Array.from(new Set(scannedResults.flatMap((r) => r.rulesExecuted)));
  const totalElementsInspected = scannedResults.reduce(
    (sum, r) => sum + (r.elementsInspected ?? 0),
    0,
  );

  const limitations: string[] = [];
  if (pagesSkipped.length > 0) {
    limitations.push(
      `${pagesSkipped.length} discovered route(s) skipped due to maxPages=${maxPages} crawl cap or robots.txt.`,
    );
  }
  if (failedPages.length > 0) {
    limitations.push(`${failedPages.length} secondary route(s) failed during navigation or timeout.`);
  }

  const primaryKeyboardStatus = !params.includeKeyboardAudit
    ? 'not_run'
    : !primaryResult.keyboardAudit
      ? 'not_run'
      : !primaryResult.keyboardAudit.shiftTabVerified ||
          primaryResult.keyboardAudit.tabSequence.length === 0
        ? 'partial'
        : 'completed';

  return {
    primaryResult,
    combinedIssues,
    keyboardAudit: primaryResult.keyboardAudit,
    scanCoverage: {
      archiveLabel: params.entryUrl,
      filesDiscovered: 0,
      filesScanned: 0,
      filesSkippedCount: 0,
      filesSkipped: [],
      scannedFiles: scannedResults.map((r) => r.pageUrl),
      pagesDiscovered: queuedKeys.size,
      pagesScanned: scannedResults.length,
      rulesExecuted: combinedRules,
      elementsInspected: totalElementsInspected,
      completionStatus:
        combinedIssues.length === 0
          ? 'no_issues_found'
          : failedPages.length > 0
            ? 'partial_static_source'
            : 'complete',
      limitations,
      modeCapabilities: buildModeCapabilities({
        mode: 'url',
        isRendered: true,
        pagesScanned: scannedResults.length,
        maxPagesConfigured: maxPages,
        keyboardStatus: primaryKeyboardStatus,
        screenReaderIncluded: params.includeScreenReaderSnapshot,
        screenshotsCaptured: scannedResults.some((r) =>
          r.issues.some((i) => Boolean(i._pendingScreenshotBuffer)),
        ),
      }),
      pagesSkipped,
      failedPages,
      pageResults,
    },
  };
}

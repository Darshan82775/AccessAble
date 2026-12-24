import fs from 'node:fs/promises';
import path from 'node:path';
import { computeIssuePriority } from '../lib/prioritisation.ts';
import type { ScannedIssue } from './accessibilityScanner.ts';

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  '.vite',
  'dist',
  'build',
  'coverage',
  '__MACOSX',
]);

const ANALYZABLE_SOURCE_EXT = new Set(['.html', '.htm', '.jsx', '.tsx', '.vue', '.svelte']);
const ASSET_OR_SKIPPED_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.map',
  '.lock',
  '.zip',
  '.pdf',
]);

export interface SkippedFileRecord {
  path: string;
  reason: string;
}

export type ModeCapabilityStatus =
  | 'executed'
  | 'partial'
  | 'unsupported'
  | 'not_run'
  | 'advisory_only';

export interface ModeCapabilityRecord {
  capability: string;
  status: ModeCapabilityStatus;
  detail: string;
}

export interface ScanCoverageTelemetry {
  repositorySlug?: string;
  branch?: string;
  archiveLabel?: string;
  filesDiscovered: number;
  filesScanned: number;
  filesSkippedCount: number;
  filesSkipped: SkippedFileRecord[];
  scannedFiles: string[];
  pagesDiscovered: number;
  pagesScanned: number;
  rulesExecuted: string[];
  elementsInspected: number;
  completionStatus: 'complete' | 'partial_static_source' | 'no_issues_found';
  limitations: string[];
  modeCapabilities?: ModeCapabilityRecord[];
}

export function buildModeCapabilities(params: {
  mode: 'url' | 'archive' | 'github';
  isRendered: boolean;
  pagesScanned: number;
  maxPagesConfigured?: number;
  keyboardStatus: 'completed' | 'partial' | 'unsupported_source_only' | 'not_run';
  screenReaderIncluded: boolean;
  screenshotsCaptured: boolean;
}): ModeCapabilityRecord[] {
  const keyboardCapabilityStatus: ModeCapabilityStatus =
    params.keyboardStatus === 'completed'
      ? 'executed'
      : params.keyboardStatus === 'partial'
        ? 'partial'
        : params.keyboardStatus === 'unsupported_source_only'
          ? 'unsupported'
          : 'not_run';

  if (params.mode === 'url') {
    return [
      {
        capability: 'Rendered accessibility testing',
        status: 'executed',
        detail: `Playwright + axe-core evaluated ${params.pagesScanned} rendered page(s).`,
      },
      {
        capability: 'Multi-page assessment',
        status: (params.maxPagesConfigured ?? 1) > 1 ? 'executed' : 'not_run',
        detail:
          (params.maxPagesConfigured ?? 1) > 1
            ? `Crawled ${params.pagesScanned} page(s) up to configured limit (${params.maxPagesConfigured}).`
            : 'Single-page scan requested (Max Pages = 1).',
      },
      {
        capability: 'Keyboard audit',
        status: keyboardCapabilityStatus,
        detail:
          keyboardCapabilityStatus === 'executed'
            ? 'Live Tab / Shift+Tab / Escape traversal completed.'
            : keyboardCapabilityStatus === 'partial'
              ? 'Keyboard traversal started but full Shift+Tab verification was incomplete.'
              : 'Keyboard traversal not run.',
      },
      {
        capability: 'Screen-reader semantics',
        status: params.screenReaderIncluded ? 'executed' : 'not_run',
        detail: params.screenReaderIncluded
          ? 'Computed accessibility tree captured from Chromium.'
          : 'Screen-reader snapshot disabled for this scan.',
      },
      {
        capability: 'Interaction contracts',
        status: 'executed',
        detail: 'Interactive widget discovery and state transition checks available.',
      },
      {
        capability: 'Issue screenshots',
        status: params.screenshotsCaptured ? 'executed' : 'not_run',
        detail: params.screenshotsCaptured
          ? 'Bounded element-highlighted JPEGs stored in Supabase Storage.'
          : 'No element screenshots captured for this scan.',
      },
      {
        capability: 'Repair verification',
        status: 'advisory_only',
        detail: 'URL scans generate copyable suggested fixes only (no repository source access).',
      },
      {
        capability: 'Source-only analysis',
        status: 'unsupported',
        detail: 'Not applicable to external live URL scans.',
      },
    ];
  }

  const label = params.mode === 'github' ? 'GitHub repository' : 'ZIP archive';
  return [
    {
      capability: 'Rendered accessibility testing',
      status: params.isRendered ? 'executed' : 'unsupported',
      detail: params.isRendered
        ? `Compiled/static entry HTML rendered and audited in Chromium (${label}).`
        : `${label} relies on unbuilt UI source without compiled dist/ output; Playwright could not render the full app.`,
    },
    {
      capability: 'Multi-page assessment',
      status: 'unsupported',
      detail: `${label} mode inspects source files and single entry HTML only; multi-page URL crawling is unsupported.`,
    },
    {
      capability: 'Keyboard audit',
      status: keyboardCapabilityStatus,
      detail:
        keyboardCapabilityStatus === 'unsupported'
          ? 'Unsupported on unbuilt source-only projects; static click-keyboard handler rules ran instead.'
          : keyboardCapabilityStatus === 'executed'
            ? 'Live Tab / Shift+Tab traversal executed on rendered entry page.'
            : keyboardCapabilityStatus === 'partial'
              ? 'Partial keyboard traversal executed on rendered entry page.'
              : 'Keyboard audit not run.',
    },
    {
      capability: 'Screen-reader semantics',
      status: params.isRendered && params.screenReaderIncluded ? 'executed' : 'unsupported',
      detail:
        params.isRendered && params.screenReaderIncluded
          ? 'Captured computed accessibility tree from rendered entry HTML.'
          : 'Screen-reader DOM tree requires rendered browser output.',
    },
    {
      capability: 'Interaction contracts',
      status: params.isRendered ? 'executed' : 'unsupported',
      detail: params.isRendered
        ? 'Interactive widget checks executed against rendered entry HTML.'
        : 'Interaction contracts cannot execute on unbuilt source-only projects.',
    },
    {
      capability: 'Issue screenshots',
      status: params.isRendered && params.screenshotsCaptured ? 'executed' : 'unsupported',
      detail:
        params.isRendered && params.screenshotsCaptured
          ? 'Bounded element-highlighted JPEGs stored in Supabase Storage.'
          : 'Screenshots unavailable for unbuilt source-only projects that cannot render.',
    },
    {
      capability: 'Repair verification',
      status: params.isRendered ? 'executed' : 'partial',
      detail: params.isRendered
        ? 'Isolated static server + Chromium verification available.'
        : 'Source syntax & fragment checks only when compiled dependencies are unavailable (outcomes marked inconclusive/blocked rather than verified).',
    },
    {
      capability: 'Source-only analysis',
      status: 'executed',
      detail: 'Static HTML/JSX/TSX accessibility inspection executed across source files.',
    },
  ];
}

export type SourceAnalyzedIssue = ScannedIssue & {
  filePath: string;
  lineNumber: number;
};

export interface SourceAnalysisSummary {
  issues: SourceAnalyzedIssue[];
  filesDiscovered: number;
  filesScanned: number;
  filesSkippedCount: number;
  filesSkipped: SkippedFileRecord[];
  scannedFiles: string[];
  rulesExecuted: string[];
  elementsInspected: number;
  limitations: string[];
}

export const SOURCE_WCAG_RULES_EXECUTED = [
  'html-has-lang',
  'image-alt',
  'button-name',
  'link-name',
  'label',
  'frame-title',
  'clickable-non-interactive-element',
];

interface ParsedAttribute {
  name: string;
  rawValue: string;
  isDynamic: boolean;
}

interface ParsedSourceTag {
  tagName: string;
  lowerTag: string;
  startIndex: number;
  openEndIndex: number;
  selfClosing: boolean;
  hasSpread: boolean;
  insideConditional: boolean;
  attrs: Map<string, ParsedAttribute>;
  rawAttrsText: string;
  rawOpenTag: string;
}

function computeLineNumber(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

function stripQuotes(raw: string): string {
  if (
    raw.length >= 2 &&
    ((raw.startsWith('"') && raw.endsWith('"')) ||
      (raw.startsWith("'") && raw.endsWith("'")) ||
      (raw.startsWith('`') && raw.endsWith('`')))
  ) {
    return raw.slice(1, -1);
  }
  return raw;
}

function findMatchingBrace(text: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '{') {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === ch) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '$' && text[i + 1] === '{') {
          const innerClose = findMatchingBrace(text, i + 1);
          if (innerClose === -1) return -1;
          i = innerClose + 1;
          continue;
        }
        if (text[i] === '`') {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const endComment = text.indexOf('*/', i + 2);
      if (endComment === -1) return -1;
      i = endComment + 2;
      continue;
    }
    i += 1;
  }
  return -1;
}

function skipWhitespaceAndComments(text: string, idx: number): number {
  let i = idx;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2);
      i = nl === -1 ? text.length : nl + 1;
      continue;
    }
    break;
  }
  return i;
}

function isLikelyConditionalPrefix(content: string, tagStartIndex: number): boolean {
  const before = content.slice(Math.max(0, tagStartIndex - 80), tagStartIndex);
  return /(?:&&|\|\||\?|:)\s*\(?\s*$/.test(before);
}

function parseOpeningTagAt(
  content: string,
  startIndex: number,
): { tag: ParsedSourceTag; failedReason?: string } | null {
  if (content[startIndex] !== '<') return null;
  if (startIndex > 0 && /[A-Za-z0-9_$\])]/.test(content[startIndex - 1])) {
    return null;
  }
  const headMatch = /^<([A-Za-z][A-Za-z0-9._-]*)(?=[\s/>])/.exec(
    content.slice(startIndex, startIndex + 120),
  );
  if (!headMatch) return null;

  const tagName = headMatch[1];
  const lowerTag = tagName.toLowerCase();
  const attrsStart = startIndex + 1 + tagName.length;
  const attrs = new Map<string, ParsedAttribute>();
  let hasSpread = false;
  let j = attrsStart;

  while (j < content.length) {
    j = skipWhitespaceAndComments(content, j);
    if (j >= content.length) {
      return {
        tag: {
          tagName,
          lowerTag,
          startIndex,
          openEndIndex: content.length,
          selfClosing: false,
          hasSpread,
          insideConditional: isLikelyConditionalPrefix(content, startIndex),
          attrs,
          rawAttrsText: content.slice(attrsStart, content.length),
          rawOpenTag: content.slice(startIndex, Math.min(content.length, startIndex + 240)),
        },
        failedReason: `Unclosed <${tagName}> opening tag around line ${computeLineNumber(content, startIndex)}`,
      };
    }

    if (content[j] === '/' && content[j + 1] === '>') {
      const openEndIndex = j + 2;
      return {
        tag: {
          tagName,
          lowerTag,
          startIndex,
          openEndIndex,
          selfClosing: true,
          hasSpread,
          insideConditional: isLikelyConditionalPrefix(content, startIndex),
          attrs,
          rawAttrsText: content.slice(attrsStart, j),
          rawOpenTag: content.slice(startIndex, openEndIndex),
        },
      };
    }

    if (content[j] === '>') {
      const openEndIndex = j + 1;
      return {
        tag: {
          tagName,
          lowerTag,
          startIndex,
          openEndIndex,
          selfClosing: false,
          hasSpread,
          insideConditional: isLikelyConditionalPrefix(content, startIndex),
          attrs,
          rawAttrsText: content.slice(attrsStart, j),
          rawOpenTag: content.slice(startIndex, openEndIndex),
        },
      };
    }

    if (content[j] === '{') {
      const closeBrace = findMatchingBrace(content, j);
      if (closeBrace === -1) {
        return {
          tag: {
            tagName,
            lowerTag,
            startIndex,
            openEndIndex: startIndex + 1,
            selfClosing: false,
            hasSpread,
            insideConditional: false,
            attrs,
            rawAttrsText: '',
            rawOpenTag: content.slice(startIndex, startIndex + 80),
          },
          failedReason: `Unbalanced JSX brace in <${tagName}> around line ${computeLineNumber(content, startIndex)}`,
        };
      }
      const expr = content.slice(j + 1, closeBrace).trim();
      if (expr.startsWith('...')) {
        hasSpread = true;
      }
      j = closeBrace + 1;
      continue;
    }

    const nameMatch = /^[A-Za-z_:@][A-Za-z0-9_.:@-]*/.exec(content.slice(j, j + 120));
    if (!nameMatch) {
      // Not a valid HTML/JSX tag header (e.g. a TS comparison)
      return null;
    }

    const attrName = nameMatch[0];
    j += attrName.length;
    j = skipWhitespaceAndComments(content, j);

    if (content[j] === '=') {
      j = skipWhitespaceAndComments(content, j + 1);
      if (content[j] === '"' || content[j] === "'") {
        const quote = content[j];
        const valStart = j;
        j += 1;
        while (j < content.length) {
          if (content[j] === '\\') {
            j += 2;
            continue;
          }
          if (content[j] === quote) {
            j += 1;
            break;
          }
          j += 1;
        }
        attrs.set(attrName.toLowerCase(), {
          name: attrName,
          rawValue: content.slice(valStart, j),
          isDynamic: false,
        });
      } else if (content[j] === '{') {
        const closeBrace = findMatchingBrace(content, j);
        if (closeBrace === -1) {
          return {
            tag: {
              tagName,
              lowerTag,
              startIndex,
              openEndIndex: startIndex + 1,
              selfClosing: false,
              hasSpread,
              insideConditional: false,
              attrs,
              rawAttrsText: '',
              rawOpenTag: content.slice(startIndex, startIndex + 80),
            },
            failedReason: `Unbalanced attribute expression for "${attrName}" on <${tagName}> around line ${computeLineNumber(content, startIndex)}`,
          };
        }
        attrs.set(attrName.toLowerCase(), {
          name: attrName,
          rawValue: content.slice(j, closeBrace + 1),
          isDynamic: true,
        });
        j = closeBrace + 1;
      } else {
        const unquotedMatch = /^[^\s/>]+/.exec(content.slice(j, j + 120));
        const val = unquotedMatch ? unquotedMatch[0] : '';
        j += val.length;
        attrs.set(attrName.toLowerCase(), {
          name: attrName,
          rawValue: val,
          isDynamic: false,
        });
      }
    } else {
      attrs.set(attrName.toLowerCase(), {
        name: attrName,
        rawValue: 'true',
        isDynamic: false,
      });
    }
  }

  return null;
}

function parseSourceElements(content: string): {
  tags: ParsedSourceTag[];
  limitations: string[];
} {
  const tags: ParsedSourceTag[] = [];
  const limitationsSet = new Set<string>();
  let customComponentsCount = 0;
  let spreadCount = 0;
  let conditionalCount = 0;

  let i = 0;
  while (i < content.length) {
    if (content[i] === '<' && content.startsWith('<!--', i)) {
      const endHtmlComment = content.indexOf('-->', i + 4);
      i = endHtmlComment === -1 ? content.length : endHtmlComment + 3;
      continue;
    }
    if (content[i] === '{' && content.startsWith('{/*', i)) {
      const endJsxComment = content.indexOf('*/}', i + 3);
      i = endJsxComment === -1 ? content.length : endJsxComment + 3;
      continue;
    }
    if (content[i] === '/' && content[i + 1] === '*') {
      const endComment = content.indexOf('*/', i + 2);
      i = endComment === -1 ? content.length : endComment + 2;
      continue;
    }

    if (content[i] === '<' && content[i + 1] !== '/' && content[i + 1] !== '>') {
      const parsed = parseOpeningTagAt(content, i);
      if (parsed) {
        if (parsed.failedReason) {
          limitationsSet.add(parsed.failedReason);
          i += 1;
          continue;
        }
        const tag = parsed.tag;
        tags.push(tag);
        if (tag.hasSpread) spreadCount += 1;
        if (tag.insideConditional) conditionalCount += 1;
        if (/^[A-Z]/.test(tag.tagName)) customComponentsCount += 1;
        // Advance right past `<tagName` rather than jumping over `openEndIndex`?
        // Wait: if an attribute contains nested JSX like `fallback={<img />}`, jumping past tagName would re-visit `{...}` cleanly;
        // inside attr values we only want to enter `{...}` if it contains `<`, so scan attr `{...}` for JSX children instead of re-parsing raw attrs as tags.
        for (const attr of tag.attrs.values()) {
          if (attr.isDynamic && attr.rawValue.includes('<')) {
            const nested = parseSourceElements(attr.rawValue.slice(1, -1));
            for (const nestedTag of nested.tags) {
              tags.push({
                ...nestedTag,
                startIndex:
                  tag.startIndex +
                  Math.max(0, tag.rawOpenTag.indexOf(attr.rawValue)) +
                  1 +
                  nestedTag.startIndex,
                openEndIndex:
                  tag.startIndex +
                  Math.max(0, tag.rawOpenTag.indexOf(attr.rawValue)) +
                  1 +
                  nestedTag.openEndIndex,
              });
            }
          }
        }
        i = tag.openEndIndex;
        continue;
      }
    }

    i += 1;
  }

  if (spreadCount > 0) {
    limitationsSet.add(
      `Detected ${spreadCount} element(s) using JSX prop spreading ({...props}); dynamically passed attributes cannot be resolved statically.`,
    );
  }
  if (customComponentsCount > 0) {
    limitationsSet.add(
      `Detected ${customComponentsCount} custom component tag(s) whose rendered DOM semantics depend on build/runtime expansion.`,
    );
  }
  if (conditionalCount > 0) {
    limitationsSet.add(
      `Detected ${conditionalCount} conditionally rendered element(s); runtime branch evaluation is required to confirm actual rendered state.`,
    );
  }

  return { tags, limitations: Array.from(limitationsSet) };
}

function findClosingTagEnd(
  content: string,
  tags: ParsedSourceTag[],
  openTag: ParsedSourceTag,
): { innerRaw: string; closeEndIndex: number } {
  if (openTag.selfClosing) {
    return { innerRaw: '', closeEndIndex: openTag.openEndIndex };
  }
  const sameTagLower = openTag.lowerTag;
  const openTokenRegex = new RegExp(`</?${openTag.tagName}(?=[\\s>/])`, 'gi');
  openTokenRegex.lastIndex = openTag.openEndIndex;
  const nestedOpenMap = new Map<number, ParsedSourceTag>();
  for (const t of tags) {
    if (t.lowerTag === sameTagLower && t.startIndex > openTag.openEndIndex) {
      nestedOpenMap.set(t.startIndex, t);
    }
  }

  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = openTokenRegex.exec(content)) !== null) {
    const token = match[0];
    if (token.startsWith('</')) {
      depth -= 1;
      if (depth === 0) {
        const gt = content.indexOf('>', match.index + token.length);
        const closeEnd = gt === -1 ? match.index + token.length : gt + 1;
        return {
          innerRaw: content.slice(openTag.openEndIndex, match.index),
          closeEndIndex: closeEnd,
        };
      }
    } else {
      const nestedTag = nestedOpenMap.get(match.index);
      if (nestedTag) {
        if (!nestedTag.selfClosing) {
          depth += 1;
        }
        openTokenRegex.lastIndex = Math.max(openTokenRegex.lastIndex, nestedTag.openEndIndex);
      }
    }
  }

  // Fallback bounded slice if closing tag missing
  return {
    innerRaw: content.slice(openTag.openEndIndex, Math.min(content.length, openTag.openEndIndex + 1200)),
    closeEndIndex: Math.min(content.length, openTag.openEndIndex + 1200),
  };
}

function getAttr(tag: ParsedSourceTag, ...names: string[]): ParsedAttribute | undefined {
  for (const name of names) {
    const found = tag.attrs.get(name.toLowerCase());
    if (found) return found;
  }
  return undefined;
}

function makeSelectorHint(tag: ParsedSourceTag, fallbackIndex: number): string {
  const idAttr = getAttr(tag, 'id');
  if (idAttr && !idAttr.isDynamic) {
    const idVal = stripQuotes(idAttr.rawValue).trim();
    if (idVal) return `#${idVal}`;
  }
  const classAttr = getAttr(tag, 'class', 'className');
  if (classAttr && !classAttr.isDynamic) {
    const firstClass = stripQuotes(classAttr.rawValue).trim().split(/\s+/)[0];
    if (firstClass) return `${tag.lowerTag}.${firstClass}`;
  }
  return `${tag.lowerTag}:nth-source(${fallbackIndex})`;
}

function hasAccessibleInnerContent(innerRaw: string): {
  hasTextOrExpr: boolean;
  hasDynamicExprOnly: boolean;
} {
  if (!innerRaw.trim()) return { hasTextOrExpr: false, hasDynamicExprOnly: false };
  if (/\bsr-only\b/.test(innerRaw)) return { hasTextOrExpr: true, hasDynamicExprOnly: false };

  // Check if an inner <img> provides non-empty alt or inner <svg> has aria-label/<title>
  const { tags: childTags } = parseSourceElements(innerRaw);
  for (const child of childTags) {
    if (child.lowerTag === 'img') {
      const alt = getAttr(child, 'alt');
      if (alt && (alt.isDynamic || stripQuotes(alt.rawValue).trim().length > 0)) {
        return { hasTextOrExpr: true, hasDynamicExprOnly: alt.isDynamic };
      }
    }
    if (child.lowerTag === 'svg') {
      if (getAttr(child, 'aria-label', 'aria-labelledby')) {
        return { hasTextOrExpr: true, hasDynamicExprOnly: false };
      }
    }
    if (child.lowerTag === 'title' && /<title[^>]*>[^<]+<\/title>/i.test(innerRaw)) {
      return { hasTextOrExpr: true, hasDynamicExprOnly: false };
    }
  }

  // Strip comments and tags safely via parsed ranges, then inspect remaining text/expressions
  const withoutComments = innerRaw
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, '');
  let plain = '';
  let cursor = 0;
  for (const child of childTags) {
    if (child.startIndex >= cursor && child.openEndIndex <= withoutComments.length) {
      plain += withoutComments.slice(cursor, child.startIndex);
      cursor = child.openEndIndex;
    }
  }
  plain += withoutComments.slice(cursor);
  plain = plain.replace(/<\/[A-Za-z][A-Za-z0-9._-]*\s*>/g, '').trim();

  if (!plain) return { hasTextOrExpr: false, hasDynamicExprOnly: false };
  const dynamicOnly = /^\{[^}]+\}$/.test(plain);
  return { hasTextOrExpr: true, hasDynamicExprOnly: dynamicOnly };
}

export function analyzeSingleSourceContent(params: {
  filePath: string;
  content: string;
  baseUrl?: string;
}): { issues: SourceAnalyzedIssue[]; elementsInspected: number; limitations: string[] } {
  const { filePath, content, baseUrl = 'source://repository' } = params;
  const issues: SourceAnalyzedIssue[] = [];
  const { tags, limitations: parseLimitations } = parseSourceElements(content);
  const limitations = [...parseLimitations];
  const elementsInspected = tags.length;

  const pushFinding = (spec: {
    ruleId: string;
    title: string;
    severity: ScannedIssue['severity'];
    category: ScannedIssue['category'];
    wcagCriterion: string;
    wcagLevel: 'A' | 'AA';
    selector: string;
    domSnippet: string;
    lineNumber: number;
    humanImpactSummary: string;
    affectedUserGroups: string[];
    potentialSourceFinding?: boolean;
  }) => {
    const priority = computeIssuePriority({
      ruleId: spec.ruleId,
      severity: spec.severity,
      nodeCount: 1,
      origin: 'deterministic_playwright',
    });
    const isPotential = Boolean(spec.potentialSourceFinding);
    issues.push({
      ruleId: spec.ruleId,
      title: spec.title,
      severity: spec.severity,
      priorityScore: priority.priorityScore,
      priorityRationale: priority.priorityRationale,
      blocksCriticalTask: priority.blocksCriticalTask,
      frequencyCount: 1,
      findingConfidence: isPotential ? 0.72 : 0.9,
      category: spec.category,
      wcagCriterion: spec.wcagCriterion,
      wcagLevel: spec.wcagLevel,
      origin: 'deterministic_playwright',
      selector: spec.selector,
      domSnippet: spec.domSnippet.slice(0, 400),
      pageUrl: baseUrl,
      filePath,
      lineNumber: spec.lineNumber,
      humanImpactSummary: spec.humanImpactSummary,
      affectedUserGroups: spec.affectedUserGroups,
      evidence: {
        detectionMode: 'deterministic_source_inspection',
        potentialSourceFinding: isPotential,
        requiresRenderedVerification: true,
        filePath,
        lineNumber: spec.lineNumber,
        failureSummary: `Detected in ${filePath}:${spec.lineNumber}${
          isPotential ? ' (potential static finding — rendered browser verification required)' : ''
        }`,
      },
    });
  };

  // Precompute <label> ranges and explicit `for`/`htmlFor` bindings
  const labelForValues = new Set<string>();
  const labelRanges: Array<{ start: number; end: number }> = [];
  for (const tag of tags) {
    if (tag.lowerTag === 'label') {
      const forAttr = getAttr(tag, 'for', 'htmlFor');
      if (forAttr && !forAttr.isDynamic) {
        const val = stripQuotes(forAttr.rawValue).trim();
        if (val) labelForValues.add(val);
      }
      const { closeEndIndex } = findClosingTagEnd(content, tags, tag);
      labelRanges.push({ start: tag.openEndIndex, end: closeEndIndex });
    }
  }

  let imgIdx = 0;
  let frameIdx = 0;
  let btnIdx = 0;
  let linkIdx = 0;
  let inputIdx = 0;
  let clickIdx = 0;
  const isHtmlDoc = filePath.endsWith('.html') || filePath.endsWith('.htm');

  for (const tag of tags) {
    const lineNumber = computeLineNumber(content, tag.startIndex);

    // 1. html-has-lang
    if (isHtmlDoc && tag.lowerTag === 'html') {
      const langAttr = getAttr(tag, 'lang', 'xml:lang');
      if (!langAttr || (!langAttr.isDynamic && !stripQuotes(langAttr.rawValue).trim())) {
        pushFinding({
          ruleId: 'html-has-lang',
          title: '<html> element must have a lang attribute',
          severity: 'serious',
          category: 'semantics',
          wcagCriterion: '3.1.1',
          wcagLevel: 'A',
          selector: 'html',
          domSnippet: tag.rawOpenTag,
          lineNumber,
          humanImpactSummary: 'Screen readers rely on the document lang attribute to select accurate pronunciation rules.',
          affectedUserGroups: ['Screen-reader users', 'Braille display users'],
          potentialSourceFinding: tag.insideConditional,
        });
      }
      continue;
    }

    // 2. image-alt
    if (tag.lowerTag === 'img') {
      imgIdx += 1;
      const ariaHidden = getAttr(tag, 'aria-hidden');
      const hiddenTrue = ariaHidden && !ariaHidden.isDynamic && stripQuotes(ariaHidden.rawValue) === 'true';
      if (
        getAttr(tag, 'alt', 'aria-label', 'aria-labelledby') ||
        hiddenTrue ||
        tag.hasSpread
      ) {
        continue;
      }
      pushFinding({
        ruleId: 'image-alt',
        title: 'Images must have alternate text (alt attribute)',
        severity: 'critical',
        category: 'media',
        wcagCriterion: '1.1.1',
        wcagLevel: 'A',
        selector: makeSelectorHint(tag, imgIdx),
        domSnippet: tag.rawOpenTag,
        lineNumber,
        humanImpactSummary: 'Images without alt text cannot be interpreted by blind or low-vision screen-reader users.',
        affectedUserGroups: ['Blind users', 'Low-vision users'],
        potentialSourceFinding: tag.insideConditional,
      });
      continue;
    }

    // 3. frame-title
    if (tag.lowerTag === 'iframe') {
      frameIdx += 1;
      if (getAttr(tag, 'title', 'aria-label', 'aria-labelledby') || tag.hasSpread) {
        continue;
      }
      pushFinding({
        ruleId: 'frame-title',
        title: 'Frames must have an accessible title attribute',
        severity: 'serious',
        category: 'structure',
        wcagCriterion: '4.1.2',
        wcagLevel: 'A',
        selector: makeSelectorHint(tag, frameIdx),
        domSnippet: tag.rawOpenTag,
        lineNumber,
        humanImpactSummary: 'Screen-reader users navigate embedded frames by their accessible title.',
        affectedUserGroups: ['Screen-reader users'],
        potentialSourceFinding: tag.insideConditional,
      });
      continue;
    }

    // 4. button-name
    if (tag.lowerTag === 'button') {
      btnIdx += 1;
      if (getAttr(tag, 'aria-label', 'aria-labelledby', 'title') || tag.hasSpread) {
        continue;
      }
      const { innerRaw, closeEndIndex } = findClosingTagEnd(content, tags, tag);
      const innerCheck = hasAccessibleInnerContent(innerRaw);
      if (innerCheck.hasTextOrExpr) {
        if (innerCheck.hasDynamicExprOnly) {
          limitations.push(
            `Button at ${filePath}:${lineNumber} uses a dynamic child expression; runtime verification required to confirm non-empty accessible name.`,
          );
        }
        continue;
      }
      pushFinding({
        ruleId: 'button-name',
        title: 'Buttons must have discernible text',
        severity: 'critical',
        category: 'aria',
        wcagCriterion: '4.1.2',
        wcagLevel: 'A',
        selector: makeSelectorHint(tag, btnIdx),
        domSnippet: content.slice(tag.startIndex, closeEndIndex),
        lineNumber,
        humanImpactSummary: 'Icon-only or empty buttons are announced simply as "button" without purpose to screen-reader users.',
        affectedUserGroups: ['Blind users', 'Speech-input users'],
        potentialSourceFinding: tag.insideConditional,
      });
      continue;
    }

    // 5. link-name
    if (tag.lowerTag === 'a') {
      linkIdx += 1;
      if (
        (!getAttr(tag, 'href') && !getAttr(tag, 'onClick')) ||
        getAttr(tag, 'aria-label', 'aria-labelledby', 'title') ||
        tag.hasSpread
      ) {
        continue;
      }
      const { innerRaw, closeEndIndex } = findClosingTagEnd(content, tags, tag);
      const innerCheck = hasAccessibleInnerContent(innerRaw);
      if (innerCheck.hasTextOrExpr) {
        continue;
      }
      pushFinding({
        ruleId: 'link-name',
        title: 'Links must have discernible text',
        severity: 'serious',
        category: 'semantics',
        wcagCriterion: '2.4.4',
        wcagLevel: 'A',
        selector: makeSelectorHint(tag, linkIdx),
        domSnippet: content.slice(tag.startIndex, closeEndIndex),
        lineNumber,
        humanImpactSummary: 'Links without visible text or aria-label leave screen-reader and speech-input users uncertain where the link leads.',
        affectedUserGroups: ['Blind users', 'Speech-input users', 'Keyboard-only users'],
        potentialSourceFinding: tag.insideConditional,
      });
      continue;
    }

    // 6. label (<input>, <select>, <textarea>)
    if (tag.lowerTag === 'input' || tag.lowerTag === 'select' || tag.lowerTag === 'textarea') {
      inputIdx += 1;
      const typeAttr = getAttr(tag, 'type');
      const inputType = typeAttr && !typeAttr.isDynamic ? stripQuotes(typeAttr.rawValue).toLowerCase() : '';
      if (tag.lowerTag === 'input' && /^(hidden|submit|button|reset)$/.test(inputType)) {
        continue;
      }
      if (getAttr(tag, 'aria-label', 'aria-labelledby', 'title') || tag.hasSpread) {
        continue;
      }
      const idAttr = getAttr(tag, 'id');
      const idVal = idAttr && !idAttr.isDynamic ? stripQuotes(idAttr.rawValue).trim() : '';
      const hasForLabel = idVal ? labelForValues.has(idVal) : false;
      const insideLabel = labelRanges.some(
        (range) => tag.startIndex >= range.start && tag.startIndex <= range.end,
      );

      if (!hasForLabel && !insideLabel) {
        const hasDynamicId = Boolean(idAttr?.isDynamic);
        pushFinding({
          ruleId: 'label',
          title: 'Form elements must have labels',
          severity: 'critical',
          category: 'forms',
          wcagCriterion: '4.1.2',
          wcagLevel: 'A',
          selector: makeSelectorHint(tag, inputIdx),
          domSnippet: tag.rawOpenTag,
          lineNumber,
          humanImpactSummary: 'Unlabelled form controls leave assistive-technology users unsure what data is expected.',
          affectedUserGroups: ['Screen-reader users', 'Cognitive/learning disability users'],
          potentialSourceFinding: tag.insideConditional || hasDynamicId,
        });
      }
      continue;
    }

    // 7. clickable-non-interactive-element (<div> / <span> with onClick lacking role/keyboard support)
    if ((tag.lowerTag === 'div' || tag.lowerTag === 'span') && getAttr(tag, 'onClick')) {
      clickIdx += 1;
      if (tag.hasSpread) continue;
      const roleAttr = getAttr(tag, 'role');
      const roleVal = roleAttr && !roleAttr.isDynamic ? stripQuotes(roleAttr.rawValue).trim().toLowerCase() : '';
      const hasInteractiveRole = Boolean(roleAttr && roleVal !== 'presentation' && roleVal !== 'none');
      const hasTabIndex = Boolean(getAttr(tag, 'tabIndex', 'tabindex'));
      const hasKeyHandler = Boolean(getAttr(tag, 'onKeyDown', 'onKeyUp', 'onKeyPress'));

      if (!hasInteractiveRole || !hasTabIndex || !hasKeyHandler) {
        pushFinding({
          ruleId: 'clickable-non-interactive-element',
          title: `Clickable <${tag.lowerTag}> must expose semantic role, keyboard focus, and key activation`,
          severity: 'serious',
          category: 'keyboard',
          wcagCriterion: '2.1.1',
          wcagLevel: 'A',
          selector: makeSelectorHint(tag, clickIdx),
          domSnippet: tag.rawOpenTag,
          lineNumber,
          humanImpactSummary: `A clickable <${tag.lowerTag}> without native <button> semantics or role/tabIndex/key handlers is unreachable for keyboard-only users.`,
          affectedUserGroups: ['Keyboard-only users', 'Switch-device users', 'Screen-reader users'],
          potentialSourceFinding: true,
        });
      }
    }
  }

  return { issues, elementsInspected, limitations: Array.from(new Set(limitations)) };
}

export async function analyzeRepositorySourceAccessibility(
  projectRoot: string,
  baseUrl?: string,
): Promise<SourceAnalysisSummary> {
  let filesDiscovered = 0;
  let filesScanned = 0;
  let filesSkippedCount = 0;
  let elementsInspected = 0;
  const filesSkipped: SkippedFileRecord[] = [];
  const scannedFiles: string[] = [];
  const issues: SourceAnalyzedIssue[] = [];
  const limitationsSet = new Set<string>();

  const recordSkip = (relPath: string, reason: string) => {
    filesSkippedCount += 1;
    if (filesSkipped.length < 40) {
      filesSkipped.push({ path: relPath, reason });
    }
  };

  async function walk(dir: string): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(projectRoot, fullPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) {
          recordSkip(`${relPath}/`, `Excluded directory (${entry.name})`);
          continue;
        }
        await walk(fullPath);
        continue;
      }

      filesDiscovered += 1;
      const ext = path.extname(entry.name).toLowerCase();

      if (!ANALYZABLE_SOURCE_EXT.has(ext)) {
        const reason = ASSET_OR_SKIPPED_EXT.has(ext)
          ? `Non-HTML/JSX asset (${ext})`
          : `Non-UI module/config file (${ext || 'no extension'})`;
        recordSkip(relPath, reason);
        continue;
      }

      const stat = await fs.stat(fullPath);
      if (stat.size > 1_048_576) {
        recordSkip(relPath, 'File exceeds 1 MB static analysis limit');
        continue;
      }

      const text = await fs.readFile(fullPath, 'utf8');
      filesScanned += 1;
      scannedFiles.push(relPath);

      const res = analyzeSingleSourceContent({
        filePath: relPath,
        content: text,
        baseUrl: baseUrl ?? `repo://${relPath}`,
      });
      elementsInspected += res.elementsInspected;
      for (const l of res.limitations) limitationsSet.add(l);
      issues.push(...res.issues);
    }
  }

  await walk(projectRoot);

  return {
    issues,
    filesDiscovered,
    filesScanned,
    filesSkippedCount,
    filesSkipped,
    scannedFiles,
    rulesExecuted: [...SOURCE_WCAG_RULES_EXECUTED],
    elementsInspected,
    limitations: Array.from(limitationsSet).slice(0, 12),
  };
}

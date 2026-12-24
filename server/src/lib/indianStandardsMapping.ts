export interface IndianStandardsMapping {
  wcagCriterion: string;
  gigw3Clause: string;
  gigw3Section: string;
  is17802Clause: string;
  is17802Standard: string;
  mappingBasis: string;
  isExactClauseVerified: boolean;
  verificationStatusLabel: string;
}

const CRITERION_MAP: Record<
  string,
  { gigw3Clause: string; gigw3Section: string; is17802Clause: string; title: string }
> = {
  '1.1.1': {
    gigw3Clause: 'GIGW 3.0 §5.1 (Text Alternatives)',
    gigw3Section: 'Accessibility — Non-text Content',
    is17802Clause: 'IS 17802-1 §9.1.1.1 (Non-text content)',
    title: 'Provide equivalent text alternatives for images, icons, and non-text controls.',
  },
  '1.3.1': {
    gigw3Clause: 'GIGW 3.0 §5.3 (Adaptable Structure)',
    gigw3Section: 'Accessibility — Info & Relationships',
    is17802Clause: 'IS 17802-1 §9.1.3.1 (Info and relationships)',
    title: 'Programmatically convey headings, landmarks, lists, labels, and tables.',
  },
  '1.4.3': {
    gigw3Clause: 'GIGW 3.0 §5.4 (Distinguishable Contrast)',
    gigw3Section: 'Accessibility — Contrast (Minimum 4.5:1)',
    is17802Clause: 'IS 17802-1 §9.1.4.3 (Contrast minimum)',
    title: 'Ensure sufficient foreground-to-background luminance contrast.',
  },
  '1.4.4': {
    gigw3Clause: 'GIGW 3.0 §5.4 (Text Resize 200%)',
    gigw3Section: 'Accessibility — Resize Text',
    is17802Clause: 'IS 17802-1 §9.1.4.4 (Resize text)',
    title: 'Allow text scaling up to 200% without loss of content or functionality.',
  },
  '1.4.10': {
    gigw3Clause: 'GIGW 3.0 §5.4 (Responsive Reflow)',
    gigw3Section: 'Accessibility — Reflow at 320px CSS',
    is17802Clause: 'IS 17802-1 §9.1.4.10 (Reflow)',
    title: 'Reflow content cleanly without two-dimensional scrolling at 320 CSS px width.',
  },
  '2.1.1': {
    gigw3Clause: 'GIGW 3.0 §5.5 (Keyboard Accessibility)',
    gigw3Section: 'Accessibility — Keyboard Operability',
    is17802Clause: 'IS 17802-1 §9.2.1.1 (Keyboard)',
    title: 'Ensure all interactive controls are operable via keyboard alone.',
  },
  '2.1.2': {
    gigw3Clause: 'GIGW 3.0 §5.5 (No Keyboard Trap)',
    gigw3Section: 'Accessibility — No Keyboard Trap',
    is17802Clause: 'IS 17802-1 §9.2.1.2 (No keyboard trap)',
    title: 'Ensure keyboard focus can always move away from interactive widgets.',
  },
  '2.4.1': {
    gigw3Clause: 'GIGW 3.0 §5.8 (Bypass Blocks)',
    gigw3Section: 'Accessibility — Skip Links & Landmarks',
    is17802Clause: 'IS 17802-1 §9.2.4.1 (Bypass blocks)',
    title: 'Provide skip mechanisms and landmarks to bypass repeated navigation.',
  },
  '2.4.4': {
    gigw3Clause: 'GIGW 3.0 §5.8 (Link Purpose)',
    gigw3Section: 'Accessibility — Link Purpose (In Context)',
    is17802Clause: 'IS 17802-1 §9.2.4.4 (Link purpose)',
    title: 'Ensure link text clearly communicates destination or action.',
  },
  '2.4.7': {
    gigw3Clause: 'GIGW 3.0 §5.8 (Focus Visible)',
    gigw3Section: 'Accessibility — Visible Keyboard Focus',
    is17802Clause: 'IS 17802-1 §9.2.4.7 (Focus visible)',
    title: 'Provide a clearly visible keyboard focus indicator on every active control.',
  },
  '3.1.1': {
    gigw3Clause: 'GIGW 3.0 §5.10 (Language of Page)',
    gigw3Section: 'Accessibility — Readable Language Attribute',
    is17802Clause: 'IS 17802-1 §9.3.1.1 (Language of page)',
    title: 'Declare programmatic default human language on the root html element.',
  },
  '3.3.1': {
    gigw3Clause: 'GIGW 3.0 §5.12 (Error Identification)',
    gigw3Section: 'Accessibility — Form Input Assistance',
    is17802Clause: 'IS 17802-1 §9.3.3.1 (Error identification)',
    title: 'Identify input validation errors programmatically in text.',
  },
  '4.1.2': {
    gigw3Clause: 'GIGW 3.0 §5.13 (Name, Role, Value)',
    gigw3Section: 'Accessibility — Compatible ARIA & Semantics',
    is17802Clause: 'IS 17802-1 §9.4.1.2 (Name, role, value)',
    title: 'Expose programmatic accessible names, roles, states, and values.',
  },
};

export function mapWcagToIndianStandards(wcagCriterion: string): IndianStandardsMapping {
  const clean = wcagCriterion.trim();
  const hit = CRITERION_MAP[clean];

  if (hit) {
    return {
      wcagCriterion: clean,
      gigw3Clause: hit.gigw3Clause,
      gigw3Section: `${hit.gigw3Section}: ${hit.title}`,
      is17802Clause: hit.is17802Clause,
      is17802Standard: 'IS 17802 (Part 1: 2021 / Part 2: 2022, BIS adoption of EN 301 549 v3.2.1)',
      mappingBasis:
        'Cross-walk reference based on official WCAG 2.1 AA alignment in GIGW 3.0 and IS 17802; manual expert review is required and AccessAble does not claim BIS, STQC, or government certification.',
      isExactClauseVerified: true,
      verificationStatusLabel: 'Curated WCAG-to-GIGW/IS 17802 cross-walk (requires manual audit sign-off)',
    };
  }

  const principlePrefix = clean.split('.')[0];
  const principleNames: Record<string, { gigw: string; enClause: string }> = {
    '1': { gigw: 'GIGW 3.0 §5.1–5.4 (Perceivable)', enClause: 'IS 17802-1 §9.1 (Perceivable)' },
    '2': { gigw: 'GIGW 3.0 §5.5–5.9 (Operable)', enClause: 'IS 17802-1 §9.2 (Operable)' },
    '3': { gigw: 'GIGW 3.0 §5.10–5.12 (Understandable)', enClause: 'IS 17802-1 §9.3 (Understandable)' },
    '4': { gigw: 'GIGW 3.0 §5.13 (Robust)', enClause: 'IS 17802-1 §9.4 (Robust)' },
  };
  const fallback = principleNames[principlePrefix] ?? {
    gigw: 'GIGW 3.0 §5 (Accessibility)',
    enClause: 'IS 17802-1 §9 (Web Content)',
  };

  return {
    wcagCriterion: clean,
    gigw3Clause: `${fallback.gigw} — General Reference`,
    gigw3Section: `Unverified mapping for WCAG ${clean}: consult official GIGW 3.0 guidelines manually to determine the exact clause.`,
    is17802Clause: `${fallback.enClause} — General Principle Reference (exact sub-clause requires manual confirmation)`,
    is17802Standard: 'IS 17802 (Part 1: 2021 / Part 2: 2022, BIS adoption of EN 301 549 v3.2.1)',
    mappingBasis:
      'General principle reference only — no direct automated clause mapping exists for this criterion. Manual audit required; AccessAble does not claim BIS, STQC, or government certification.',
    isExactClauseVerified: false,
    verificationStatusLabel: 'General reference only (exact clause unverified)',
  };
}

function linearizeChannel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgb: [number, number, number]): number {
  return (
    0.2126 * linearizeChannel(rgb[0]) +
    0.7152 * linearizeChannel(rgb[1]) +
    0.0722 * linearizeChannel(rgb[2])
  );
}

export function parseColorToRgb(raw: string): [number, number, number] | null {
  const trimmed = raw.trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex
        .split('')
        .map((c) => `${c}${c}`)
        .join('');
    }
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }
  const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(trimmed);
  if (rgbMatch) {
    return [
      Math.min(255, Number(rgbMatch[1])),
      Math.min(255, Number(rgbMatch[2])),
      Math.min(255, Number(rgbMatch[3])),
    ];
  }
  return null;
}

export function rgbToHex([r, g, b]: [number, number, number]): string {
  return (
    '#' +
    [r, g, b]
      .map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function computeContrastRatio(
  fg: [number, number, number],
  bg: [number, number, number],
): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export interface ContrastCorrectionSuggestion {
  currentForegroundHex: string;
  currentBackgroundHex: string;
  currentRatio: number;
  suggestedForegroundHex: string;
  suggestedBackgroundHex: string;
  suggestedRatio: number;
  targetStandard: string;
  cssSnippet: string;
  caveats: string[];
}

export function suggestAccessibleContrastFix(params: {
  foregroundColor?: string;
  backgroundColor?: string;
  minRatio?: number;
}): ContrastCorrectionSuggestion {
  const minRatio = params.minRatio ?? 4.5;
  const fgRgb = (params.foregroundColor ? parseColorToRgb(params.foregroundColor) : null) ?? [148, 163, 184];
  const bgRgb = (params.backgroundColor ? parseColorToRgb(params.backgroundColor) : null) ?? [255, 255, 255];

  const currentRatio = computeContrastRatio(fgRgb, bgRgb);
  const bgLum = relativeLuminance(bgRgb);
  const darkenFg = bgLum > 0.35;

  let candidateFg: [number, number, number] = [...fgRgb];
  let bestRatio = currentRatio;

  for (let step = 1; step <= 40; step += 1) {
    const t = step / 40;
    const next: [number, number, number] = darkenFg
      ? [
          Math.round(fgRgb[0] * (1 - t)),
          Math.round(fgRgb[1] * (1 - t)),
          Math.round(fgRgb[2] * (1 - t)),
        ]
      : [
          Math.round(fgRgb[0] + (255 - fgRgb[0]) * t),
          Math.round(fgRgb[1] + (255 - fgRgb[1]) * t),
          Math.round(fgRgb[2] + (255 - fgRgb[2]) * t),
        ];
    const ratio = computeContrastRatio(next, bgRgb);
    if (ratio >= minRatio) {
      candidateFg = next;
      bestRatio = ratio;
      break;
    }
    candidateFg = next;
    bestRatio = ratio;
  }

  const fgHex = rgbToHex(fgRgb);
  const bgHex = rgbToHex(bgRgb);
  const suggestedFgHex = rgbToHex(candidateFg);

  return {
    currentForegroundHex: fgHex,
    currentBackgroundHex: bgHex,
    currentRatio,
    suggestedForegroundHex: suggestedFgHex,
    suggestedBackgroundHex: bgHex,
    suggestedRatio: bestRatio,
    targetStandard: `WCAG ${minRatio}:1 (AA Normal Text) / GIGW 3.0 §5.4 / IS 17802-1 §9.1.4.3`,
    cssSnippet: `color: ${suggestedFgHex}; /* contrast ${bestRatio}:1 against ${bgHex} */\nbackground-color: ${bgHex};`,
    caveats: [
      'Deterministic relative-luminance calculation; verify visually against gradients, images, or hover/disabled states.',
      'Requires explicit human designer/developer approval before applying to production stylesheets.',
    ],
  };
}

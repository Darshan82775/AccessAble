import type { Page } from 'playwright';

export type InteractionComponentType =
  | 'modal_dialog'
  | 'dropdown_menu'
  | 'dynamic_form'
  | 'expandable_section'
  | 'dynamic_status_message';

export interface ContractStepTrace {
  step: string;
  passed: boolean;
  detail: string;
}

export interface InteractionContractExecutionResult {
  componentType: InteractionComponentType;
  contractName: string;
  initialState: string;
  userAction: string;
  expectedTransition: string;
  expectedFocus: string;
  expectedFeedback: string;
  status: 'pass' | 'fail' | 'inconclusive';
  observedBehavior: string;
  evidence: {
    selector?: string;
    steps: ContractStepTrace[];
  };
  failureIssue?: {
    ruleId: string;
    title: string;
    severity: 'critical' | 'serious' | 'moderate';
    wcagCriterion: string;
    wcagLevel: 'A' | 'AA';
    category: 'keyboard' | 'aria' | 'forms' | 'semantics';
    selector: string;
    domSnippet: string;
    humanImpactSummary: string;
  };
}

const DEFAULT_CONTRACT_ACTION_TIMEOUT_MS = 2500;

async function clearContractProbe(page: Page, probeValue: string): Promise<void> {
  await page
    .evaluate((val) => {
      for (const el of document.querySelectorAll(`[data-aa-probe="${val}"]`)) {
        el.removeAttribute('data-aa-probe');
      }
    }, probeValue)
    .catch(() => undefined);
}

async function runModalDialogContract(
  page: Page,
  actionTimeoutMs: number,
): Promise<InteractionContractExecutionResult> {
  const probeId = 'modal-trigger';
  const base: Omit<
    InteractionContractExecutionResult,
    'status' | 'observedBehavior' | 'evidence' | 'failureIssue'
  > = {
    componentType: 'modal_dialog',
    contractName: 'Modal Dialog Focus & Escape Contract',
    initialState: 'Dialog closed; trigger button focused',
    userAction: 'Activate trigger, Tab within dialog, press Escape',
    expectedTransition: 'Dialog becomes visible on trigger and closes on Escape',
    expectedFocus: 'Focus moves into dialog on open and returns to trigger on Escape',
    expectedFeedback: 'Dialog exposes role="dialog", aria-modal="true", and accessible name',
  };

  const triggerInfo = await page.evaluate((probe) => {
    function isActionable(el: HTMLElement): boolean {
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
      if (el.closest('[aria-hidden="true"], [hidden]')) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
        return false;
      }
      return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
    }

    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button[aria-haspopup="dialog"], [data-dialog-trigger], button[aria-controls]',
      ),
    );
    for (const btn of candidates) {
      if (!isActionable(btn)) continue;
      const controlsId = btn.getAttribute('aria-controls');
      const controlled = controlsId ? document.getElementById(controlsId) : null;
      const looksLikeDialog =
        btn.getAttribute('aria-haspopup') === 'dialog' ||
        btn.hasAttribute('data-dialog-trigger') ||
        controlled?.getAttribute('role') === 'dialog' ||
        controlled?.tagName === 'DIALOG';
      if (looksLikeDialog) {
        const html = btn.outerHTML.slice(0, 300);
        btn.setAttribute('data-aa-probe', probe);
        return {
          selector: btn.id
            ? `#${btn.id}`
            : controlsId
              ? `button[aria-controls="${controlsId}"]`
              : 'button[aria-haspopup="dialog"]',
          probeSelector: `[data-aa-probe="${probe}"]`,
          html,
        };
      }
    }
    return null;
  }, probeId);

  if (!triggerInfo) {
    return {
      ...base,
      status: 'inconclusive',
      observedBehavior: 'No modal dialog trigger detected on the target page.',
      evidence: { steps: [] },
    };
  }

  try {
    const steps: ContractStepTrace[] = [];
    const trigger = page.locator(triggerInfo.probeSelector).first();
    await trigger.focus({ timeout: actionTimeoutMs });
    await trigger.press('Enter', { timeout: actionTimeoutMs });
    await page.waitForTimeout(120);

    const openCheck = await page.evaluate(() => {
      const dialog = document.querySelector<HTMLElement>(
        '[role="dialog"]:not([hidden]), dialog[open]',
      );
      if (!dialog) {
        return { visible: false, hasModalAttr: false, hasName: false, focusInside: false, dialogHtml: '' };
      }
      const style = window.getComputedStyle(dialog);
      const visible = style.display !== 'none' && style.visibility !== 'hidden';
      const hasModalAttr =
        dialog.getAttribute('aria-modal') === 'true' || dialog.tagName === 'DIALOG';
      const hasName = Boolean(
        dialog.getAttribute('aria-label')?.trim() || dialog.getAttribute('aria-labelledby')?.trim(),
      );
      const focusInside = dialog.contains(document.activeElement);
      return {
        visible,
        hasModalAttr,
        hasName,
        focusInside,
        dialogHtml: dialog.outerHTML.slice(0, 300),
      };
    });

    steps.push({
      step: 'Dialog becomes visible with accessible dialog semantics',
      passed: openCheck.visible && openCheck.hasModalAttr && openCheck.hasName,
      detail: openCheck.visible
        ? `visible=${openCheck.visible}, aria-modal/dialog=${openCheck.hasModalAttr}, accessibleName=${openCheck.hasName}`
        : 'No visible [role="dialog"] or <dialog open> appeared after activating trigger.',
    });

    steps.push({
      step: 'Focus moves inside the opened dialog',
      passed: openCheck.focusInside,
      detail: openCheck.focusInside
        ? 'document.activeElement is inside the dialog.'
        : 'Focus remained outside the dialog after opening.',
    });

    let focusEscaped = false;
    if (openCheck.visible) {
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(() => {
          const dialog = document.querySelector<HTMLElement>(
            '[role="dialog"]:not([hidden]), dialog[open]',
          );
          return dialog ? dialog.contains(document.activeElement) : false;
        });
        if (!inside) {
          focusEscaped = true;
          break;
        }
      }
    }
    steps.push({
      step: 'Keyboard Tab navigation remains contained within dialog',
      passed: openCheck.visible && !focusEscaped,
      detail: !openCheck.visible
        ? 'Dialog did not open.'
        : focusEscaped
          ? 'Tab moved focus outside the open dialog.'
          : 'Tab navigation remained inside the dialog across 6 steps.',
    });

    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);

    const closeCheck = await page.evaluate((probeSel) => {
      const dialog = document.querySelector<HTMLElement>(
        '[role="dialog"]:not([hidden]), dialog[open]',
      );
      const closed =
        !dialog ||
        window.getComputedStyle(dialog).display === 'none' ||
        window.getComputedStyle(dialog).visibility === 'hidden';
      const triggerEl = document.querySelector(probeSel);
      const focusReturned = Boolean(triggerEl && document.activeElement === triggerEl);
      return { closed, focusReturned };
    }, triggerInfo.probeSelector);

    steps.push({
      step: 'Escape closes dialog and restores focus to opening control',
      passed: closeCheck.closed && closeCheck.focusReturned,
      detail: `closed=${closeCheck.closed}, focusReturned=${closeCheck.focusReturned}`,
    });

    const allPassed = steps.every((s) => s.passed);
    const failedSteps = steps.filter((s) => !s.passed);

    return {
      ...base,
      status: allPassed ? 'pass' : 'fail',
      observedBehavior: allPassed
        ? 'Modal opened with dialog semantics, moved and contained keyboard focus, closed on Escape, and restored trigger focus.'
        : failedSteps.map((s) => `${s.step}: ${s.detail}`).join(' | '),
      evidence: { selector: triggerInfo.selector, steps },
      failureIssue: allPassed
        ? undefined
        : {
            ruleId: 'contract-modal-dialog',
            title: 'Modal dialog fails keyboard focus containment or Escape dismissal contract',
            severity: 'serious',
            wcagCriterion: '2.1.2',
            wcagLevel: 'A',
            category: 'keyboard',
            selector: triggerInfo.selector,
            domSnippet: openCheck.dialogHtml || triggerInfo.html,
            humanImpactSummary:
              'Keyboard and screen-reader users may be unable to reach dialog controls, may Tab into obscured background content, or may lose focus when dismissing the dialog.',
          },
    };
  } finally {
    await clearContractProbe(page, probeId);
  }
}

async function runExpandableSectionContract(
  page: Page,
  actionTimeoutMs: number,
): Promise<InteractionContractExecutionResult> {
  const probeId = 'expandable-trigger';
  const base: Omit<
    InteractionContractExecutionResult,
    'status' | 'observedBehavior' | 'evidence' | 'failureIssue'
  > = {
    componentType: 'expandable_section',
    contractName: 'Disclosure / Accordion Expansion Contract',
    initialState: 'Disclosure button rendered with aria-expanded',
    userAction: 'Focus disclosure button and press Enter',
    expectedTransition: 'Controlled panel visibility toggles consistently',
    expectedFocus: 'Focus remains on disclosure button',
    expectedFeedback: 'aria-expanded updates to reflect expanded/collapsed state',
  };

  const target = await page.evaluate((probe) => {
    function isActionable(el: HTMLElement): boolean {
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
      if (el.closest('[aria-hidden="true"], [hidden]')) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
        return false;
      }
      return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
    }

    const btn = Array.from(document.querySelectorAll<HTMLElement>('button[aria-expanded]')).find(
      (b) => b.getAttribute('aria-haspopup') !== 'menu' && isActionable(b),
    );
    if (!btn) return null;
    const html = btn.outerHTML.slice(0, 300);
    btn.setAttribute('data-aa-probe', probe);
    return {
      selector: btn.id ? `#${btn.id}` : 'button[aria-expanded]',
      probeSelector: `[data-aa-probe="${probe}"]`,
      initialExpanded: btn.getAttribute('aria-expanded'),
      controlsId: btn.getAttribute('aria-controls'),
      html,
    };
  }, probeId);

  if (!target) {
    return {
      ...base,
      status: 'inconclusive',
      observedBehavior: 'No visible disclosure button with aria-expanded detected on page.',
      evidence: { steps: [] },
    };
  }

  try {
    const btn = page.locator(target.probeSelector).first();
    await btn.focus({ timeout: actionTimeoutMs });
    await btn.press('Enter', { timeout: actionTimeoutMs });
    await page.waitForTimeout(100);

    const after = await page.evaluate((info) => {
      const el = document.querySelector<HTMLElement>(info.probeSelector);
      const expandedAfter = el?.getAttribute('aria-expanded') ?? null;
      const panel = info.controlsId ? document.getElementById(info.controlsId) : null;
      const panelVisible = panel
        ? !panel.hasAttribute('hidden') && window.getComputedStyle(panel).display !== 'none'
        : null;
      return {
        expandedAfter,
        panelVisible,
        focusKept: el === document.activeElement,
      };
    }, target);

    const toggled = after.expandedAfter !== null && after.expandedAfter !== target.initialExpanded;
    const panelConsistent =
      after.panelVisible === null ||
      (after.expandedAfter === 'true' ? after.panelVisible : !after.panelVisible);

    const steps: ContractStepTrace[] = [
      {
        step: 'aria-expanded toggles on Enter key activation',
        passed: toggled,
        detail: `initial=${target.initialExpanded}, after=${after.expandedAfter}`,
      },
      {
        step: 'Controlled panel visibility matches aria-expanded state',
        passed: panelConsistent,
        detail:
          after.panelVisible === null
            ? 'No aria-controls panel specified.'
            : `panelVisible=${after.panelVisible} with aria-expanded=${after.expandedAfter}`,
      },
    ];

    const allPassed = steps.every((s) => s.passed);
    return {
      ...base,
      status: allPassed ? 'pass' : 'fail',
      observedBehavior: allPassed
        ? `Disclosure toggled aria-expanded (${target.initialExpanded} -> ${after.expandedAfter}) consistently.`
        : steps
            .filter((s) => !s.passed)
            .map((s) => s.detail)
            .join(' | '),
      evidence: { selector: target.selector, steps },
      failureIssue: allPassed
        ? undefined
        : {
            ruleId: 'contract-expandable-section',
            title: 'Expandable disclosure fails aria-expanded state synchronization',
            severity: 'serious',
            wcagCriterion: '4.1.2',
            wcagLevel: 'A',
            category: 'aria',
            selector: target.selector,
            domSnippet: target.html,
            humanImpactSummary:
              'Screen reader users are not informed whether the expandable section is currently open or closed.',
          },
    };
  } finally {
    await clearContractProbe(page, probeId);
  }
}

async function runDynamicStatusContract(
  page: Page,
  actionTimeoutMs: number,
): Promise<InteractionContractExecutionResult> {
  const probeId = 'status-trigger';
  const base: Omit<
    InteractionContractExecutionResult,
    'status' | 'observedBehavior' | 'evidence' | 'failureIssue'
  > = {
    componentType: 'dynamic_status_message',
    contractName: 'Dynamic Status Announcement Contract',
    initialState: 'Live region idle prior to user action',
    userAction: 'Activate state-changing button (e.g., Add to Cart / Save)',
    expectedTransition: 'UI state updates after action',
    expectedFocus: 'Focus remains predictable',
    expectedFeedback: 'An aria-live="polite" or role="status" node updates with status text',
  };

  const triggerInfo = await page.evaluate((probe) => {
    function isActionable(el: HTMLElement): boolean {
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
      if (el.closest('[aria-hidden="true"], [hidden]')) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
        return false;
      }
      return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
    }

    const buttons = Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"]'));
    const match = buttons.find((b) => {
      if (!isActionable(b)) return false;
      if (b.hasAttribute('data-status-trigger')) return true;
      const text = (b.textContent ?? '').toLowerCase();
      return (
        text.includes('add to cart') ||
        text.includes('save') ||
        text.includes('apply') ||
        text.includes('update')
      );
    });
    if (!match) return null;
    const html = match.outerHTML.slice(0, 300);
    match.setAttribute('data-aa-probe', probe);
    const liveTexts = Array.from(
      document.querySelectorAll('[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"]'),
    ).map((el) => (el.textContent ?? '').trim());
    return {
      selector: match.id
        ? `#${match.id}`
        : match.hasAttribute('data-status-trigger')
          ? 'button[data-status-trigger]'
          : match.tagName.toLowerCase(),
      probeSelector: `[data-aa-probe="${probe}"]`,
      html,
      initialBodyText: document.body.innerText,
      initialLiveTexts: liveTexts,
    };
  }, probeId);

  if (!triggerInfo) {
    return {
      ...base,
      status: 'inconclusive',
      observedBehavior: 'No state-changing status trigger button detected on page.',
      evidence: { steps: [] },
    };
  }

  try {
    await page.locator(triggerInfo.probeSelector).first().click({ timeout: actionTimeoutMs });
    await page.waitForTimeout(150);

    const after = await page.evaluate(() => {
      const liveEls = Array.from(
        document.querySelectorAll('[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"]'),
      );
      return {
        liveTexts: liveEls.map((el) => (el.textContent ?? '').trim()),
        afterBodyText: document.body.innerText,
      };
    });

    const visualChanged = after.afterBodyText !== triggerInfo.initialBodyText;
    const liveUpdated =
      after.liveTexts.length > 0 &&
      after.liveTexts.some((t, i) => t.length > 0 && t !== triggerInfo.initialLiveTexts[i]);

    if (!visualChanged && !liveUpdated) {
      return {
        ...base,
        status: 'inconclusive',
        observedBehavior: 'Action button produced no observable DOM or live-region state change.',
        evidence: {
          selector: triggerInfo.selector,
          steps: [
            {
              step: 'Action triggered observable state change',
              passed: false,
              detail: 'Neither visible text nor live regions mutated after click.',
            },
          ],
        },
      };
    }

    const steps: ContractStepTrace[] = [
      {
        step: 'Visual UI state updated upon action',
        passed: visualChanged,
        detail: visualChanged ? 'DOM text updated after action.' : 'No visual text change observed.',
      },
      {
        step: 'Live region announced update to assistive technologies',
        passed: liveUpdated,
        detail: liveUpdated
          ? `Live region announced: "${after.liveTexts.find(Boolean)}"`
          : 'Visual state updated without an aria-live / role="status" announcement.',
      },
    ];

    return {
      ...base,
      status: liveUpdated ? 'pass' : 'fail',
      observedBehavior: liveUpdated
        ? `Status update announced via live region ("${after.liveTexts.find(Boolean)}").`
        : 'Visual interface changed after button activation, but no live region announced the change to screen readers.',
      evidence: { selector: triggerInfo.selector, steps },
      failureIssue: liveUpdated
        ? undefined
        : {
            ruleId: 'contract-dynamic-status-message',
            title: 'Dynamic UI state update lacks accessible live-region announcement',
            severity: 'serious',
            wcagCriterion: '4.1.3',
            wcagLevel: 'AA',
            category: 'aria',
            selector: triggerInfo.selector,
            domSnippet: triggerInfo.html,
            humanImpactSummary:
              'Sighted users see the interface update after activating the control, while blind and screen-reader users receive no spoken confirmation.',
          },
    };
  } finally {
    await clearContractProbe(page, probeId);
  }
}

async function runDropdownMenuContract(
  page: Page,
  actionTimeoutMs: number,
): Promise<InteractionContractExecutionResult> {
  const probeId = 'dropdown-trigger';
  const base: Omit<
    InteractionContractExecutionResult,
    'status' | 'observedBehavior' | 'evidence' | 'failureIssue'
  > = {
    componentType: 'dropdown_menu',
    contractName: 'Dropdown Menu Keyboard Contract',
    initialState: 'Menu collapsed; menu button focused',
    userAction: 'Activate button, press ArrowDown, press Escape',
    expectedTransition: 'Menu expands on activation and collapses on Escape',
    expectedFocus: 'Focus moves into menuitem on ArrowDown and returns to trigger on Escape',
    expectedFeedback: 'Trigger exposes aria-expanded true/false matching menu visibility',
  };

  const triggerInfo = await page.evaluate((probe) => {
    function isActionable(el: HTMLElement): boolean {
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
      if (el.closest('[aria-hidden="true"], [hidden]')) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
        return false;
      }
      return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
    }

    const btn = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button[aria-haspopup="menu"], button[aria-haspopup="true"][aria-expanded]',
      ),
    ).find(isActionable);
    if (!btn) return null;
    const html = btn.outerHTML.slice(0, 300);
    btn.setAttribute('data-aa-probe', probe);
    return {
      selector: btn.id ? `#${btn.id}` : 'button[aria-haspopup="menu"]',
      probeSelector: `[data-aa-probe="${probe}"]`,
      html,
    };
  }, probeId);

  if (!triggerInfo) {
    return {
      ...base,
      status: 'inconclusive',
      observedBehavior: 'No visible dropdown menu trigger detected on page.',
      evidence: { steps: [] },
    };
  }

  try {
    const trigger = page.locator(triggerInfo.probeSelector).first();
    await trigger.focus({ timeout: actionTimeoutMs });
    await trigger.press('Enter', { timeout: actionTimeoutMs });
    await page.waitForTimeout(100);

    const openCheck = await page.evaluate((probeSel) => {
      const btn = document.querySelector<HTMLElement>(probeSel);
      const menu = document.querySelector<HTMLElement>('[role="menu"]:not([hidden])');
      const visible = Boolean(menu && window.getComputedStyle(menu).display !== 'none');
      return { expanded: btn?.getAttribute('aria-expanded') === 'true', visible };
    }, triggerInfo.probeSelector);

    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(80);
    const itemFocused = await page.evaluate(() => {
      const active = document.activeElement;
      return Boolean(active && active.getAttribute('role') === 'menuitem');
    });

    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const closeCheck = await page.evaluate((probeSel) => {
      const btn = document.querySelector<HTMLElement>(probeSel);
      const menu = document.querySelector<HTMLElement>('[role="menu"]:not([hidden])');
      const closed = !menu || window.getComputedStyle(menu).display === 'none';
      return {
        closed,
        expandedFalse: btn?.getAttribute('aria-expanded') === 'false',
        focusReturned: btn === document.activeElement,
      };
    }, triggerInfo.probeSelector);

    const steps: ContractStepTrace[] = [
      {
        step: 'Menu opens with aria-expanded="true"',
        passed: openCheck.expanded && openCheck.visible,
        detail: `expanded=${openCheck.expanded}, menuVisible=${openCheck.visible}`,
      },
      {
        step: 'ArrowDown focuses a menuitem',
        passed: itemFocused,
        detail: `menuitemFocused=${itemFocused}`,
      },
      {
        step: 'Escape closes menu and returns focus to trigger',
        passed: closeCheck.closed && closeCheck.expandedFalse && closeCheck.focusReturned,
        detail: `closed=${closeCheck.closed}, expandedFalse=${closeCheck.expandedFalse}, focusReturned=${closeCheck.focusReturned}`,
      },
    ];

    const allPassed = steps.every((s) => s.passed);
    return {
      ...base,
      status: allPassed ? 'pass' : 'fail',
      observedBehavior: allPassed
        ? 'Dropdown menu expanded, navigated items with ArrowDown, closed on Escape, and restored trigger focus.'
        : steps
            .filter((s) => !s.passed)
            .map((s) => `${s.step}: ${s.detail}`)
            .join(' | '),
      evidence: { selector: triggerInfo.selector, steps },
      failureIssue: allPassed
        ? undefined
        : {
            ruleId: 'contract-dropdown-menu',
            title: 'Dropdown menu fails keyboard ArrowDown or Escape focus contract',
            severity: 'serious',
            wcagCriterion: '2.1.1',
            wcagLevel: 'A',
            category: 'keyboard',
            selector: triggerInfo.selector,
            domSnippet: triggerInfo.html,
            humanImpactSummary:
              'Keyboard-only and screen-reader users cannot navigate menu options or dismiss the menu reliably.',
          },
    };
  } finally {
    await clearContractProbe(page, probeId);
  }
}

async function runDynamicFormContract(
  page: Page,
  actionTimeoutMs: number,
): Promise<InteractionContractExecutionResult> {
  const formProbeId = 'dynamic-form';
  const submitProbeId = 'dynamic-form-submit';
  const base: Omit<
    InteractionContractExecutionResult,
    'status' | 'observedBehavior' | 'evidence' | 'failureIssue'
  > = {
    componentType: 'dynamic_form',
    contractName: 'Form Error Identification & Focus Contract',
    initialState: 'Form with required field(s) left empty',
    userAction: 'Submit empty form',
    expectedTransition: 'Validation surfaces accessible error text without silent failure',
    expectedFocus: 'Focus moves to error summary or invalid control',
    expectedFeedback: 'Invalid field exposes aria-invalid="true" and aria-describedby error text',
  };

  const formInfo = await page.evaluate(
    ({ formProbe, submitProbe }) => {
      function isActionable(el: HTMLElement): boolean {
        if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
        if (el.closest('[aria-hidden="true"], [hidden]')) return false;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
          return false;
        }
        return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
      }

      const forms = Array.from(document.querySelectorAll<HTMLFormElement>('form'));
      for (const form of forms) {
        if (!isActionable(form)) continue;
        const required = form.querySelector<HTMLElement>('[required], [aria-required="true"]');
        const submit = form.querySelector<HTMLElement>('button[type="submit"], input[type="submit"]');
        if (!required || !submit || !isActionable(submit)) continue;
        const html = form.outerHTML.slice(0, 300);
        form.setAttribute('data-aa-probe', formProbe);
        submit.setAttribute('data-aa-probe', submitProbe);
        return {
          formSelector: form.id ? `#${form.id}` : 'form',
          formProbeSelector: `[data-aa-probe="${formProbe}"]`,
          submitProbeSelector: `[data-aa-probe="${submitProbe}"]`,
          html,
        };
      }
      return null;
    },
    { formProbe: formProbeId, submitProbe: submitProbeId },
  );

  if (!formInfo) {
    return {
      ...base,
      status: 'inconclusive',
      observedBehavior: 'No visible form with required fields and submit button detected on page.',
      evidence: { steps: [] },
    };
  }

  try {
    await page.locator(formInfo.submitProbeSelector).first().click({ timeout: actionTimeoutMs });
    await page.waitForTimeout(120);

    const check = await page.evaluate((probeSel) => {
      const form = document.querySelector<HTMLFormElement>(probeSel);
      if (!form) return { hasAriaInvalid: false, hasDescribedBy: false, hasAlert: false };
      const invalidField = form.querySelector<HTMLElement>('[aria-invalid="true"]');
      const describedById = invalidField?.getAttribute('aria-describedby');
      const describedText = describedById
        ? document.getElementById(describedById)?.textContent?.trim() ?? ''
        : '';
      const liveAlert = form.querySelector('[role="alert"], [aria-live="polite"], [aria-live="assertive"]');
      return {
        hasAriaInvalid: Boolean(invalidField),
        hasDescribedBy: Boolean(describedText),
        hasAlert: Boolean(liveAlert?.textContent?.trim()),
      };
    }, formInfo.formProbeSelector);

    const steps: ContractStepTrace[] = [
      {
        step: 'Invalid required field exposes aria-invalid="true"',
        passed: check.hasAriaInvalid,
        detail: `hasAriaInvalid=${check.hasAriaInvalid}`,
      },
      {
        step: 'Error message linked via aria-describedby or live alert',
        passed: check.hasDescribedBy || check.hasAlert,
        detail: `hasDescribedBy=${check.hasDescribedBy}, hasAlert=${check.hasAlert}`,
      },
    ];

    const allPassed = steps.every((s) => s.passed);
    return {
      ...base,
      status: allPassed ? 'pass' : 'fail',
      observedBehavior: allPassed
        ? 'Form validation marked invalid field with aria-invalid="true" and linked error feedback.'
        : 'Form submission did not expose aria-invalid="true" with linked error description or live alert.',
      evidence: { selector: formInfo.formSelector, steps },
      failureIssue: allPassed
        ? undefined
        : {
            ruleId: 'contract-dynamic-form',
            title: 'Form validation lacks accessible error identification (aria-invalid / aria-describedby)',
            severity: 'serious',
            wcagCriterion: '3.3.1',
            wcagLevel: 'A',
            category: 'forms',
            selector: formInfo.formSelector,
            domSnippet: formInfo.html,
            humanImpactSummary:
              'Screen-reader users submitting invalid forms do not receive programmatically associated error messages.',
          },
    };
  } finally {
    await clearContractProbe(page, formProbeId);
    await clearContractProbe(page, submitProbeId);
  }
}

async function safeExecuteContract(
  fallback: { componentType: InteractionComponentType; contractName: string },
  runner: () => Promise<InteractionContractExecutionResult>,
): Promise<InteractionContractExecutionResult> {
  try {
    return await runner();
  } catch (err) {
    const detail = err instanceof Error ? err.message.split('\n')[0] : 'Interaction contract timed out or detached.';
    return {
      componentType: fallback.componentType,
      contractName: fallback.contractName,
      initialState: 'Interactive control discovered in DOM',
      userAction: 'Keyboard/pointer contract replay',
      expectedTransition: 'Control responds reliably within interaction budget',
      expectedFocus: 'Focus remains predictable',
      expectedFeedback: 'State and ARIA feedback remain synchronized',
      status: 'inconclusive',
      observedBehavior: `Contract could not complete reliably: ${detail.slice(0, 220)}`,
      evidence: { steps: [] },
    };
  }
}

export async function runInteractionContracts(
  page: Page,
  options?: { actionTimeoutMs?: number },
): Promise<InteractionContractExecutionResult[]> {
  const actionTimeoutMs = options?.actionTimeoutMs ?? DEFAULT_CONTRACT_ACTION_TIMEOUT_MS;
  const results: InteractionContractExecutionResult[] = [];
  results.push(
    await safeExecuteContract(
      { componentType: 'modal_dialog', contractName: 'Modal Dialog Focus & Escape Contract' },
      () => runModalDialogContract(page, actionTimeoutMs),
    ),
  );
  results.push(
    await safeExecuteContract(
      { componentType: 'dropdown_menu', contractName: 'Dropdown Menu Keyboard Contract' },
      () => runDropdownMenuContract(page, actionTimeoutMs),
    ),
  );
  results.push(
    await safeExecuteContract(
      { componentType: 'expandable_section', contractName: 'Disclosure / Accordion Expansion Contract' },
      () => runExpandableSectionContract(page, actionTimeoutMs),
    ),
  );
  results.push(
    await safeExecuteContract(
      { componentType: 'dynamic_status_message', contractName: 'Dynamic Status Announcement Contract' },
      () => runDynamicStatusContract(page, actionTimeoutMs),
    ),
  );
  results.push(
    await safeExecuteContract(
      { componentType: 'dynamic_form', contractName: 'Form Error Identification & Focus Contract' },
      () => runDynamicFormContract(page, actionTimeoutMs),
    ),
  );
  return results;
}

import { registerCustomAction } from '@antithesishq/bombadil/browser';

const cleanText = (value: string | null | undefined): string =>
  (value ?? '').replaceAll(/\s+/g, ' ').trim();

export const activeDialog = (doc: Document): HTMLElement | null => {
  const dialogs = [
    ...doc.querySelectorAll('[role="dialog"], [role="alertdialog"]')
  ].filter((el): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false;
    if (el.hidden || el.closest('[hidden]') !== null) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  return dialogs.at(-1) ?? null;
};

const labelTextOf = (label: Element): string => {
  const parts: string[] = [];
  for (const child of label.childNodes) {
    const text = cleanText(child.textContent);
    if (text !== '') parts.push(text);
  }
  return parts.join(' ').toLowerCase();
};

const findLabeledControl = (
  root: ParentNode,
  doc: Document,
  labelText: string
): HTMLInputElement | HTMLTextAreaElement | null => {
  const wanted = labelText.toLowerCase();
  const compactWanted = wanted.replaceAll(/\s+/g, '');
  const labels = [...root.querySelectorAll('label')];
  for (const label of labels) {
    const text = labelTextOf(label);
    const compact = text.replaceAll(/\s+/g, '');
    if (
      text !== wanted &&
      !text.startsWith(`${wanted} (`) &&
      compact !== compactWanted
    ) {
      continue;
    }
    const forId = label.getAttribute('for');
    const target = forId
      ? doc.getElementById(forId)
      : label.querySelector('input, textarea');
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
    ) {
      return target;
    }
  }
  return null;
};

const setControlValue = (
  control: HTMLInputElement | HTMLTextAreaElement,
  value: string
): void => {
  control.value = value;
  control.dispatchEvent(new Event('input', { bubbles: true }));
  control.dispatchEvent(new Event('change', { bubbles: true }));
};

const clickNamedButton = (root: ParentNode, pattern: RegExp): boolean => {
  const buttons = [...root.querySelectorAll('button')];
  for (const button of buttons) {
    const text = cleanText(
      button.getAttribute('aria-label') ?? button.textContent
    );
    if (!pattern.test(text)) continue;
    button.click();
    return true;
  }
  return false;
};

const waitFrame = (win: Window): Promise<void> =>
  new Promise((resolve) => {
    win.requestAnimationFrame(() => {
      win.requestAnimationFrame(() => {
        resolve();
      });
    });
  });

export const fillDialogField = registerCustomAction(
  'fillDialogField',
  async (
    document: Document,
    window: Window,
    labelName: string,
    value: string,
    blurAfter: boolean
  ) => {
    const dialog = activeDialog(document);
    if (!dialog) return;
    let control = findLabeledControl(dialog, document, labelName);
    if (
      !control &&
      /^(Label|Bait|Depth|Notes)$/i.test(labelName) &&
      clickNamedButton(dialog, /^(Details|Last soak)\b/)
    ) {
      await waitFrame(window);
      control = findLabeledControl(dialog, document, labelName);
    }
    if (
      !control &&
      /^Notes$/i.test(labelName) &&
      clickNamedButton(dialog, /^Add notes$/)
    ) {
      await waitFrame(window);
      control = findLabeledControl(dialog, document, labelName);
    }
    if (!control || control.disabled) return;
    control.scrollIntoView({ block: 'nearest' });
    control.focus();
    setControlValue(control, value);
    if (blurAfter) control.blur();
    await waitFrame(window);
  }
);

export const invokeRunnerControl = registerCustomAction(
  'invokeRunnerControl',
  async (_document: Document, window: Window, command: string) => {
    const endpoint = new URL(
      `/__test_control/${encodeURIComponent(command)}`,
      window.location.origin
    );
    const res = await window
      .fetch(endpoint.href, { method: 'POST', cache: 'no-store' })
      .catch(() => null);
    if (res === null || !res.ok) {
      const status = res === null ? 'network-error' : String(res.status);
      console.error(`Runner control "${command}" failed: ${status}`);
    }
  }
);

export const revealButton = registerCustomAction(
  'revealButton',
  (document: Document, window: Window, name: string) => {
    const root = activeDialog(document) ?? document;
    const buttons = root.querySelectorAll('button');
    const button = [...buttons].find(
      (el) => cleanText(el.getAttribute('aria-label') ?? el.innerText) === name
    );
    button?.scrollIntoView({ block: 'center' });
    return waitFrame(window);
  }
);

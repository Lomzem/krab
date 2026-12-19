import type { Locator, Page } from '@playwright/test';
import {
  crabs,
  expect,
  holdStorage,
  releaseStorage,
  storedCollections,
  storedDrops,
  storedPlacements,
  test,
  toastOf
} from './fixtures';
import { deliverFix, holdFixes } from './held-geolocation';
import { failStorage, injectStorageFaults } from './storage-faults';

const START = new Date('2031-03-04T05:00:00Z');
const PAUSED = new Date('2031-03-04T06:00:00Z');

test.use({ permissions: [] });

const undoOf = (page: Page) =>
  toastOf(page).getByRole('button', { name: 'Undo' });

const dropPot = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect
    .poll(
      async () => {
        await page.clock.runFor(0);
        return toastOf(page)
          .filter({ hasText: `${name} dropped` })
          .count();
      },
      { message: `${name} was not saved while the clock was paused` }
    )
    .toBe(1);
  await page.mouse.move(0, 0);
};

const openWithPausedClock = async (page: Page) => {
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await page.clock.pauseAt(PAUSED);
};

const touchesAt = async (target: Locator) => {
  const box = await target.boundingBox();
  expect(box, 'toast has a touchable area').not.toBeNull();
  const point = {
    identifier: 0,
    clientX: (box?.x ?? 0) + (box?.width ?? 0) / 2,
    clientY: (box?.y ?? 0) + (box?.height ?? 0) / 2
  };
  return { touches: [point], targetTouches: [point], changedTouches: [point] };
};

const expectExpiresAfter = async (page: Page, remaining: number) => {
  await page.clock.runFor(remaining - 1);
  await expect(
    undoOf(page),
    'Undo expired early; use the shared UndoToast/Countdown lifetime.'
  ).toBeVisible();
  await page.clock.runFor(1);
  await expect(
    toastOf(page),
    'Undo remained after 8 seconds of unheld time; use the shared UndoToast/Countdown lifetime.'
  ).toBeHidden();
};

const dismissOf = (page: Page) =>
  toastOf(page).getByRole('button', { name: 'Dismiss notification' });

const pressAndSlip = async (page: Page, button: Locator) => {
  const { clientX, clientY } = (await touchesAt(button)).touches[0];
  await page.mouse.move(clientX, clientY);
  await page.mouse.down();
  await page.mouse.move(clientX + 16, clientY, { steps: 4 });
};

test('a sideways slip inside Undo or Dismiss still activates that button', async ({
  page
}) => {
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  expect(await storedDrops(page)).toBe(1);
  await pressAndSlip(page, undoOf(page));
  await page.mouse.up();
  await expect(toastOf(page)).toContainText('Pot 1 removed');
  expect(await storedDrops(page)).toBe(0);
  await pressAndSlip(page, dismissOf(page));
  await page.mouse.up();
  await expect(toastOf(page)).toBeHidden();
});

test('releasing Undo after a new drop cannot undo the new drop', async ({
  page
}) => {
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await pressAndSlip(page, undoOf(page));
  await page.getByRole('button', { name: 'Drop pot' }).press('Enter');
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  await page.mouse.up();

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await expect(page.getByRole('main')).toContainText('2 in the water');
  expect(await storedDrops(page)).toBe(2);
});

test('horizontal swipes dismiss only the notice that was pressed and never Undo a drop', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  const toast = toastOf(page);
  const { clientX: x, clientY: y } = (await touchesAt(toast)).touches[0];
  const drag = async (dx: number, dy = 0) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
  };

  await drag(16);
  await drag(-60, -120);
  await expect(undoOf(page)).toBeVisible();
  await drag(100);
  await expect(toast).toBeHidden();
  expect(await storedDrops(page)).toBe(1);

  await dropPot(page, 'Pot 2');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 90, y, { steps: 5 });
  await page.getByRole('button', { name: 'Drop pot' }).press('Enter');
  await expect(toast).toContainText('Pot 3 dropped');
  await page.mouse.up();
  await expect(toast).toContainText('Pot 3 dropped');
  await drag(-100);
  await expect(toast).toBeHidden();
  expect(await storedDrops(page)).toBe(3);
});

test('a double tap on Dismiss cannot open the gear under the toast', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await dropPot(page, 'Pot 2');
  const dismiss = dismissOf(page);
  await expect(dismiss).toBeInViewport({ ratio: 1 });
  const { clientX, clientY } = (await touchesAt(dismiss)).touches[0];
  await page.touchscreen.tap(clientX, clientY);
  await page.touchscreen.tap(clientX, clientY);
  await expect(toastOf(page)).toBeHidden();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(await storedDrops(page)).toBe(2);
});

test('keyboard dismissal returns focus and leaves the next Undo available', async ({
  page
}) => {
  await openWithPausedClock(page);
  const drop = page.getByRole('button', { name: 'Drop pot' });
  await dropPot(page, 'Pot 1');
  await drop.focus();
  await page.keyboard.press('F6');
  await page.keyboard.press('Tab');
  await expect(undoOf(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dismissOf(page)).toBeFocused();
  await page.clock.runFor(9000);
  await page.keyboard.press('Enter');
  await expect(toastOf(page)).toBeHidden();
  await expect(drop).toBeFocused();

  await dropPot(page, 'Pot 2');
  await drop.focus();
  await page.keyboard.press('F6');
  await page.keyboard.press('Escape');
  await expect(toastOf(page)).toBeHidden();
  await expect(drop).toBeFocused();

  await dropPot(page, 'Pot 3');
  await undoOf(page).tap();
  await expect(toastOf(page)).toContainText('Pot 3 removed');
  expect(await storedDrops(page)).toBe(2);
});

test('an unheld Undo toast lasts 8 seconds and Undo within it removes only that drop', async ({
  page
}) => {
  const gearTab = page.getByRole('tab', { name: 'Gear', exact: true });
  const gearRow = (name: string) =>
    page.getByRole('main').getByRole('listitem').filter({ hasText: name });

  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await expectExpiresAfter(page, 8000);

  await dropPot(page, 'Pot 2');
  await page.clock.runFor(7999);
  await undoOf(page).click();
  await expect(toastOf(page)).toContainText('Pot 2 removed');

  await gearTab.click();
  await expect(gearRow('Pot 1')).toBeVisible();
  await expect(gearRow('Pot 2')).toHaveCount(0);

  await page.reload();
  await gearTab.click();
  await expect(gearRow('Pot 1')).toBeVisible();
  await expect(gearRow('Pot 2')).toHaveCount(0);
});

type CountedWrites = { readwrites?: number };

const countReadwrites = (page: Page) =>
  page.evaluate(() => {
    type Begin = (this: IDBDatabase, ...args: unknown[]) => IDBTransaction;
    const counted = window as CountedWrites;
    counted.readwrites = 0;
    const database = IDBDatabase.prototype;
    const begin = Reflect.get(database, 'transaction') as Begin;
    const countedBegin: Begin = function (...args) {
      if (args[1] === 'readwrite')
        counted.readwrites = (counted.readwrites ?? 0) + 1;
      return Reflect.apply(begin, this, args);
    };
    Reflect.set(database, 'transaction', countedBegin);
  });

const readwrites = (page: Page) =>
  page.evaluate(() => (window as CountedWrites).readwrites);

test('two taps on Undo while its write waits on storage submit one Undo', async ({
  page
}) => {
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await holdStorage(page);
  await countReadwrites(page);

  const box = await undoOf(page).boundingBox();
  expect(box, 'Undo has a tappable area').not.toBeNull();
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
  await page.touchscreen.tap(x, y);
  await expect(undoOf(page)).toHaveAttribute('aria-busy', 'true');
  await expect(undoOf(page)).toHaveAttribute('aria-disabled', 'true');
  await page.touchscreen.tap(x, y);
  await expect
    .poll(() => readwrites(page), {
      message: 'The Undo write never reached storage.'
    })
    .toBe(1);

  await releaseStorage(page);
  await expect(toastOf(page)).toContainText('Pot 1 removed');
  expect(await storedDrops(page)).toBe(0);
  expect(
    await readwrites(page),
    'A second tap on a pending Undo submitted it again.'
  ).toBe(1);
});

test('focus inside the Undo toast holds it past 8 seconds and keeps the remaining time', async ({
  page
}) => {
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.clock.runFor(3000);

  await undoOf(page).focus();
  await page.clock.runFor(20_000);
  await expect(
    undoOf(page),
    'Undo expired while focused; preserve remaining time through UndoToast/Countdown instead of adding a second timer.'
  ).toBeEnabled();

  await undoOf(page).blur();
  await expectExpiresAfter(page, 5000);
});

type Frames = { framesAsked?: number };

test('a held Undo toast stops repainting its time bar until released, then resumes it', async ({
  page
}) => {
  await page.clock.install({ time: START });
  await page.addInitScript(() => {
    const ask = window.requestAnimationFrame.bind(window);
    (window as Frames).framesAsked = 0;
    window.requestAnimationFrame = (callback) => {
      (window as Frames).framesAsked =
        ((window as Frames).framesAsked ?? 0) + 1;
      return ask(callback);
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await page.clock.pauseAt(PAUSED);
  await dropPot(page, 'Pot 1');
  const bar = toastOf(page).locator('span[aria-hidden="true"]').last();
  const framesOver = async (ms: number) => {
    await page.evaluate(() => {
      (window as Frames).framesAsked = 0;
    });
    await page.clock.runFor(ms);
    return page.evaluate(() => (window as Frames).framesAsked ?? 0);
  };
  expect(await framesOver(1000)).toBeGreaterThan(30);

  await undoOf(page).focus();
  await page.clock.runFor(100);
  const heldAt = await bar.getAttribute('style');
  expect(await framesOver(5000)).toBeLessThan(3);
  expect(await bar.getAttribute('style')).toBe(heldAt);

  await undoOf(page).blur();
  expect(await framesOver(2000)).toBeGreaterThan(30);
  expect(await bar.getAttribute('style')).not.toBe(heldAt);
});

test('a touch held on the Undo toast holds it past 8 seconds and keeps the remaining time', async ({
  page
}) => {
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.clock.runFor(2000);

  const touch = await touchesAt(toastOf(page));
  await toastOf(page).dispatchEvent('touchstart', touch);
  await page.clock.runFor(20_000);
  await expect(
    undoOf(page),
    'Undo expired while touched; preserve remaining time through UndoToast/Countdown instead of adding a second timer.'
  ).toBeEnabled();

  await toastOf(page).dispatchEvent('touchend', {
    touches: [],
    targetTouches: [],
    changedTouches: touch.changedTouches
  });
  await expectExpiresAfter(page, 6000);
});

type Shown = { hidden?: boolean };

const overrideVisibility = () => {
  const shown = window as Shown;
  shown.hidden = false;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (shown.hidden ? 'hidden' : 'visible')
  });
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => shown.hidden
  });
};

const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((next) => {
    (window as Shown).hidden = next;
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

test('a focused Undo toast stays held while Krab is hidden, even after focus leaves, and keeps the remaining time when shown', async ({
  page
}) => {
  await page.addInitScript(overrideVisibility);
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.clock.runFor(3000);

  await undoOf(page).focus();
  await setHidden(page, true);
  await undoOf(page).blur();
  await page.clock.runFor(20_000);
  await expect(
    undoOf(page),
    'Undo expired while Krab was hidden.'
  ).toBeEnabled();

  await setHidden(page, false);
  await expectExpiresAfter(page, 5000);
});

test('a tap on the Undo toast text does not hold it, so Undo still ends at 8 seconds', async ({
  page
}) => {
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.clock.runFor(2000);

  const box = await toastOf(page).getByText('Pot 1 dropped').boundingBox();
  expect(box, 'toast text has a tappable area').not.toBeNull();
  await page.touchscreen.tap(
    (box?.x ?? 0) + (box?.width ?? 0) / 2,
    (box?.y ?? 0) + (box?.height ?? 0) / 2
  );
  await expectExpiresAfter(page, 6000);
});

test('a touch held on the Undo toast also holds the notice that replaces it, and a notice after Undo from the keyboard starts unheld', async ({
  page
}) => {
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.clock.runFor(2000);

  const touch = await touchesAt(toastOf(page));
  await toastOf(page).dispatchEvent('touchstart', touch);
  await dropPot(page, 'Pot 2');
  await page.clock.runFor(20_000);
  await expect(
    undoOf(page),
    'The replacing notice expired while the touch was still held; carry held reasons over to its countdown.'
  ).toBeEnabled();
  await expect(toastOf(page)).toContainText('Pot 2 dropped');

  await toastOf(page).dispatchEvent('touchend', {
    touches: [],
    targetTouches: [],
    changedTouches: touch.changedTouches
  });
  await expectExpiresAfter(page, 8000);

  await dropPot(page, 'Pot 3');
  await undoOf(page).focus();
  await page.keyboard.press('Enter');
  await expect(toastOf(page)).toContainText('Pot 3 removed');
  await page.clock.runFor(3999);
  await expect(toastOf(page)).toContainText('Pot 3 removed');
  await page.clock.runFor(1);
  await expect(
    toastOf(page),
    'A hold from the removed Undo button outlived it.'
  ).toBeHidden();
});

test('two touches hold the Undo toast until the last one lifts, and it then keeps the remaining time', async ({
  page
}) => {
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.clock.runFor(2000);

  const first = await touchesAt(toastOf(page));
  const [one] = first.changedTouches;
  const two = { ...one, identifier: 1 };
  await toastOf(page).dispatchEvent('touchstart', first);
  await toastOf(page).dispatchEvent('touchstart', {
    touches: [one, two],
    targetTouches: [one, two],
    changedTouches: [two]
  });
  await toastOf(page).dispatchEvent('touchend', {
    touches: [two],
    targetTouches: [two],
    changedTouches: [one]
  });
  await page.clock.runFor(20_000);
  await expect(
    undoOf(page),
    'Lifting one of two fingers released the hold.'
  ).toBeEnabled();

  await toastOf(page).dispatchEvent('touchcancel', {
    touches: [],
    targetTouches: [],
    changedTouches: [two]
  });
  await expectExpiresAfter(page, 6000);
});

function visibleTextWith(text: string) {
  return [...document.querySelectorAll('body *')]
    .filter(
      (element) =>
        element.childElementCount === 0 &&
        !element.closest('[data-ui-sdk-announcer]') &&
        element.textContent.includes(text) &&
        element.checkVisibility({ opacityProperty: true })
    )
    .map((element) => element.outerHTML);
}

test('an expiring toast leaves the dock at once under full motion', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.clock.runFor(7999);
  await expect(toastOf(page)).toContainText('Pot 1 dropped');

  await page.clock.runFor(1);
  const shownAtExpiry = await page.evaluate(visibleTextWith, 'Pot 1 dropped');
  expect(
    shownAtExpiry,
    'An expired toast leaves at once; no fading copy stays in the dock.'
  ).toEqual([]);
});

test('the Undo toast is out of reach behind a gear sheet, and outside one its buttons are the only Tab stops', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const focusInToast = () =>
    toastOf(page).evaluate((toast) => toast.contains(document.activeElement));

  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');

  await page.keyboard.press('F6');
  await expect(toastOf(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(undoOf(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  expect(
    await focusInToast(),
    'The toast item is a Tab stop; only its buttons should be.'
  ).toBe(false);

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await inWaterRow(page, 'Pot 1').click();
  await expect(sheet).toBeVisible();
  const label = sheet.getByLabel('Label');
  await label.focus();
  await page.keyboard.press('F6');
  await expect(
    label,
    'F6 left the open sheet for the hidden toast.'
  ).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await focusInToast()).toBe(false);
  await page.keyboard.press('Enter');
  await page.clock.runFor(0);
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  expect(await storedDrops(page)).toBe(1);
});

const toastBehindSheet = (page: Page) =>
  page
    .getByRole('region', { name: 'Messages', includeHidden: true })
    .getByRole('listitem', { includeHidden: true });

const holds: Record<string, (page: Page) => Promise<void>> = {
  focus: (page) => undoOf(page).focus(),
  pointer: async (page) => {
    const box = await toastOf(page).boundingBox();
    expect(box, 'toast has a pointer area').not.toBeNull();
    await page.mouse.move(
      (box?.x ?? 0) + (box?.width ?? 0) / 2,
      (box?.y ?? 0) + (box?.height ?? 0) / 2
    );
  },
  touch: async (page) => {
    await toastOf(page).dispatchEvent(
      'touchstart',
      await touchesAt(toastOf(page))
    );
  }
};

for (const [hold, start] of Object.entries(holds)) {
  test(`a ${hold} hold on the Undo toast ends when a gear sheet covers it, and the hidden toast keeps its remaining time until the sheet closes`, async ({
    page
  }) => {
    await openWithPausedClock(page);
    await dropPot(page, 'Pot 1');
    await page.getByRole('tab', { name: 'Gear', exact: true }).click();
    await page.mouse.move(0, 0);
    await page.clock.runFor(2000);

    await start(page);
    await page.clock.runFor(20_000);
    await expect(
      undoOf(page),
      `Undo expired during a ${hold} hold.`
    ).toBeEnabled();

    await inWaterRow(page, 'Pot 1').dispatchEvent('click');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.clock.runFor(60_000);
    await expect(
      toastBehindSheet(page),
      'Time behind the gear sheet used up the Undo.'
    ).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.mouse.move(0, 0);
    await expectExpiresAfter(page, 6000);
  });
}

const inWaterRow = (page: Page, name: string) =>
  page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: name })
    .filter({ hasText: 'in the water' });

const collectedRow = (page: Page, name: string) =>
  page
    .getByRole('region', { name: 'Collected' })
    .getByRole('button')
    .filter({ hasText: name });

const collectInSheet = async (page: Page, name: string) => {
  await inWaterRow(page, name).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Collect', exact: true })
    .click();
  await expect
    .poll(async () => {
      await page.clock.runFor(0);
      return toastOf(page)
        .filter({ hasText: `${name} collected` })
        .count();
    })
    .toBe(1);
};

const expectFailureInSight = async (page: Page) => {
  const sheet = page.getByRole('dialog');
  const alert = sheet.getByRole('alert');
  const save = sheet.getByRole('button', { name: 'Save catch', exact: true });
  const shown = await alert.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(node);
    const text = range.getBoundingClientRect();
    const midX = box.left + box.width / 2;
    const midY = box.top + box.height / 2;
    const points: [number, number][] = [
      [midX, box.top + 2],
      [box.left + 2, midY],
      [midX, midY],
      [box.right - 2, midY],
      [midX, box.bottom - 2]
    ];
    for (let y = text.top + 0.5; y < text.bottom; y++) {
      for (let x = text.left + 0.5; x < text.right; x++) points.push([x, y]);
    }
    return {
      inViewport:
        box.top >= 0 &&
        box.left >= 0 &&
        box.bottom <= innerHeight &&
        box.right <= innerWidth,
      uncovered:
        text.width > 0 &&
        text.height > 0 &&
        points.every(([x, y]) => {
          const hit = document.elementFromPoint(x, y);
          return hit !== null && node.contains(hit);
        }),
      bottom: box.bottom
    };
  });
  expect(
    shown,
    'A failed Save shows its whole message without scrolling, unclipped and uncovered.'
  ).toMatchObject({ inViewport: true, uncovered: true });
  const saveBox = await save.boundingBox();
  expect(
    shown.bottom,
    'The message sits above the Save that retries it.'
  ).toBeLessThanOrEqual(saveBox?.y ?? 0);
  await expect(save).not.toHaveAttribute('aria-disabled', 'true');
};

const closeSheet = async (
  page: Page,
  how: 'Escape' | 'Discard' | 'Save' | 'Save catch' | 'Done'
) => {
  const sheet = page.getByRole('dialog');
  if (how === 'Escape' || how === 'Discard')
    await page.keyboard.press('Escape');
  else await sheet.getByRole('button', { name: how, exact: true }).click();
  if (how === 'Discard') {
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Discard changes' })
      .click();
  }
  await expect(sheet).toBeHidden();
  await page.mouse.move(0, 0);
};

test('a Collect toast lasts 8 seconds and Undo within it puts only that gear back in the water', async ({
  page
}) => {
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await dropPot(page, 'Pot 2');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await collectInSheet(page, 'Pot 1');
  await closeSheet(page, 'Escape');
  await expectExpiresAfter(page, 8000);

  await collectInSheet(page, 'Pot 2');
  await closeSheet(page, 'Escape');
  await page.clock.runFor(7999);
  await undoOf(page).click();
  await expect(toastOf(page)).toContainText('Pot 2 back in the water');
  await expect(inWaterRow(page, 'Pot 2')).toBeVisible();
  await expect(inWaterRow(page, 'Pot 1')).toHaveCount(0);
});

test('Undo collect names the gear by its saved kind', async ({ page }) => {
  const sheet = page.getByRole('dialog');

  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await collectInSheet(page, 'Pot 1');
  await sheet.getByRole('button', { name: 'Details' }).click();
  await sheet
    .getByRole('radiogroup', { name: 'Gear' })
    .getByText('Net', { exact: true })
    .click();
  await closeSheet(page, 'Save');
  await expect(toastOf(page)).toContainText('Pot 1 collected');
  await undoOf(page).click();
  await expect(toastOf(page)).toContainText('Net 1 back in the water');
  await expect(inWaterRow(page, 'Net 1')).toBeVisible();
});

test("saving a recorded catch retires that gear's Collect Undo so it cannot clear the catch, while a save without a catch and another gear's Collect toast keep their Undo and time", async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const notCollected = { collected: false, catch: null };

  await openWithPausedClock(page);
  for (const name of ['Pot 1', 'Pot 2', 'Pot 3', 'Pot 4']) {
    await dropPot(page, name);
  }
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await collectInSheet(page, 'Pot 1');
  await page.clock.runFor(2000);
  await closeSheet(page, 'Done');
  await expect(
    toastOf(page),
    'A save that records no catch commits nothing Undo would clear; keep its offer.'
  ).toContainText('Pot 1 collected');
  await expectExpiresAfter(page, 8000);

  await collectInSheet(page, 'Pot 2');
  await sheet.getByRole('textbox', { name: 'Dungeness kept' }).fill('4');
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Dungeness released' }).fill('-1');
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(
    sheet.getByRole('textbox', { name: 'Dungeness released' })
  ).toBeFocused();
  await expect(
    toastOf(page),
    'A refused Save commits nothing; keep the Collect Undo.'
  ).toContainText('Pot 2 collected');
  await sheet.getByRole('textbox', { name: 'Dungeness released' }).fill('2');
  await page.clock.runFor(1000);
  await closeSheet(page, 'Save catch');
  await expect(toastOf(page)).toHaveText('Catch saved');
  await expect(toastOf(page)).toBeInViewport({ ratio: 1 });
  await expect(
    undoOf(page),
    'The Collect Undo outlived the catch it would clear.'
  ).toBeHidden();
  await page.clock.runFor(3999);
  await expect(
    page.getByRole('status').filter({ hasText: 'Catch saved' })
  ).toBeAttached();
  await expect(toastOf(page)).toBeVisible();
  await page.clock.runFor(1);
  await expect(toastOf(page)).toBeHidden();
  await page.getByRole('button', { name: /^Collected \d+$/ }).click();
  await expect(collectedRow(page, 'Pot 2')).toContainText(
    '4 Dungeness kept, 2 Dungeness released'
  );

  await collectInSheet(page, 'Pot 3');
  await closeSheet(page, 'Escape');
  await collectedRow(page, 'Pot 2').click();
  await sheet.getByRole('button', { name: 'Details' }).click();
  await sheet.getByLabel('Label').fill('red float');
  await page.clock.runFor(3000);
  await closeSheet(page, 'Save');
  await page.clock.runFor(4999);
  await expect(toastOf(page)).toContainText('Pot 3 collected');
  await undoOf(page).click();
  await expect(toastOf(page)).toContainText('Pot 3 back in the water');
  await expect(toastOf(page)).not.toContainText('catch');

  await collectInSheet(page, 'Pot 4');
  await sheet.getByRole('button', { name: 'Nothing caught' }).click();
  await closeSheet(page, 'Save catch');
  await expect(toastOf(page)).toHaveText('Catch saved');
  await expect(
    undoOf(page),
    'Nothing caught is a recorded catch; its Collect Undo must retire too.'
  ).toBeHidden();
  await dismissOf(page).tap();
  await expect(toastOf(page)).toBeHidden();
  await collectedRow(page, 'Pot 4').click();
  await sheet.getByRole('button', { name: 'Undo collect' }).click();
  await page
    .getByRole('alertdialog', { name: 'Clears the catch' })
    .getByRole('button', { name: 'Undo collect' })
    .click();
  await expect(toastOf(page)).toContainText('Pot 4 back in, catch cleared');
  await closeSheet(page, 'Escape');

  const expected = [
    { collected: true, catch: null },
    { collected: true, catch: crabs(4, 2) },
    notCollected,
    notCollected
  ];
  expect(await storedCollections(page)).toEqual(expected);
  await page.reload();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: /^Collected \d+$/ }).click();
  await expect(collectedRow(page, 'Pot 2')).toContainText(
    '4 Dungeness kept, 2 Dungeness released'
  );
  await expect(collectedRow(page, 'Pot 1')).toContainText('Catch not recorded');
  expect(await storedCollections(page)).toEqual(expected);
});

test("a Collect Undo cannot clear a catch whose Save is still storing, even from the toast after the sheet closes, while another gear's Undo stays live", async ({
  page
}) => {
  const sheet = page.getByRole('dialog');

  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await dropPot(page, 'Pot 2');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await collectInSheet(page, 'Pot 1');
  await sheet.getByRole('textbox', { name: 'Dungeness kept' }).fill('4');
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Dungeness released' }).fill('2');
  await holdStorage(page);
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(
    sheet.getByRole('button', { name: 'Save catch', exact: true })
  ).toHaveAttribute('aria-disabled', 'true');
  await closeSheet(page, 'Escape');
  await expect(toastOf(page)).toContainText('Pot 1 collected');
  await expect(
    undoOf(page),
    'Undo must not be offered while the catch it would clear is being stored.'
  ).toHaveAttribute('aria-disabled', 'true');
  await undoOf(page).focus();
  await page.keyboard.press('Enter');
  await expect(
    undoOf(page),
    'A refused Undo leaves focus where the press was.'
  ).toBeFocused();
  await undoOf(page).click({ force: true });
  await releaseStorage(page);
  await expect
    .poll(async () => {
      await page.clock.runFor(0);
      return undoOf(page).count();
    }, 'The saved catch retires its Collect Undo.')
    .toBe(0);
  await expect(toastOf(page)).toHaveText('Catch saved');
  await expect(toastOf(page)).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: /^Collected \d+$/ }).click();
  await expect(collectedRow(page, 'Pot 1')).toContainText(
    '4 Dungeness kept, 2 Dungeness released'
  );
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: crabs(4, 2) },
    { collected: false, catch: null }
  ]);

  await collectInSheet(page, 'Pot 2');
  await closeSheet(page, 'Escape');
  await collectedRow(page, 'Pot 1').click();
  await sheet.getByRole('textbox', { name: 'Dungeness kept' }).fill('5');
  await holdStorage(page);
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await closeSheet(page, 'Escape');
  await expect(toastOf(page)).toContainText('Pot 2 collected');
  await expect(
    undoOf(page),
    "Another gear's catch Save leaves this Undo usable."
  ).not.toHaveAttribute('aria-disabled', 'true');
  await releaseStorage(page);
  await expect(collectedRow(page, 'Pot 1')).toContainText(
    '5 Dungeness kept, 2 Dungeness released'
  );
  await expect(toastOf(page)).toContainText('Pot 2 collected');
  await undoOf(page).click();
  await expect(toastOf(page)).toContainText('Pot 2 back in the water');
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: crabs(5, 2) },
    { collected: false, catch: null }
  ]);
});

test('a catch Save that fails to store keeps its Collect Undo for the remaining time', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');

  await injectStorageFaults(page);
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await collectInSheet(page, 'Pot 1');
  await sheet.getByRole('textbox', { name: 'Dungeness kept' }).fill('4');
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Dungeness released' }).fill('2');
  await page.clock.runFor(2000);
  await failStorage(page, 'writes');
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect
    .poll(async () => {
      await page.clock.runFor(0);
      return sheet.getByRole('alert').textContent();
    })
    .toBe("Couldn't save");
  await expectFailureInSight(page);

  await page.setViewportSize({ width: 320, height: 640 });
  await sheet.evaluate((dialog) => {
    for (const box of dialog.querySelectorAll('*')) box.scrollTop = 0;
  });
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect
    .poll(async () => {
      await page.clock.runFor(0);
      return sheet.getByRole('alert').textContent();
    }, 'Saving again while storage still fails says so again.')
    .toBe("Couldn't save");
  await expectFailureInSight(page);
  await expect(
    sheet.getByRole('textbox', { name: 'Dungeness kept' })
  ).toHaveValue('4');
  await expect(
    sheet.getByRole('textbox', { name: 'Dungeness released' })
  ).toHaveValue('2');
  await failStorage(page, null);
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: null }
  ]);
  await closeSheet(page, 'Discard');
  await expect(toastOf(page)).toContainText('Pot 1 collected');
  await expectExpiresAfter(page, 8000);
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: null }
  ]);
});

test('a catch Save that stops on an unexpected storage error leaves its Collect Undo live, and Undo puts that gear back in the water', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');

  await injectStorageFaults(page);
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await collectInSheet(page, 'Pot 1');
  await sheet.getByRole('textbox', { name: 'Dungeness kept' }).fill('4');
  await failStorage(page, 'defect');
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await failStorage(page, null);
  await closeSheet(page, 'Discard');
  await expect(toastOf(page)).toContainText('Pot 1 collected');
  await expect(
    undoOf(page),
    'A Save that ended without storing must not keep blocking Undo.'
  ).not.toHaveAttribute('aria-disabled', 'true');
  await undoOf(page).click();
  await expect(toastOf(page)).toContainText('Pot 1 back in the water');
  expect(await storedCollections(page)).toEqual([
    { collected: false, catch: null }
  ]);
});

test('a catch Save that stops on an unexpected storage error says so in the sheet and stores nothing, and Save again stores that catch, which retires its Collect Undo', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const save = sheet.getByRole('button', { name: 'Save catch', exact: true });
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));

  await injectStorageFaults(page);
  await openWithPausedClock(page);
  await dropPot(page, 'Pot 1');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await collectInSheet(page, 'Pot 1');
  await sheet.getByRole('textbox', { name: 'Dungeness kept' }).fill('4');
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Dungeness released' }).fill('2');
  await failStorage(page, 'defect');
  await save.click();
  await expect
    .poll(
      async () => {
        await page.clock.runFor(0);
        return sheet.getByRole('alert').textContent();
      },
      {
        message: 'A Save that ended without storing must say so in the sheet.'
      }
    )
    .toBe("Couldn't save");
  await expectFailureInSight(page);
  await expect(
    save,
    'A Save that ended without storing must leave Save usable.'
  ).not.toHaveAttribute('aria-disabled', 'true');
  await expect(
    sheet.getByRole('textbox', { name: 'Dungeness kept' })
  ).toHaveValue('4');
  await expect(
    sheet.getByRole('textbox', { name: 'Dungeness released' })
  ).toHaveValue('2');
  await expect(toastOf(page)).toContainText('Pot 1 collected');
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: null }
  ]);
  expect(
    errors,
    'The handled storage error must not reach the page as an unhandled error.'
  ).toEqual([]);

  await failStorage(page, null);
  await save.click();
  await expect
    .poll(async () => {
      await page.clock.runFor(0);
      return sheet.count();
    })
    .toBe(0);
  await expect(toastOf(page)).toHaveText('Catch saved');
  await expect(
    undoOf(page),
    'The saved catch retires its Collect Undo.'
  ).toHaveCount(0);
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: crabs(4, 2) }
  ]);
  await page.reload();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: /^Collected \d+$/ }).click();
  await collectedRow(page, 'Pot 1').click();
  await expect(
    sheet.getByRole('textbox', { name: 'Dungeness kept' })
  ).toHaveValue('4');
  await expect(
    sheet.getByRole('textbox', { name: 'Dungeness released' })
  ).toHaveValue('2');
  expect(errors).toEqual([]);
});

test('a toast never hides the end of the Gear list: its last row scrolls clear when focused and opens while the toast shows', async ({
  page
}) => {
  await openWithPausedClock(page);
  for (let number = 1; number <= 10; number += 1) {
    await dropPot(page, `Pot ${String(number)}`);
  }
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const list = page.getByRole('main');
  const lastRow = list.getByRole('button').last();
  const edgesOf = async (target: Locator) => {
    const box = await target.boundingBox();
    expect(box).not.toBeNull();
    return { top: box?.y ?? 0, bottom: (box?.y ?? 0) + (box?.height ?? 0) };
  };

  await list.evaluate((main) => {
    main.scrollTop = main.scrollHeight;
  });
  const under =
    (await edgesOf(lastRow)).bottom - (await edgesOf(toastOf(page))).bottom;
  await list.evaluate((main, by) => {
    main.scrollBy(0, by);
  }, under);
  expect(
    (await edgesOf(lastRow)).bottom,
    'the last row starts under the toast'
  ).toBeGreaterThan((await edgesOf(toastOf(page))).top);
  await lastRow.focus();
  await expect(lastRow).toBeInViewport({ ratio: 1 });
  await expect(lastRow).toBeFocused();
  expect(
    (await edgesOf(lastRow)).bottom,
    'focus scrolls the row clear of the toast'
  ).toBeLessThanOrEqual((await edgesOf(toastOf(page))).top);

  await lastRow.click({ timeout: 5000 });
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(toastOf(page)).toContainText('Pot 10 dropped');
});

test('the Gear list keeps where I scrolled it while I visit Map and Past trips, by tap or by keyboard', async ({
  page
}) => {
  await openWithPausedClock(page);
  for (let number = 1; number <= 10; number += 1) {
    await dropPot(page, `Pot ${String(number)}`);
  }
  const screenTab = (name: string) =>
    page.getByRole('tab', { name, exact: true });
  const main = page.getByRole('main');
  const scrolled = () => main.evaluate((element) => element.scrollTop);
  await screenTab('Gear').click();
  await main.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  const bottom = await scrolled();
  expect(bottom).toBeGreaterThan(0);

  await screenTab('Map').click();
  await expect(page.getByRole('tabpanel', { name: 'Map' })).toBeVisible();
  expect(await scrolled()).toBe(0);
  await screenTab('Gear').click();
  await expect(page.getByRole('tabpanel', { name: 'Gear' })).toBeVisible();
  expect(await scrolled()).toBe(bottom);

  await screenTab('Gear').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('tabpanel', { name: 'Past trips' })
  ).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');
  await expect(page.getByRole('tabpanel', { name: 'Gear' })).toBeVisible();
  expect(await scrolled()).toBe(bottom);
});

const openNewerStorageVersion = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((opened, failed) => {
        const request = indexedDB.open('krab', 3);
        request.onsuccess = () => {
          request.result.close();
          opened();
        };
        request.onerror = () => {
          failed(new Error('could not open krab at version 3'));
        };
      })
  );

const deleteStorage = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((deleted, failed) => {
        const request = indexedDB.deleteDatabase('krab');
        request.onsuccess = () => {
          deleted();
        };
        request.onerror = () => {
          failed(new Error('could not delete krab'));
        };
      })
  );

const recovery = (page: Page) =>
  page.getByRole('region', { name: 'Unsaved drops' });

test('closing the unsaved drop review keeps Retry until the original drop saves', async ({
  page
}) => {
  const failedSave = recovery(page);
  const retry = failedSave.getByRole('button', { name: 'Retry' });
  const review = failedSave.getByRole('button', { name: 'Review' });
  const ask = page.getByRole('alertdialog', { name: 'Unsaved drop' });

  await openWithPausedClock(page);
  await openNewerStorageVersion(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await shownOnceStored(page, failedSave);
  await page.clock.runFor(60_000);
  await expect(retry).toBeVisible();
  await review.click();
  await expect(
    ask.getByRole('button', { name: 'Keep for retry' })
  ).toBeFocused();
  await expect(ask).toContainText('No position');
  await expect(ask).not.toContainText('Reloading loses this drop');
  await page.keyboard.press('Escape');
  await expect(review).toBeFocused();
  await expect(retry).toBeVisible();
  await review.click();
  await ask.getByRole('button', { name: 'Keep for retry' }).click();
  await expect(review).toBeFocused();
  await deleteStorage(page);
  await retry.click();
  await expect
    .poll(async () => {
      await page.clock.runFor(0);
      return toastOf(page).filter({ hasText: 'Pot 1 dropped' }).count();
    })
    .toBe(1);

  await page.reload();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const rows = page.getByRole('main').getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Pot 1');
});

test('a drop that stops on an unexpected storage error offers Retry with Drop usable again, a Retry that stops the same way says so again, and Retry saves the drop once storage works', async ({
  page
}) => {
  const drop = page.getByRole('button', { name: 'Drop pot' });
  const failedSave = recovery(page);
  const retry = failedSave.getByRole('button', { name: 'Retry' });
  const saved = toastOf(page).filter({ hasText: 'Pot 1 dropped' });
  const shownAfterStorageSettles = async (toast: Locator) => {
    await expect
      .poll(async () => {
        await page.clock.runFor(0);
        return toast.count();
      })
      .toBe(1);
  };
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));

  await injectStorageFaults(page);
  await openWithPausedClock(page);
  await failStorage(page, 'defect');
  await drop.click();
  await shownAfterStorageSettles(failedSave);
  await drop.click({ trial: true });

  await retry.click();
  await shownAfterStorageSettles(
    toastOf(page).filter({ hasText: "Couldn't save Pot" })
  );
  await expect(retry).toBeEnabled();
  await dismissOf(page).tap();
  await expect(toastOf(page)).toBeHidden();
  await expect(retry).toBeEnabled();
  expect(await storedDrops(page)).toBe(0);

  await failStorage(page, null);
  await retry.click();
  await shownAfterStorageSettles(saved);
  expect(await storedDrops(page)).toBe(1);
  expect(
    errors,
    'The handled storage error must not reach the page as an unhandled error.'
  ).toEqual([]);
});

const FIRST_FIX = { latitude: 10.5, longitude: -150.25 };
const SECOND_FIX = { latitude: 10.501, longitude: -150.25 };

const shownOnceStored = async (page: Page, toast: Locator) => {
  await expect
    .poll(async () => {
      await page.clock.runFor(0);
      return toast.count();
    })
    .toBe(1);
  await page.mouse.move(0, 0);
};

const openWithHeldFixesAndFaults = async (page: Page) => {
  await page.context().grantPermissions(['geolocation']);
  await injectStorageFaults(page);
  await holdFixes(page);
  await openWithPausedClock(page);
  await deliverFix(page, FIRST_FIX, PAUSED);
};

test("a failed drop's Retry stays visible during a later drop's toast, and Retry saves it once at its own tap time and position", async ({
  page
}) => {
  const failedSave = recovery(page);
  await openWithHeldFixesAndFaults(page);

  await failStorage(page, 'writes');
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await shownOnceStored(page, failedSave);

  await failStorage(page, null);
  await page.clock.runFor(2000);
  await deliverFix(page, SECOND_FIX, new Date(PAUSED.getTime() + 2000));
  await page
    .getByRole('radiogroup', { name: 'Gear to drop' })
    .getByText('Net', { exact: true })
    .click();
  await page.getByRole('button', { name: 'Drop net' }).click();
  await shownOnceStored(
    page,
    toastOf(page).filter({ hasText: 'Net 1 dropped' })
  );
  await expect(failedSave).toContainText('1 unsaved');
  await expect(failedSave).toContainText('Pot');

  await page.clock.runFor(8000);
  await failedSave.getByRole('button', { name: 'Retry' }).click();
  await shownOnceStored(
    page,
    toastOf(page).filter({ hasText: 'Pot 1 dropped' })
  );

  const placements = await storedPlacements(page);
  expect(placements).toHaveLength(2);
  expect(placements).toContainEqual({
    kind: 'pot',
    placedAt: PAUSED.getTime(),
    lat: FIRST_FIX.latitude
  });
  expect(placements).toContainEqual({
    kind: 'net',
    placedAt: PAUSED.getTime() + 2000,
    lat: SECOND_FIX.latitude
  });
});

test('two failed drops share one Retry that saves the oldest, then offers the other', async ({
  page
}) => {
  const failedSave = (text: string) => recovery(page).filter({ hasText: text });
  await openWithHeldFixesAndFaults(page);

  await failStorage(page, 'writes');
  const dropPot = page.getByRole('button', { name: 'Drop pot' });
  await dropPot.click();
  await shownOnceStored(page, failedSave('1 unsaved'));
  await page.clock.runFor(1000);
  await dropPot.click();
  await shownOnceStored(page, failedSave('2 unsaved'));

  await failStorage(page, null);
  await failedSave('2 unsaved').getByRole('button', { name: 'Retry' }).focus();
  await page.keyboard.press('Enter');
  await shownOnceStored(
    page,
    toastOf(page).filter({ hasText: 'Pot 1 dropped' })
  );
  expect(await storedPlacements(page)).toEqual([
    { kind: 'pot', placedAt: PAUSED.getTime(), lat: FIRST_FIX.latitude }
  ]);

  await page.clock.runFor(8000);
  await expect(failedSave('1 unsaved')).toBeVisible();
  await failedSave('1 unsaved').getByRole('button', { name: 'Review' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Unsaved drop' });
  await expect(ask).toContainText('10.50000° N, 150.25000° W');
  await expect(ask).toContainText(/:00:01/);
  await ask.getByRole('button', { name: 'Discard drop' }).click();
  await expect(ask).toBeHidden();
  await expect(recovery(page)).toBeHidden();
  await expect(dropPot).toBeFocused();
  await expect(toastOf(page)).toBeHidden();
  expect(await storedDrops(page)).toBe(1);
});

test('explicitly discarding an unsaved drop when ending the trip retires Retry so it never saves into the next trip, and the Trip ended notice expires after exactly 4 seconds', async ({
  page
}) => {
  const failedSave = recovery(page);
  await openWithHeldFixesAndFaults(page);
  const dropPot = page.getByRole('button', { name: 'Drop pot' });
  await dropPot.click();
  await shownOnceStored(
    page,
    toastOf(page).filter({ hasText: 'Pot 1 dropped' })
  );
  await page.clock.runFor(8000);

  await failStorage(page, 'writes');
  await dropPot.click();
  await shownOnceStored(page, failedSave);
  await failStorage(page, null);

  const confirmation = page.getByRole('alertdialog', { name: 'End trip?' });
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'End trip' }).click();
  await expect(confirmation).toContainText('1 unsaved drop');
  await expect(confirmation).toContainText('10.50000° N, 150.25000° W');
  await expect(confirmation).toContainText('Keep going to retry');
  await expect(
    confirmation.getByRole('button', { name: 'End trip', exact: true })
  ).toHaveCount(0);
  const discard = confirmation.getByRole('button', {
    name: 'Discard and end trip'
  });
  await holdStorage(page);
  await discard.click();
  await expect(
    confirmation.getByRole('button', { name: 'Keep trip going' })
  ).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await expect(confirmation).toBeVisible();
  await expect(failedSave).toBeHidden();
  await releaseStorage(page);
  await expect(confirmation).toBeHidden();
  const tripEndedNotice = toastOf(page).filter({ hasText: 'Trip ended' });
  await shownOnceStored(page, tripEndedNotice);
  await page.clock.runFor(3999);
  await expect(tripEndedNotice).toBeVisible();
  await page.clock.runFor(1);
  await expect(toastOf(page)).toHaveCount(0);
  await expect(failedSave).toBeHidden();
  expect(await storedPlacements(page)).toEqual([
    { kind: 'pot', placedAt: PAUSED.getTime(), lat: FIRST_FIX.latitude }
  ]);
});

test("End trip waits while a failed drop's Retry is saving, so the retried drop stays in its trip", async ({
  page
}) => {
  const failedSave = recovery(page);
  await openWithHeldFixesAndFaults(page);
  const dropPot = page.getByRole('button', { name: 'Drop pot' });
  await dropPot.click();
  await shownOnceStored(
    page,
    toastOf(page).filter({ hasText: 'Pot 1 dropped' })
  );
  await page.clock.runFor(8000);

  await failStorage(page, 'writes');
  await dropPot.click();
  await shownOnceStored(page, failedSave);
  await failStorage(page, null);

  const confirmation = page.getByRole('alertdialog', { name: 'End trip?' });
  const end = page.getByRole('main').getByRole('button', { name: 'End trip' });
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await end.click();
  await expect(
    confirmation.getByRole('button', { name: 'Keep trip going' })
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(end).toBeFocused();

  await holdStorage(page);
  const retry = failedSave.getByRole('button', { name: 'Retry' });
  await retry.click();
  await expect(failedSave).toContainText('Retrying');
  await expect(retry).toBeDisabled();
  await expect(
    failedSave.getByRole('button', { name: 'Review' })
  ).toBeDisabled();
  await expect(end).toBeDisabled();
  await expect(confirmation).toBeHidden();
  await expect(page.getByRole('main')).toContainText('1 in the water');
  await releaseStorage(page);
  await shownOnceStored(
    page,
    toastOf(page).filter({ hasText: 'Pot 2 dropped' })
  );
  await expect(failedSave).toBeHidden();
  expect(await storedDrops(page)).toBe(2);

  await end.click();
  await expect(confirmation).toContainText('2 uncollected');
  await confirmation
    .getByRole('button', { name: 'End trip', exact: true })
    .click();
  await expect(toastOf(page)).toContainText('Trip ended');
});

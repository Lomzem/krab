import type { Locator, Page } from '@playwright/test';
import { animationsSettled } from './settled';
import {
  crabs,
  expect,
  holdStorage,
  positionReady,
  releaseStorage,
  storedBaits,
  storedCollections,
  storedDrops,
  test,
  toastOf,
  withoutTabUpdates
} from './fixtures';
import {
  expectAccessibleInBothThemes,
  expectFocusTrapped,
  expectOnlyConfirmation
} from './accessibility';
import { failStorage, injectStorageFaults } from './storage-faults';
import { deliverFix, holdFixes, letFixAge } from './held-geolocation';
import { MADE_UP_SEA } from '../playwright.config';

const gearRow = (page: Page, name: string | RegExp) =>
  page.getByRole('main').getByRole('button').filter({ hasText: name });

const springing = (element: Element) =>
  element
    .getAnimations()
    .some(
      (animation) =>
        animation.timeline === document.timeline &&
        animation.playState === 'running'
    );

const focusIsInside = (dialog: Locator) =>
  dialog.evaluate((element) => element.contains(document.activeElement));

test('a gear sheet with unsaved changes asks before a backdrop tap, Close, Escape, Back, Show on map, Delete drop or Undo collect discard them', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const label = sheet.getByLabel('Label');
  const unsaved = page.getByRole('alertdialog', { name: 'Unsaved changes' });
  const keepEditing = unsaved.getByRole('button', { name: 'Keep editing' });
  const discard = unsaved.getByRole('button', { name: 'Discard changes' });
  const save = sheet.getByRole('button', { name: 'Save' });
  const tapBackdrop = () => page.mouse.click(200, 12);
  const settle = () =>
    page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  for (const name of ['Pot 1', 'Pot 2']) {
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText(`${name} dropped`);
  }
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const pot1 = gearRow(page, 'Pot 1');

  await pot1.click();
  await tapBackdrop();
  await expect(sheet).toBeHidden();
  await expect(pot1).toBeFocused();
  await pot1.click();
  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(pot1).toBeFocused();

  await pot1.click();
  await label.fill('red float');
  await tapBackdrop();
  await expect(keepEditing).toBeFocused();
  await keepEditing.click();
  await expect(unsaved).toBeHidden();
  await expect(label).toBeFocused();
  await expect(label).toHaveValue('red float');

  const savePoint = await pressPoint(page, save);
  await label.focus();
  await page.keyboard.press('Escape');
  await expect(keepEditing).toBeFocused();
  await expectOnlyConfirmation(page, 'Unsaved changes');
  await expectFocusTrapped(page, unsaved);
  await discard.hover();
  await page.mouse.down();
  await page.mouse.move(200, 12);
  await page.mouse.up();
  await settle();
  await expect(unsaved).toBeVisible();
  await page.touchscreen.tap(savePoint.x, savePoint.y);
  await expect(unsaved).toBeHidden();
  await expect(sheet).toBeVisible();
  await expect(label).toBeFocused();
  await expect(label).toHaveValue('red float');

  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(keepEditing).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(unsaved).toBeHidden();
  await expect(save).toBeVisible();

  await page.goBack();
  await expect(keepEditing).toBeFocused();
  await page.goBack();
  await expect(unsaved).toBeHidden();
  await expect(label).toHaveValue('red float');

  await holdStorage(page);
  await save.click();
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await tapBackdrop();
  await settle();
  await expect(save).toBeVisible();
  await expect(unsaved).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await releaseStorage(page);
  await expect(pot1).toContainText('red float');
  await pot1.click();
  await expect(label).toHaveValue('red float');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  const deleteDrop = sheet.getByRole('button', { name: 'Delete drop' });
  const undoCollect = sheet.getByRole('button', { name: 'Undo collect' });
  await gearRow(page, 'Pot 2').click();
  await label.fill('spare');
  await holdStorage(page);
  const collect = sheet.getByRole('button', { name: 'Collect', exact: true });
  await collect.click();
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await expect(collect).toHaveAttribute('aria-busy', 'true');
  await expect(save).not.toHaveAttribute('aria-busy');
  await page.keyboard.press('Escape');
  await settle();
  await expect(sheet).toBeVisible();
  await expect(unsaved).toBeHidden();
  await releaseStorage(page);
  await expect(keepEditing).toBeFocused();
  await keepEditing.click();

  await undoCollect.click();
  await expect(keepEditing).toBeFocused();
  await keepEditing.click();
  await expect(undoCollect).toBeFocused();
  await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeVisible();
  await undoCollect.click();
  await discard.click();
  await expect(
    sheet.getByRole('button', { name: 'Collect', exact: true })
  ).toBeFocused();
  await expect(label).toHaveValue('');

  await label.fill('spare');
  await deleteDrop.click();
  await expect(keepEditing).toBeFocused();
  await keepEditing.click();
  await expect(label).toHaveValue('spare');
  await expect(gearRow(page, 'Pot 2')).toHaveCount(1);
  await deleteDrop.click();
  await discard.click();
  await expect(sheet).toBeHidden();
  await expect(toastOf(page)).toContainText('Pot 2 deleted');
  await expect(
    toastOf(page).getByRole('button', { name: 'Undo' })
  ).toBeVisible();

  await pot1.click();

  await label.fill('blue float');
  await sheet.getByRole('button', { name: 'Show on map' }).click();
  await expect(keepEditing).toBeFocused();
  await discard.click();
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole('main').getByRole('button', { name: /^Pot 1/ })
  ).toBeFocused();

  await page.goBack();
  await expect(page).toHaveURL('about:blank');
});

test('browser Back during a pending Save closes the gear sheet at once and keeps Krab open, the edit is stored, and the next Back leaves Krab', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const label = sheet.getByLabel('Label');
  const save = sheet.getByRole('button', { name: 'Save' });

  await page.goto('data:text/html,<title>Before Krab</title>');
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const pot1 = gearRow(page, 'Pot 1');
  await pot1.click();
  await label.fill('red float');

  await holdStorage(page);
  await save.click();
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole('heading', { name: 'Gear', level: 1 })
  ).toBeVisible();

  await releaseStorage(page);
  await expect(pot1).toContainText('red float');
  await page.reload();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await expect(pot1).toContainText('red float');

  await page.goBack();
  await expect(page).toHaveTitle('Before Krab');
});

test('on a 640 by 320 screen, the second press of a double press on Show on map over unsaved changes leaves Discard changes asking, while a later press there discards and opens Map', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const label = sheet.getByLabel('Label');
  const showOnMap = sheet.getByRole('button', { name: 'Show on map' });
  const unsaved = page.getByRole('alertdialog', { name: 'Unsaved changes' });
  const discard = unsaved.getByRole('button', { name: 'Discard changes' });
  const mapTab = page
    .getByRole('tablist', { name: 'Screens' })
    .getByRole('tab', { name: 'Map', exact: true });
  const bounds = (control: Locator) =>
    control.evaluate((button) => {
      const { left, right, top, height } = button.getBoundingClientRect();
      return { left, right, y: top + height / 2 };
    });
  const showOnMapUnder = async (y: number) => {
    await expect(sheet).toBeInViewport({ ratio: 1 });
    await showOnMap.evaluate((button, target) => {
      let area = button.parentElement;
      while (area && area.scrollHeight <= area.clientHeight)
        area = area.parentElement;
      const box = button.getBoundingClientRect();
      if (area) area.scrollTop += box.top + box.height / 2 - target;
    }, y);
    await animationsSettled(page);
  };
  const editPot1 = async () => {
    await gearRow(page, 'Pot 1').click();
    await label.fill('blue float');
  };

  await page.setViewportSize({ width: 640, height: 320 });
  await page.clock.install({ time: new Date('2031-03-04T05:00:00Z') });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.clock.pauseAt(new Date('2031-03-04T06:00:00Z'));
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await editPot1();
  await showOnMap.focus();
  await page.keyboard.press('Enter');
  const prompt = await bounds(discard);
  const { y } = prompt;
  await page.keyboard.press('Escape');
  await expect(unsaved).toBeHidden();

  for (const input of ['touch', 'mouse'] as const) {
    await showOnMapUnder(y);
    const shown = await bounds(showOnMap);
    const x =
      (Math.max(prompt.left, shown.left) +
        Math.min(prompt.right, shown.right)) /
      2;
    const hits = (control: Locator) =>
      control.evaluate(
        (button, point) =>
          button.contains(document.elementFromPoint(point.x, point.y)),
        { x, y }
      );
    expect(await hits(showOnMap)).toBe(true);
    await press(page, input, x, y, 1);
    await expect(discard).toBeVisible();
    expect(await hits(discard)).toBe(true);
    await press(page, input, x, y, 2);
    await page.clock.runFor(0);
    await expect(discard).toBeVisible();
    await expect(label).toHaveValue('blue float');
    await expect(mapTab).toHaveAttribute('aria-selected', 'false');

    await page.clock.runFor(500);
    await press(page, input, x, y, 1);
    await expect(unsaved).toBeHidden();
    await expect(sheet).toBeHidden();
    await expect(mapTab).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('tab', { name: 'Gear', exact: true }).click();
    await expect(gearRow(page, 'Pot 1')).not.toContainText('blue float');
    if (input === 'touch') await editPot1();
  }
});

test('scrolling the sheet viewport to its top snap closes a gear sheet with no changes, and springs it back with no ask while it has unsaved changes', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const label = sheet.getByLabel('Label');
  const host = page.locator('[data-slot="drawer-viewport"]');
  const atRest = () => expect.poll(() => sheet.evaluate(springing)).toBe(false);
  const sheetTop = () =>
    sheet.evaluate((element) =>
      Math.round(element.getBoundingClientRect().top)
    );
  const swipeDown = async () => {
    await atRest();
    return host.evaluate(async (element) => {
      const content = element.querySelector('[role="dialog"]');
      const tops: number[] = [];
      element.scrollTo({ top: 0 });
      for (let frame = 0; frame < 120 && content?.isConnected; frame++) {
        await new Promise(requestAnimationFrame);
        tops.push(Math.round(content.getBoundingClientRect().top));
      }
      return tops;
    });
  };

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const pot1 = gearRow(page, 'Pot 1');

  await pot1.click();
  await swipeDown();
  await expect(sheet).toBeHidden();
  await expect(pot1).toBeFocused();

  await pot1.click();
  await label.fill('red float');
  await atRest();
  const top = await sheetTop();
  const tops = await swipeDown();
  await atRest();
  await expect(sheet).toBeVisible();
  expect(await sheetTop()).toBe(top);
  const lowest = Math.max(...tops);
  expect(lowest).toBeGreaterThan(top);
  const springBack = tops.slice(tops.indexOf(lowest));
  expect(springBack.some((at) => at > top && at < lowest)).toBe(true);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(label).toHaveValue('red float');

  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(pot1).toContainText('red float');
  await page.goBack();
  await expect(page).toHaveURL('about:blank');
});

const followsMouseDrag = async ({ page }: { page: Page }) => {
  const sheet = page.getByRole('dialog');
  const sheetTop = () =>
    sheet.evaluate((element) =>
      Math.round(element.getBoundingClientRect().top)
    );

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await gearRow(page, 'Pot 1').click();
  await expect.poll(() => sheet.evaluate(springing)).toBe(false);
  const top = await sheetTop();
  const box = await sheet.getByRole('heading', { name: 'Pot 1' }).boundingBox();
  expect(box).not.toBeNull();
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 60, { steps: 12 });
  await expect.poll(sheetTop).toBeGreaterThan(top + 30);
  await page.mouse.move(x, y, { steps: 12 });
  await page.mouse.up();

  await expect.poll(sheetTop).toBe(top);
  await expect(sheet).toBeVisible();
};

test.describe('with a mouse and no touch', () => {
  test.use({ hasTouch: false });

  test(
    'under reduced motion a gear sheet follows a mouse drag down, then rests where it was',
    followsMouseDrag
  );
});

test('when Delete drop over unsaved changes fails to store, the sheet stays open with focus back on Delete drop', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const deleteDrop = sheet.getByRole('button', { name: 'Delete drop' });

  await injectStorageFaults(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await gearRow(page, 'Pot 1').click();
  await sheet.getByLabel('Label').fill('red float');
  await failStorage(page, 'writes');

  await deleteDrop.focus();
  await page.keyboard.press('Enter');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();

  await expect(toastOf(page)).toContainText("Couldn't delete the drop");
  await expect(sheet).toBeVisible();
  await expect(deleteDrop).toBeFocused();
  expect(await storedDrops(page)).toBe(1);
});

test('deleting a drop right after closing another gear sheet returns focus to the Gear heading, not to the other gear', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await gearRow(page, 'Pot 2').click();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(gearRow(page, 'Pot 2')).toBeFocused();

  await gearRow(page, 'Pot 1').click();
  await sheet.getByRole('button', { name: 'Delete drop' }).dblclick();
  await expect(sheet).toBeHidden();
  await expect(toastOf(page)).toContainText('Pot 1 deleted');
  await expect(
    page.getByRole('heading', { name: 'Gear', level: 1 })
  ).toBeFocused();
});

test('while Drop again waits for a position, another gear can save its catch and regain focus but cannot repeat yet', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const paused = new Date('2031-03-04T06:00:00Z');

  await holdFixes(page);
  await letFixAge(page);
  await page.clock.install({ time: new Date('2031-03-04T05:00:00Z') });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(paused);
  await deliverFix(page, MADE_UP_SEA, paused);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await gearRow(page, 'Pot 1').click();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await page.clock.runFor(5001);
  await sheet.getByRole('button', { name: 'Drop pot again here' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Getting position' })
  ).toBeVisible();
  await page.clock.runFor(500);
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole('heading', { name: 'Waiting for position' })
  ).toBeFocused();

  await gearRow(page, 'Pot 2').click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  const repeat = sheet.getByRole('button', { name: /drop pot again here/i });
  await expect(repeat).toBeDisabled();
  const kept = sheet.getByRole('textbox', { name: 'Rock kept' });
  await kept.fill('3');
  await repeat.click({ force: true });
  await expect(kept).toHaveValue('3');
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(sheet).toBeHidden();
  const collected = page.getByRole('button', { name: 'Collected 2' });
  await expect(collected).toBeFocused();
  await collected.click();
  await expect(gearRow(page, 'Pot 2')).toContainText('3 Rock kept');
  await gearRow(page, 'Pot 2').click();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(gearRow(page, 'Pot 2')).toBeFocused();
  await deliverFix(page, MADE_UP_SEA, new Date(paused.getTime() + 5001));
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await gearRow(page, 'Pot 2').click();
  await repeat.click();
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
});

test('deleting a drop already deleted in another tab closes the sheet without an error and drops its row', async ({
  page,
  context
}) => {
  const sheet = page.getByRole('dialog');

  await withoutTabUpdates(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  for (const name of ['Pot 1', 'Pot 2']) {
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText(`${name} dropped`);
  }
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await gearRow(page, 'Pot 1').click();
  await expect(sheet.getByRole('heading', { name: 'Pot 1' })).toBeVisible();

  const other = await context.newPage();
  const otherSheet = other.getByRole('dialog');
  await other.goto('/');
  await other.getByRole('tab', { name: 'Gear', exact: true }).click();
  await gearRow(other, 'Pot 1').click();
  await otherSheet.getByRole('button', { name: 'Delete drop' }).dblclick();
  await expect(toastOf(other)).toContainText('Pot 1 deleted');
  await other.close();

  await sheet.getByRole('button', { name: 'Delete drop' }).dblclick();
  await expect(sheet).toBeHidden();
  const error = toastOf(page).filter({ hasText: "Couldn't" });
  expect(await error.count()).toBe(0);
  await expect(gearRow(page, 'Pot 1')).toHaveCount(0);
  await expect(gearRow(page, 'Pot 2')).toBeVisible();
});

for (const target of ['Pot 2', 'Pot 1']) {
  test(`a Save of ${target} in another tab refreshes this tab but keeps the open sheet's typed catch and label, and Save here never overwrites that tab's edit`, async ({
    page,
    context
  }) => {
    const sheet = page.getByRole('dialog');
    const kept = sheet.getByRole('textbox', { name: 'Dungeness kept' });
    const label = sheet.getByLabel('Label');

    await page.goto('/');
    await page.getByRole('button', { name: 'Turn on location' }).click();
    await positionReady(page);
    for (const name of ['Pot 1', 'Pot 2']) {
      await page.getByRole('button', { name: 'Drop pot' }).click();
      await expect(toastOf(page)).toContainText(`${name} dropped`);
    }
    await page.getByRole('tab', { name: 'Gear', exact: true }).click();
    await gearRow(page, 'Pot 1').click();
    await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await page.getByRole('button', { name: /^Collected \d+$/ }).click();
    await gearRow(page, 'Pot 1').click();
    await kept.fill('3');
    await sheet.getByRole('button', { name: 'Details' }).click();
    await label.fill('red float');

    const other = await context.newPage();
    await other.goto('/');
    await other.getByRole('tab', { name: 'Gear', exact: true }).click();
    if (target === 'Pot 1')
      await other.getByRole('button', { name: /^Collected \d+$/ }).click();
    await gearRow(other, target).click();
    if (target === 'Pot 1')
      await other
        .getByRole('dialog')
        .getByRole('button', { name: 'Details' })
        .click();
    await other.getByRole('dialog').getByLabel('Label').fill('blue buoy');
    await other
      .getByRole('dialog')
      .getByRole('button', {
        name: 'Save',
        exact: true
      })
      .click();
    await expect(gearRow(other, target)).toContainText('blue buoy');
    await other.close();

    await expect(gearRow(page, target)).toContainText('blue buoy');
    await expect(kept).toHaveValue('3');
    await expect(label).toHaveValue('red float');
    await page.keyboard.press('Escape');
    const unsaved = page.getByRole('alertdialog', { name: 'Unsaved changes' });
    await expect(
      unsaved.getByRole('button', { name: 'Discard changes' })
    ).toBeVisible();
    await unsaved.getByRole('button', { name: 'Keep editing' }).click();

    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
    if (target === 'Pot 1') {
      await expect(sheet.getByRole('alert')).toHaveText(
        "Couldn't save, drop changed"
      );
      await expect(
        sheet.getByRole('button', { name: 'Details blue buoy' })
      ).toBeVisible();
      await expect(kept).not.toHaveValue('3');
    } else {
      await expect(sheet).toBeHidden();
    }
    await page.reload();
    await page.getByRole('tab', { name: 'Gear', exact: true }).click();
    await page.getByRole('button', { name: /^Collected \d+$/ }).click();
    await expect(gearRow(page, target)).toContainText('blue buoy');
    await expect(gearRow(page, 'Pot 1')).toContainText(
      target === 'Pot 1' ? 'blue buoy' : 'red float'
    );
  });
}

test('while a sheet action is storing, the sheet ignores its other actions, and finishing after another gear opens leaves that sheet and its draft alone', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const heading = (name: string) => sheet.getByRole('heading', { name });
  const label = sheet.getByLabel('Label');
  const save = sheet.getByRole('button', { name: 'Save' });
  const done = sheet.getByRole('button', { name: 'Done' });
  const deleteDrop = sheet.getByRole('button', { name: 'Delete drop' });

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  for (const name of ['Pot 1', 'Pot 2']) {
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText(`${name} dropped`);
  }
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();

  await gearRow(page, 'Pot 2').click();
  await sheet.getByLabel('Depth').fill('86.5');
  await save.click();
  await expect(sheet).toBeHidden();
  await gearRow(page, 'Pot 1').click();
  await label.fill('red float');
  await holdStorage(page);
  await save.click();
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  for (const control of [
    label,
    sheet.getByLabel('Depth'),
    sheet.getByRole('radio', { name: 'Net' }),
    sheet.getByRole('combobox', { name: 'Bait' }),
    sheet.getByRole('button', { name: '86.5 ft' }),
    sheet.getByRole('button', { name: 'Add notes' })
  ])
    await expect(control).toBeDisabled();
  await expect(deleteDrop).toHaveAttribute('aria-disabled', 'true');
  await deleteDrop.click({ force: true });
  await releaseStorage(page);
  await expect(sheet).toBeHidden();
  await gearRow(page, 'Pot 1').click();
  await expect(heading('Pot 1')).toBeVisible();
  await expect(label).toHaveValue('red float');

  await holdStorage(page);
  await deleteDrop.click();
  await expect(done).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await gearRow(page, 'Pot 2').click();
  await expect(heading('Pot 2')).toBeVisible();
  await expect(done).not.toHaveAttribute('aria-disabled', 'true');
  await label.fill('blue buoy');
  await releaseStorage(page);

  await expect(toastOf(page)).toContainText('Pot 1 deleted');
  await expect(heading('Pot 2')).toBeVisible();
  await expect(label).toHaveValue('blue buoy');
});

type LastWrite = { lastWrite?: IDBTransaction };

const recordWrites = (page: Page) =>
  page.addInitScript(() => {
    const database = IDBDatabase.prototype;
    const begin = Reflect.get(database, 'transaction') as (
      this: IDBDatabase,
      ...args: unknown[]
    ) => IDBTransaction;
    Reflect.set(
      database,
      'transaction',
      function (this: IDBDatabase, ...args: unknown[]) {
        const tx = Reflect.apply(begin, this, args);
        if (tx.mode === 'readwrite') (window as LastWrite).lastWrite = tx;
        return tx;
      }
    );
  });

for (const { back, repeat, conflict } of [
  { back: true, repeat: false, conflict: false },
  { back: true, repeat: false, conflict: true },
  { back: true, repeat: true, conflict: true },
  { back: false, repeat: false, conflict: false },
  { back: false, repeat: false, conflict: true },
  { back: false, repeat: true, conflict: true }
]) {
  const action = repeat ? 'Save & drop pot again here' : 'Save catch';
  const when = back ? 'after Back' : 'with the sheet open';
  const outcome = conflict
    ? 'protects a newer catch from another tab'
    : 'retries offline';
  test(`a catch Save aborted ${when} keeps the correction and ${outcome} via ${action}`, async ({
    page,
    context
  }) => {
    const sheet = page.getByRole('dialog');
    const kept = sheet.getByRole('textbox', { name: 'Dungeness kept' });
    const save = sheet.getByRole('button', { name: 'Save catch', exact: true });
    const pot = gearRow(page, 'Pot 1');
    await recordWrites(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Turn on location' }).click();
    await positionReady(page);
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText('Pot 1 dropped');
    await page.getByRole('tab', { name: 'Gear', exact: true }).click();
    await pot.click();
    await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
    await kept.fill('1');
    await save.click();
    await page.getByRole('button', { name: /^Collected \d+$/ }).click();
    await expect(pot).toContainText('1 Dungeness kept');
    await pot.click();
    await kept.fill('2');
    await holdStorage(page);
    const attempt = sheet.getByRole('button', { name: action, exact: true });
    await attempt.focus();
    await page.keyboard.press('Enter');
    await expect(save).toBeDisabled();
    await expect(attempt).toBeFocused();
    await expect(attempt).toHaveAttribute('aria-busy', 'true');
    await expect(pot).toContainText('1 Dungeness kept');
    await expect(kept).toBeDisabled();
    for (const name of [
      'One more Dungeness kept',
      'One fewer Dungeness kept',
      'Nothing caught',
      'Clear catch'
    ]) {
      const button = sheet.getByRole('button', { name });
      await expect(button).toBeDisabled();
      await button.tap({ force: true });
      await expect(kept).toHaveValue('2');
    }
    if (back) {
      await page.goBack();
      await expect(sheet).toBeHidden();
    }
    await page.evaluate(() => (window as LastWrite).lastWrite?.abort());
    await releaseStorage(page);
    if (back) await expect(toastOf(page)).toContainText("Couldn't save Pot 1");
    else await expect(sheet.getByRole('alert')).toHaveText("Couldn't save");
    if (!back) await expect(attempt).not.toHaveAttribute('aria-busy');
    expect(await storedCollections(page)).toEqual([
      { collected: true, catch: crabs(1, 0) }
    ]);
    if (back) await pot.click();
    await expect(kept).toHaveValue('2');
    if (conflict) {
      const other = await context.newPage();
      await other.goto('/');
      await other.getByRole('tab', { name: 'Gear', exact: true }).click();
      await other.getByRole('button', { name: /^Collected \d+$/ }).click();
      await gearRow(other, 'Pot 1').click();
      await other.getByRole('textbox', { name: 'Dungeness kept' }).fill('7');
      await other
        .getByRole('button', { name: 'Save catch', exact: true })
        .click();
      await expect(gearRow(other, 'Pot 1')).toContainText('7 Dungeness kept');
      await other.close();
    } else await context.setOffline(true);
    const retry =
      back && !repeat
        ? sheet.getByRole('button', { name: 'Retry save' })
        : attempt;
    await retry.click();
    if (conflict) {
      await expect(sheet.getByRole('alert')).toContainText('drop changed');
      await expect(kept).toHaveValue('7');
      await expect(sheet.getByRole('button', { name: 'Done' })).toBeEnabled();
      await expect(retry).toBeHidden();
      await page.keyboard.press('Escape');
    }
    await expect(sheet).toBeHidden();
    const count = conflict ? 7 : 2;
    expect(await storedCollections(page)).toEqual([
      { collected: true, catch: crabs(count, 0) }
    ]);
    await pot.click();
    await expect(kept).toHaveValue(String(count));
    await expect(sheet.getByRole('button', { name: 'Done' })).toBeEnabled();
  });
}

for (const anotherSave of [false, true]) {
  const when = anotherSave
    ? 'while another sheet is saving'
    : 'with no other sheet open';
  test(`a Save that fails after Escape closed its sheet shows a message ${when}`, async ({
    page
  }) => {
    const sheet = page.getByRole('dialog');
    const save = sheet.getByRole('button', { name: 'Save' });

    await recordWrites(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Turn on location' }).click();
    await positionReady(page);
    for (const name of anotherSave ? ['Pot 1', 'Pot 2'] : ['Pot 1']) {
      await page.getByRole('button', { name: 'Drop pot' }).click();
      await expect(toastOf(page)).toContainText(`${name} dropped`);
    }
    await page.getByRole('tab', { name: 'Gear', exact: true }).click();

    await gearRow(page, 'Pot 1').click();
    await sheet.getByLabel('Label').fill('red float');
    await holdStorage(page);
    await save.click();
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    const firstWrite = await page.evaluateHandle(
      () => (window as LastWrite).lastWrite
    );
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();

    if (anotherSave) {
      await gearRow(page, 'Pot 2').click();
      await sheet.getByLabel('Label').fill('blue buoy');
      await save.click();
      await expect(save).toHaveAttribute('aria-disabled', 'true');
    }
    await firstWrite.evaluate((write) => write?.abort());
    await releaseStorage(page);
    await expect(sheet).toBeHidden();
    await expect(toastOf(page)).toContainText("Couldn't save Pot 1");
  });
}

test('on a 320 by 640 screen, tabbing from corrected Depth through Label and Bait after a refused Save shows all of Notes clear of the footer, and multiline notes save and reload intact', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: 'dark' });
  const sheet = page.getByRole('dialog');
  const depth = sheet.getByLabel('Depth');
  const notes = sheet.getByLabel('Notes', { exact: true });
  const written = 'First line.\nSecond line.\nThird line.';

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await gearRow(page, 'Pot 1').click();
  await sheet
    .getByLabel('Label')
    .fill(
      'Fictional northern float beside the long outer channel marker with orange rope'
    );
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  await bait.fill('Fictional bait');
  await expect(bait).toHaveValue('Fictional bait');
  await depth.fill('-2');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(depth).toBeFocused();
  await depth.fill('17.5');
  await expect(notes).toBeHidden();
  for (const field of [
    sheet.getByRole('radio', { name: 'Pot' }),
    sheet.getByLabel('Label'),
    bait,
    sheet.getByRole('button', { name: 'Clear bait' }),
    sheet.getByRole('button', { name: 'Add notes' })
  ]) {
    await page.keyboard.press('Tab');
    await expect(field).toBeFocused();
  }

  await page.keyboard.press('Enter');
  await expect(notes).toBeFocused();

  const outsideBody = () =>
    notes.evaluate((field) => {
      const body = field.closest('[data-slot="drawer-content"] > div');
      if (!body) return 'no body';
      const shown = body.getBoundingClientRect();
      const box = field.getBoundingClientRect();
      return box.top >= shown.top && box.bottom <= shown.bottom
        ? null
        : `Notes ${String(box.top)}..${String(box.bottom)} in body ${String(shown.top)}..${String(shown.bottom)}`;
    });
  await expect.poll(outsideBody).toBeNull();

  await notes.fill(written);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await page.reload();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await gearRow(page, 'Pot 1').click();
  await expect(notes).toHaveValue(written);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`on a 320 by 640 screen in ${colorScheme} mode, gear opened after scrolling another gear's sheet shows Collect at the top, from the Gear list and from a map group`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.emulateMedia({ colorScheme });
    const sheet = page.getByRole('dialog', { name: /^Pot \d$/ });
    const collect = sheet.getByRole('button', { name: 'Collect', exact: true });
    const collectHidden = () =>
      collect.evaluate((button) => {
        const body = button.closest('[data-slot="drawer-content"] > div > div');
        if (!body) return 'no body';
        const shown = body.getBoundingClientRect();
        const box = button.getBoundingClientRect();
        const centre = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2
        );
        const centreHit = button.contains(centre);
        return box.top >= Math.max(0, shown.top) &&
          box.bottom <= Math.min(innerHeight, shown.bottom) &&
          box.left >= Math.max(0, shown.left) &&
          box.right <= Math.min(innerWidth, shown.right) &&
          centreHit
          ? null
          : {
              collect: [box.left, box.top, box.right, box.bottom],
              body: [shown.left, shown.top, shown.right, shown.bottom],
              viewport: [innerWidth, innerHeight],
              centreHit
            };
      });

    await page.goto('/');
    await page.getByRole('button', { name: 'Turn on location' }).click();
    await positionReady(page);
    for (const name of ['Pot 1', 'Pot 2']) {
      await page.getByRole('button', { name: 'Drop pot' }).click();
      await expect(toastOf(page)).toContainText(`${name} dropped`);
    }
    await page.getByRole('button', { name: /^Filter/ }).click();
    const filter = page.getByRole('dialog', { name: 'Map filter' });
    await filter.getByRole('checkbox', { name: 'Collected gear' }).check();
    await filter.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('tab', { name: 'Gear', exact: true }).click();

    await gearRow(page, 'Pot 2').click();
    await sheet.getByRole('button', { name: 'Add notes' }).click();
    await sheet
      .getByLabel('Notes', { exact: true })
      .fill('Fictional note about the outer float');
    await sheet.getByRole('button', { name: 'Close' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Discard changes' })
      .click();
    await expect(sheet).toBeHidden();
    await gearRow(page, 'Pot 1').click();
    await expect(sheet.getByRole('heading', { name: 'Pot 1' })).toBeVisible();
    await expect.poll(collectHidden).toBeNull();
    expect(await focusIsInside(sheet)).toBe(true);

    await collect.click();
    await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeFocused();
    await sheet
      .getByRole('button', { name: /^One more / })
      .last()
      .click();
    await page.keyboard.press('Escape');
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Discard changes' })
      .click();
    await expect(sheet).toBeHidden();

    await page.getByRole('tab', { name: 'Map', exact: true }).click();
    await page
      .getByRole('region', { name: 'Map', exact: true })
      .getByRole('button', { name: /\+1 more/ })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Pot 2/ })
      .click();
    await expect(sheet.getByRole('heading', { name: 'Pot 2' })).toBeVisible();
    await expect.poll(collectHidden).toBeNull();
    await sheet.getByRole('button', { name: 'Add notes' }).click();
    await expect(sheet.getByLabel('Notes', { exact: true })).toHaveValue('');
  });
}

test('with the page zoomed up to 200% on 320 and 393 wide screens in both themes, the drop bar fits the width with whole, tappable Pot, Net and Drop controls of at least 44 px, and a zoomed Drop net stores one net', async ({
  page
}) => {
  const bar = page.getByRole('region', { name: 'Drop gear' });
  const kinds = bar.getByRole('radiogroup', { name: 'Gear to drop' });
  const dropButton = bar.getByRole('button', { name: /^Drop (pot|net)$/ });
  const zoomTo = (zoom: number) =>
    page.evaluate((value) => {
      document.documentElement.style.zoom = String(value);
    }, zoom);
  const misfits = (zoom: number) =>
    page.evaluate((scale) => {
      const width = document.documentElement.clientWidth;
      const found: string[] = [];
      if (document.documentElement.scrollWidth > width)
        found.push(`page ${String(document.documentElement.scrollWidth)} wide`);
      const bar = document.querySelector('[aria-label="Drop gear"]');
      const controls = [
        ...(bar?.querySelectorAll('label, button') ?? [])
      ] as HTMLElement[];
      for (const control of controls) {
        const name = control.textContent.trim();
        const box = control.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(control);
        const ink = range.getBoundingClientRect();
        if (box.left < 0 || box.right > width)
          found.push(`${name} ${String(box.left)}..${String(box.right)}`);
        if (ink.left < box.left || ink.right > box.right)
          found.push(`${name} content spills its box`);
        if (box.height / scale < 43.5 || box.width / scale < 43.5)
          found.push(`${name} smaller than 44 px`);
      }
      return found;
    }, zoom);

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  for (const [width, height] of [
    [320, 640],
    [393, 852]
  ] as const) {
    await page.setViewportSize({ width, height });
    await kinds.getByText('Pot', { exact: true }).click();
    await expect(dropButton).toHaveAccessibleName('Drop pot');
    const group = await kinds.boundingBox();
    const net = await kinds.getByText('Net', { exact: true }).boundingBox();
    expect(group).not.toBeNull();
    expect(net).not.toBeNull();
    expect((net?.y ?? 0) + (net?.height ?? 0)).toBeGreaterThanOrEqual(
      (group?.y ?? 0) + (group?.height ?? 0) - 5
    );
    await page.touchscreen.tap(
      (net?.x ?? 0) + (net?.width ?? 0) / 2,
      (net?.y ?? 0) + (net?.height ?? 0) - 6
    );
    await expect(dropButton).toHaveAccessibleName('Drop net');
  }
  await kinds.getByText('Pot', { exact: true }).click();
  const steps = [];
  for (const width of [320, 393])
    for (const colorScheme of ['light', 'dark'] as const)
      for (const zoom of [1, 1.25, 1.5, 1.75, 2])
        steps.push({ width, colorScheme, zoom });
  for (const { width, colorScheme, zoom } of steps) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 852 });
    await page.emulateMedia({ colorScheme });
    await zoomTo(zoom);
    await expect(kinds.getByText('Pot', { exact: true })).toBeVisible();
    expect(
      await misfits(zoom),
      `${String(width)} ${colorScheme} at ${String(zoom * 100)}%`
    ).toEqual([]);
    for (const control of [
      kinds.getByText('Pot', { exact: true }),
      kinds.getByText('Net', { exact: true }),
      dropButton
    ])
      await control.click({ trial: true });
  }

  await page.setViewportSize({ width: 320, height: 640 });
  await kinds.getByText('Net', { exact: true }).click();
  await expect(dropButton).toHaveAccessibleName('Drop net');
  await dropButton.click();
  await expect(toastOf(page)).toContainText('Net 1 dropped');
  await expect(dropButton).toHaveAccessibleName('Drop net');
  await page.reload();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await expect(gearRow(page, 'Net 1')).toHaveCount(1);
  await expect(gearRow(page, /Pot \d/)).toHaveCount(0);
});

type Input = 'mouse' | 'touch';

type Reached = Window & { reached?: number };

function countClicksBeneath() {
  const counted = window as Reached;
  counted.reached = 0;
  document.body.addEventListener('click', ({ target }) => {
    if (
      target instanceof Element &&
      target.closest(
        '[data-slot="drawer-viewport"], [data-slot="drawer-backdrop"], [role="dialog"], [role="alertdialog"]'
      )
    )
      return;
    counted.reached = (counted.reached ?? 0) + 1;
  });
}

function clicksBeneath() {
  return (window as Reached).reached ?? 0;
}

const press = async (
  page: Page,
  input: Input,
  x: number,
  y: number,
  count: 1 | 2
) => {
  if (input === 'touch') {
    await page.touchscreen.tap(x, y);
    return;
  }
  await page.mouse.move(x, y);
  await page.mouse.down({ clickCount: count });
  await page.mouse.up({ clickCount: count });
};

const sheetShownAfterTimers = async (page: Page) => {
  await page.clock.runFor(0);
  return page.getByRole('dialog').isVisible();
};

const pressToClose = async (page: Page, input: Input, x: number, y: number) => {
  await animationsSettled(page);
  await press(page, input, x, y, 1);
  await expect.poll(() => sheetShownAfterTimers(page)).toBe(false);
};

const pressPoint = async (page: Page, target: Locator) => {
  await animationsSettled(page);
  await target.click({ trial: true });
  const box = await target.boundingBox();
  expect(box, 'the control has a box').not.toBeNull();
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
  return { x, y };
};

const pressToCloseLate = async (page: Page, input: Input, ms: number) => {
  const save = page.getByRole('dialog').getByRole('button', { name: 'Save' });
  await holdStorage(page);
  const point = await pressPoint(page, save);
  await press(page, input, point.x, point.y, 1);
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await page.clock.runFor(ms);
  await releaseStorage(page);
  await expect.poll(() => sheetShownAfterTimers(page)).toBe(false);
  return point;
};

const pressTwice = async (page: Page, target: Locator, input: Input) => {
  const { x, y } = await pressPoint(page, target);
  await pressToClose(page, input, x, y);
  await press(page, input, x, y, 2);
  return { x, y };
};

const droppedAfterTimers = async (page: Page, name: string) => {
  await page.clock.runFor(0);
  return toastOf(page)
    .filter({ hasText: `${name} dropped` })
    .count();
};

const dropPausedPot = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect.poll(() => droppedAfterTimers(page, name)).toBe(1);
};

test.describe('with the clock paused', () => {
  test.use({ permissions: [] });

  for (const [width, height] of [
    [393, 852],
    [320, 640]
  ] as const)
    for (const colorScheme of ['light', 'dark'] as const)
      test(`on a ${String(width)} by ${String(height)} screen in ${colorScheme} mode, the second press of a double press that closes a sheet reaches nothing beneath it: Delete removes only its drop with Undo and leaves the tab and focus, Close and Save leave the sheet shut, while Enter, a tap elsewhere, a single click there at once, a tap there after a double tap's time and a repeated click there after a double click's time all work, and a second click held past a double click's time still reaches nothing beneath it, and when a Save's storage finishes late a press there is held back only for what is left of that time since the Save press, so it works at once after a long wait`, async ({
        page
      }) => {
        const sheet = page.getByRole('dialog');
        const tab = (name: string) =>
          page
            .getByRole('tablist', { name: 'Screens' })
            .getByRole('tab', { name, exact: true });
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme });
        await page.clock.install({ time: new Date('2031-03-04T05:00:00Z') });
        await page.goto('/');
        await page.evaluate(countClicksBeneath);
        const reached = () => page.evaluate(clicksBeneath);
        await page.getByRole('button', { name: 'Turn on location' }).click();
        await expect(
          page.getByRole('button', { name: 'Drop pot' })
        ).toBeVisible();
        await page.clock.pauseAt(new Date('2031-03-04T06:00:00Z'));
        await dropPausedPot(page, 'Pot 1');
        await dropPausedPot(page, 'Pot 2');
        await tab('Gear').click();

        await gearRow(page, 'Pot 1').click();
        let mark = await reached();
        const remove = sheet.getByRole('button', { name: 'Delete drop' });
        const box = await remove.boundingBox();
        expect(box?.x).toBe((await sheet.getByLabel('Depth').boundingBox())?.x);
        expect(box?.height).toBeGreaterThanOrEqual(44);
        await expect(remove).not.toHaveCSS(
          'background-color',
          'rgba(0, 0, 0, 0)'
        );
        await pressTwice(page, remove, 'mouse');
        await expect(toastOf(page)).toContainText('Pot 1 deleted');
        await expect(tab('Gear')).toHaveAttribute('aria-selected', 'true');
        await expect(
          page.getByRole('heading', { name: 'Gear', level: 1 })
        ).toBeFocused();
        await expect(gearRow(page, 'Pot 1')).toHaveCount(0);
        expect(await storedDrops(page)).toBe(1);
        expect(await reached()).toBe(mark);

        await gearRow(page, 'Pot 2').focus();
        await page.keyboard.press('Enter');
        await expect(
          sheet.getByRole('heading', { name: 'Pot 2' })
        ).toBeVisible();
        mark = await reached();
        await pressTwice(
          page,
          sheet.getByRole('button', { name: 'Close' }),
          'touch'
        );
        await expect(sheet).toBeHidden();
        await expect(gearRow(page, 'Pot 2')).toBeFocused();
        expect(await reached()).toBe(mark);

        await toastOf(page).getByRole('button', { name: 'Undo' }).tap();
        await expect(toastOf(page)).toContainText('Pot 1 restored');
        await expect(gearRow(page, 'Pot 1')).toHaveCount(1);
        expect(await storedDrops(page)).toBe(2);

        await gearRow(page, 'Pot 2').click();
        await sheet.getByLabel('Label').fill('blue buoy');
        mark = await reached();
        const saved = await pressTwice(
          page,
          sheet.getByRole('button', { name: 'Save' }),
          'touch'
        );
        await expect(sheet).toBeHidden();
        await expect(tab('Gear')).toHaveAttribute('aria-selected', 'true');
        await expect(gearRow(page, 'Pot 2')).toBeFocused();
        await expect(gearRow(page, 'Pot 2')).toContainText('blue buoy');
        expect(await storedDrops(page)).toBe(2);
        expect(await reached()).toBe(mark);

        await page.clock.runFor(350);
        mark = await reached();
        await press(page, 'touch', saved.x, saved.y, 1);
        await expect.poll(reached).toBeGreaterThan(mark);

        await tab('Gear').click();
        await gearRow(page, 'Pot 2').click();
        await pressToClose(page, 'mouse', saved.x, saved.y);
        mark = await reached();
        await press(page, 'mouse', saved.x, saved.y, 1);
        await expect.poll(reached).toBeGreaterThan(mark);

        await tab('Gear').click();
        await gearRow(page, 'Pot 2').click();
        await pressToClose(page, 'mouse', saved.x, saved.y);
        await page.clock.runFor(500);
        mark = await reached();
        await press(page, 'mouse', saved.x, saved.y, 2);
        await expect.poll(reached).toBeGreaterThan(mark);

        await tab('Gear').click();
        await gearRow(page, 'Pot 2').click();
        await pressToClose(page, 'mouse', saved.x, saved.y);
        mark = await reached();
        await page.mouse.down({ clickCount: 2 });
        await page.clock.runFor(500);
        await page.mouse.up({ clickCount: 2 });
        await page.clock.runFor(0);
        await expect(tab('Gear')).toHaveAttribute('aria-selected', 'true');
        expect(await reached()).toBe(mark);
        await expect(gearRow(page, 'Pot 2')).toBeFocused();
        await page.clock.runFor(500);
        mark = await reached();
        await press(page, 'mouse', saved.x, saved.y, 2);
        await expect.poll(reached).toBeGreaterThan(mark);

        const saveLate = async (input: Input, label: string, ms: number) => {
          await tab('Gear').click();
          await gearRow(page, 'Pot 2').click();
          await sheet.getByLabel('Label').fill(label);
          const point = await pressToCloseLate(page, input, ms);
          await expect(gearRow(page, 'Pot 2')).toContainText(label);
          await expect(gearRow(page, 'Pot 2')).toBeFocused();
          expect(await storedDrops(page)).toBe(2);
          return point;
        };

        const late = await saveLate('touch', 'late float', 1000);
        mark = await reached();
        await press(page, 'touch', late.x, late.y, 1);
        await expect.poll(reached).toBeGreaterThan(mark);

        const slowTap = await saveLate('touch', 'slow float', 200);
        mark = await reached();
        await press(page, 'touch', slowTap.x, slowTap.y, 1);
        await page.clock.runFor(0);
        await expect(tab('Gear')).toHaveAttribute('aria-selected', 'true');
        expect(await reached()).toBe(mark);
        await expect(gearRow(page, 'Pot 2')).toBeFocused();
        await page.clock.runFor(150);
        mark = await reached();
        await press(page, 'touch', slowTap.x, slowTap.y, 1);
        await expect.poll(reached).toBeGreaterThan(mark);

        const slowClick = await saveLate('mouse', 'slow buoy', 300);
        mark = await reached();
        await press(page, 'mouse', slowClick.x, slowClick.y, 2);
        await page.clock.runFor(0);
        await expect(tab('Gear')).toHaveAttribute('aria-selected', 'true');
        expect(await reached()).toBe(mark);
        await expect(gearRow(page, 'Pot 2')).toBeFocused();
        await page.clock.runFor(200);
        mark = await reached();
        await press(page, 'mouse', slowClick.x, slowClick.y, 2);
        await expect.poll(reached).toBeGreaterThan(mark);
      });
});

const CHROME_RING = {
  light: 'rgb(29, 78, 216)',
  dark: 'rgb(127, 176, 255)'
} as const;

const surroundingPaint = (control: Element) => {
  const paint: string[] = [];
  for (let node: Element | null = control; node; node = node.parentElement) {
    if (node !== control) {
      const style = getComputedStyle(node);
      paint.push(style.outlineStyle, style.outlineWidth, style.boxShadow);
    }
    for (const pseudo of ['::before', '::after']) {
      const style = getComputedStyle(node, pseudo);
      if (style.content !== 'none')
        paint.push(
          style.outlineStyle,
          style.outlineWidth,
          style.boxShadow,
          style.borderWidth
        );
    }
  }
  return paint;
};

const keyboardRing = async (page: Page, control: Locator) => {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  });
  const before = await control.evaluate(surroundingPaint);
  await control.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(control).toBeFocused();
  expect(
    await control.evaluate(surroundingPaint),
    'no extra focus ring on a parent or pseudo-element'
  ).toEqual(before);
  return control.evaluate((focused) => {
    const style = getComputedStyle(focused);
    return {
      style: style.outlineStyle,
      shadow: style.boxShadow,
      width: style.outlineWidth,
      offset: style.outlineOffset,
      color: style.outlineColor
    };
  });
};

const activeOptionText = (search: Locator) =>
  search.evaluate((input) => {
    const id = input.getAttribute('aria-activedescendant');
    const target = id ? document.getElementById(id) : null;
    return target?.getAttribute('role') === 'option'
      ? target.textContent.trim()
      : null;
  });

const controlsListbox = (search: Locator) =>
  search.evaluate((input) => {
    const id = input.getAttribute('aria-controls');
    const target = id ? document.getElementById(id) : null;
    return target?.getAttribute('role') === 'listbox';
  });

test('the Bait field filters saved choices and asks before Escape discards typed changes', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const sheet = page.getByRole('dialog');
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  const list = sheet.getByRole('listbox', { name: 'Bait' });
  const clear = sheet.getByRole('button', { name: 'Clear bait' });
  const notes = sheet.getByRole('button', { name: 'Add notes' });
  const save = sheet.getByRole('button', { name: 'Save' });
  const keepEditing = page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Keep editing' });
  const discard = page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' });
  const pot1 = gearRow(page, 'Pot 1');
  const pot2 = gearRow(page, 'Pot 2');
  const addBait = async (name: string) => {
    await bait.fill(name);
    await save.click();
    await expect(sheet).toBeHidden();
  };

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  for (const name of ['Pot 1', 'Pot 2']) {
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText(`${name} dropped`);
  }
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await pot1.click();
  await addBait('Fish heads');
  await pot2.click();
  await addBait('Squid');

  await pot1.click();
  await bait.focus();
  await expect(bait).toHaveValue('Fish heads');
  await expect(bait).toHaveAttribute('aria-expanded', 'true');
  await expect(list.getByRole('option')).toHaveText(['Squid']);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(pot1).toBeFocused();

  await pot1.click();
  await bait.focus();
  const listBox = await list.boundingBox();
  const inputBox = await bait.boundingBox();
  expect(listBox && inputBox).toBeTruthy();
  expect((inputBox?.y ?? 0) + (inputBox?.height ?? 0)).toBeLessThanOrEqual(
    listBox?.y ?? 0
  );
  expect(await controlsListbox(bait)).toBe(true);
  await page.keyboard.press('Tab');
  await expect(clear).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(notes).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(clear).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(bait).toBeFocused();
  await expectAccessibleInBothThemes(page);

  await page.mouse.move(0, 0);
  await bait.fill('i');
  await expect(list.getByRole('option')).toHaveText(['Squid', 'Fish heads']);
  expect(await controlsListbox(bait)).toBe(true);
  await expect.poll(() => activeOptionText(bait)).toBeNull();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => activeOptionText(bait)).toBe('Squid');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => activeOptionText(bait)).toBe('Fish heads');
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => activeOptionText(bait)).toBe('Squid');
  await expectAccessibleInBothThemes(page);

  await page.keyboard.press('Escape');
  await expect(keepEditing).toBeFocused();
  await keepEditing.click();
  await expect(bait).toBeFocused();
  await expect(bait).toHaveValue('i');

  await bait.fill('fish');
  await expect(list.getByRole('option')).toHaveText(['Fish heads']);
  await expect(bait).not.toHaveAttribute('aria-invalid');
  await page.keyboard.press('Escape');
  await expect(keepEditing).toBeFocused();
  await discard.click();
  await expect(sheet).toBeHidden();
  await expect(pot1).toBeFocused();
  expect(await storedBaits(page)).toEqual(['Fish heads', 'Squid']);
});

test('Close, Save, Depth, a kind choice and the bait controls show one 3 px focus ring 3 px out in both themes', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await gearRow(page, 'Pot 1').click();
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  await bait.fill('Fish heads');
  const controls = [
    sheet.getByRole('button', { name: 'Close' }),
    sheet.getByRole('button', { name: 'Save' }),
    sheet.getByLabel('Depth'),
    sheet.getByRole('radio', { name: 'Pot' }),
    bait,
    sheet.getByRole('button', { name: 'Clear bait' })
  ];
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const control of controls) {
      expect(await keyboardRing(page, control)).toEqual({
        style: 'solid',
        shadow: 'none',
        width: '3px',
        offset: '3px',
        color: CHROME_RING[colorScheme]
      });
    }
  }
});

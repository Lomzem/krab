import type { Page } from '@playwright/test';
import { deliverFix, holdFixes, letFixAge } from './held-geolocation';
import { animationsSettled } from './settled';
import {
  crabs,
  expect,
  holdStorage,
  positionReady,
  releaseStorage,
  seedTrips,
  storedBaits,
  storedCollections,
  tapsDuring,
  test,
  toastOf,
  withoutTabUpdates
} from './fixtures';
import {
  expectAccessibleInBothThemes,
  expectOnlyConfirmation
} from './accessibility';
import { failStorage, injectStorageFaults } from './storage-faults';

const gearTab = (page: Page) =>
  page.getByRole('tab', { name: 'Gear', exact: true });

const inWaterRow = (page: Page, name: string) =>
  page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: name })
    .filter({ hasText: 'in the water' });

const collectedToggle = (page: Page) =>
  page.getByRole('button', { name: /^Collected \d+$/ });

const collectedRow = (page: Page, name: string) =>
  page
    .getByRole('region', { name: 'Collected' })
    .getByRole('button')
    .filter({ hasText: name });

const countOf = (
  page: Page,
  name: `${'Dungeness' | 'Rock'} ${'kept' | 'released'}`
) => page.getByRole('dialog').getByRole('group', { name }).getByRole('status');

test('collecting keeps the sheet open for the catch, which stays a draft until Save and survives reload, and closing the sheet focuses Collected or its open row; Clear catch empties only the draft, and One fewer does nothing at not recorded or 0', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const step = (name: string) =>
    sheet.getByRole('button', { name, exact: true });
  const collections = () => storedCollections(page);

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await gearTab(page).click();

  const collectTaps = await tapsDuring(page, async () => {
    await inWaterRow(page, 'Pot 1').tap();
    await expect(
      sheet.getByRole('button', { name: 'Delete drop' })
    ).toBeVisible();
    await expectAccessibleInBothThemes(page);
    await sheet.getByRole('button', { name: 'Collect', exact: true }).tap();
    await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeFocused();
    await expect.poll(collections).toEqual([{ collected: true, catch: null }]);
  });
  expect(
    collectTaps,
    'taps to collect from the Gear list'
  ).toBeGreaterThanOrEqual(1);
  expect(collectTaps, 'taps to collect from the Gear list').toBeLessThanOrEqual(
    2
  );

  await expect(
    sheet.getByRole('button', { name: 'Collect', exact: true })
  ).toHaveCount(0);
  await expect(
    sheet.getByRole('button', { name: 'Undo collect' })
  ).toBeVisible();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: not recorded'
  );
  await expect(step('Done')).toBeVisible();
  await expect(sheet.getByText('Not recorded', { exact: true })).toBeVisible();
  await expectAccessibleInBothThemes(page);

  await step('One more Dungeness kept').click();
  await expect(step('Done')).toHaveCount(0);
  await expect(step('Save catch')).toBeVisible();
  await expect(sheet.getByText('1 kept · 0 released')).toBeInViewport({
    ratio: 1
  });
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
  await expect(collectedToggle(page)).toBeFocused();
  await expect(collectedRow(page, 'Pot 1')).toBeHidden();
  await collectedToggle(page).press('Enter');
  await collectedRow(page, 'Pot 1').click();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: not recorded'
  );

  await step('One more Dungeness kept').click();
  await step('One more Dungeness kept').click();
  await step('One more Dungeness kept').click();
  await step('One fewer Dungeness kept').click();
  await expect(step('One more Rock kept')).toBeVisible();
  await expect(step('One more Dungeness released')).toBeHidden();
  await step('Released').click();
  await step('One more Dungeness released').click();
  await step('One more Rock kept').click();
  await step('One more Rock kept').click();
  await step('One more Rock kept').click();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: 2'
  );
  await expect(countOf(page, 'Dungeness released')).toContainText(
    'Dungeness released: 1'
  );
  await expect(countOf(page, 'Rock kept')).toContainText('Rock kept: 3');
  await expect(countOf(page, 'Rock released')).toContainText(
    'Rock released: 0'
  );
  await expect(sheet.getByText('5 kept · 1 released')).toBeVisible();
  const save = step('Save catch');
  const ready = await save.boundingBox();
  await holdStorage(page);
  await save.click();
  await expect(save.getByText('Saving…')).toBeVisible();
  await expect(save).toBeFocused();
  expect(await save.boundingBox()).toEqual(ready);
  await releaseStorage(page);
  await expect(sheet).toBeHidden();
  await expect(collectedRow(page, 'Pot 1')).toBeFocused();
  await expect
    .poll(collections)
    .toEqual([{ collected: true, catch: crabs(2, 1, 3, 0) }]);

  await page.reload();
  await gearTab(page).click();
  await expect(collectedToggle(page)).toHaveAttribute('aria-expanded', 'false');
  await collectedToggle(page).click();
  await expect(collectedRow(page, 'Pot 1')).toContainText(
    '2 Dungeness kept, 1 Dungeness released, 3 Rock kept'
  );
  await expect(inWaterRow(page, 'Pot 1')).toHaveCount(0);

  await collectedRow(page, 'Pot 1').click();
  await step('Clear catch').click();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: not recorded'
  );
  await expect(countOf(page, 'Dungeness released')).toContainText(
    'Dungeness released: not recorded'
  );
  await expect(countOf(page, 'Rock kept')).toContainText(
    'Rock kept: not recorded'
  );
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
  await collectedRow(page, 'Pot 1').click();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: 2'
  );
  await expect(countOf(page, 'Dungeness released')).toContainText(
    'Dungeness released: 1'
  );
  await expect(countOf(page, 'Rock kept')).toContainText('Rock kept: 3');

  await step('Clear catch').click();
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(sheet).toBeHidden();
  await page.reload();
  await gearTab(page).click();
  await collectedToggle(page).click();
  await expect(collectedRow(page, 'Pot 1')).toContainText('Catch not recorded');

  await collectedRow(page, 'Pot 1').click();
  await step('Released').click();
  const fewerKept = step('One fewer Dungeness kept');
  await fewerKept.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(fewerKept).toBeFocused();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: not recorded'
  );
  await expect(countOf(page, 'Dungeness released')).toContainText(
    'Dungeness released: not recorded'
  );

  await sheet.getByRole('button', { name: 'Nothing caught' }).click();
  await fewerKept.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(fewerKept).toBeFocused();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: 0'
  );
  await expect(countOf(page, 'Dungeness released')).toContainText(
    'Dungeness released: 0'
  );
  await expect(countOf(page, 'Rock kept')).toContainText('Rock kept: 0');
  await expect(countOf(page, 'Rock released')).toContainText(
    'Rock released: 0'
  );
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(collectedRow(page, 'Pot 1')).toContainText('Nothing caught');
  await expect
    .poll(collections)
    .toEqual([{ collected: true, catch: crabs(0, 0) }]);
});

test('Drop again puts the same gear back with its details, and Undo collect in the sheet puts gear back in the water, where closing the sheet focuses it', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const dropAgain = sheet.getByRole('button', { name: /drop pot again here/i });
  const details = sheet.getByRole('button', { name: 'Details' });

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await gearTab(page).click();

  await inWaterRow(page, 'Pot 1').click();
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  await bait.fill('herring');
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  const rock = sheet.getByRole('textbox', { name: 'Rock kept' });
  await rock.fill('4');
  await expect(details).toHaveAttribute('aria-expanded', 'false');
  await expect(details).toContainText('herring');
  await expect(dropAgain).toHaveAccessibleDescription('herring');
  await details.click();
  await expect(bait).toHaveValue('herring');
  await bait.fill('squid');
  await expect(
    sheet.getByRole('button', { name: 'Save', exact: true })
  ).toBeVisible();
  expect(await storedBaits(page)).toEqual(['']);
  await expect(dropAgain).toHaveAccessibleName('Save & drop pot again here');
  await expect(dropAgain).toHaveAccessibleDescription('squid');
  const counts = sheet.getByRole('region', { name: 'Catch' });
  const opacity = () =>
    counts.evaluate((section) => Number(getComputedStyle(section).opacity));
  const editable = await opacity();
  await holdStorage(page);
  await dropAgain.click();
  await expect(rock).toBeDisabled();
  await expect(counts.getByRole('button', { name: 'Released' })).toBeDisabled();
  await expect(
    sheet
      .getByRole('button', { name: 'Save', exact: true })
      .getByText('Saving…')
  ).toBeVisible();
  expect(await opacity()).toBeLessThan(editable);
  await expect(bait).toBeDisabled();
  await releaseStorage(page);
  await expect(sheet).toBeHidden();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  expect(await storedBaits(page)).toEqual(['squid', 'squid']);
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: crabs(1, 0, 4) },
    { collected: false, catch: null }
  ]);

  await collectedToggle(page).click();
  await expect(collectedRow(page, 'Pot 1')).toContainText('1 Dungeness kept');
  await collectedRow(page, 'Pot 1').click();
  await expect(details).toHaveAttribute('aria-expanded', 'false');
  await expect(details).toContainText('squid');
  await details.click();
  await expect(bait).toHaveValue('squid');
  await expect(dropAgain).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Undo collect' })).toHaveCount(
    0
  );
  await expect(
    sheet.getByRole('button', { name: 'Delete drop' })
  ).toBeVisible();
  await page.keyboard.press('Escape');

  await inWaterRow(page, 'Pot 1').click();
  await expect(bait).toHaveValue('squid');
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await sheet.getByRole('button', { name: 'Nothing caught' }).click();
  await sheet.getByRole('button', { name: 'Undo collect' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();

  await expect(
    sheet.getByRole('button', { name: 'Collect', exact: true })
  ).toBeFocused();
  await expect(sheet.getByRole('heading', { name: 'Catch' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(inWaterRow(page, 'Pot 1')).toBeFocused();
  await expect(page.getByRole('region', { name: 'Collected' })).toContainText(
    'Pot 1'
  );
});

test('Undo collect on gear with a saved catch asks first and Keep catch keeps it', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const loss = page.getByRole('alertdialog', { name: 'Clears the catch' });
  const keepCatch = loss.getByRole('button', { name: 'Keep catch' });
  const undoCollect = sheet.getByRole('button', { name: 'Undo collect' });

  await collectPot(page);
  await sheet.getByRole('button', { name: 'Nothing caught' }).click();
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(sheet).toBeHidden();
  await collectedToggle(page).click();
  await collectedRow(page, 'Pot 1').click();

  await undoCollect.click();
  await expect(keepCatch).toBeFocused();
  await expectOnlyConfirmation(page, 'Clears the catch');
  await expectAccessibleInBothThemes(page);
  await keepCatch.click();
  await expect(loss).toBeHidden();
  await expect(undoCollect).toBeFocused();
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: crabs(0, 0) }
  ]);

  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await undoCollect.click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .dblclick();
  await expect(keepCatch).toBeFocused();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: 0'
  );
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: crabs(0, 0) }
  ]);
  await keepCatch.click();

  await undoCollect.click();
  await loss.getByRole('button', { name: 'Undo collect' }).click();
  await expect(
    sheet.getByRole('button', { name: 'Collect', exact: true })
  ).toBeFocused();
  await expect(toastOf(page)).toContainText('Pot 1 back in, catch cleared');
  expect(await storedCollections(page)).toEqual([
    { collected: false, catch: null }
  ]);
});

const collectPot = async (page: Page) => {
  const sheet = page.getByRole('dialog');
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await gearTab(page).click();
  await inWaterRow(page, 'Pot 1').click();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeFocused();
};

const catchLayout = async (page: Page) => {
  await animationsSettled(page);
  return page.getByRole('dialog').evaluate((dialog) => {
    const section = dialog.querySelector(
      'section[aria-labelledby$="-catch-title"]'
    );
    if (!section) return null;
    const origin = section.getBoundingClientRect();
    const box = (element: Element | null | undefined) => {
      if (!element) return null;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x - origin.x, y: y - origin.y, width, height };
    };
    const step = (name: string) =>
      [...dialog.querySelectorAll('button')].find(
        (button) =>
          (button.getAttribute('aria-label') ?? button.textContent.trim()) ===
          name
      );
    const { x, y, width, height } = dialog.getBoundingClientRect();
    return {
      dialog: { x, y, width, height },
      section: { width: origin.width, height: origin.height },
      rows: [...section.querySelectorAll('[role="group"]')].map(box),
      steps: [
        'One fewer Dungeness kept',
        'One more Dungeness kept',
        'One fewer Dungeness released',
        'One more Dungeness released',
        'One fewer Rock kept',
        'One more Rock kept',
        'One fewer Rock released',
        'One more Rock released',
        'Nothing caught'
      ].map((name) => box(step(name))),
      next: box(section.nextElementSibling),
      scale: window.visualViewport?.scale ?? null
    };
  });
};

test('rapid taps on Kept and Released count every tap once, and neither those taps, Nothing caught nor Clear catch move the catch editor or what follows it', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const step = (name: string) =>
    sheet.getByRole('button', { name, exact: true });
  await collectPot(page);
  await step('Released').click();

  const moreKept = step('One more Dungeness kept');
  const before = await catchLayout(page);
  expect(before?.scale).toBe(1);

  for (let tap = 0; tap < 12; tap += 1) await moreKept.tap();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: 12'
  );
  await expect(countOf(page, 'Dungeness released')).toContainText(
    'Dungeness released: 0'
  );
  for (let tap = 0; tap < 3; tap += 1)
    await step('One fewer Dungeness kept').tap();
  for (let tap = 0; tap < 5; tap += 1)
    await step('One more Dungeness released').tap();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: 9'
  );
  await expect(countOf(page, 'Dungeness released')).toContainText(
    'Dungeness released: 5'
  );
  expect(await catchLayout(page)).toEqual(before);

  for (let tap = 0; tap < 95; tap += 1) await moreKept.tap();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: 104'
  );
  expect(await catchLayout(page)).toEqual(before);

  const nothing = step('Nothing caught');
  const fill = () =>
    nothing.evaluate((button) => getComputedStyle(button).backgroundColor);
  const unapplied = await fill();
  await nothing.tap();
  await expect(sheet.getByText('0 kept · 0 released')).toBeVisible();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: 0'
  );
  await expect
    .poll(fill, 'Nothing caught shows it is applied')
    .not.toBe(unapplied);
  expect(await catchLayout(page)).toEqual(before);
  await moreKept.tap();
  await expect.poll(fill, 'a kept fish ends Nothing caught').toBe(unapplied);
  await nothing.tap();
  await expect.poll(fill).not.toBe(unapplied);

  await step('Clear catch').tap();
  await expect(sheet.getByText('0 kept · 0 released')).toBeHidden();
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: not recorded'
  );
  await expect
    .poll(fill, 'a cleared catch is not Nothing caught')
    .toBe(unapplied);
  expect(await catchLayout(page)).toEqual(before);
  for (const name of ['One more Dungeness kept', 'One fewer Dungeness kept']) {
    await expect(step(name)).toHaveCSS('touch-action', 'manipulation');
  }
});

test('a tap replaces the whole count once, a second tap places the caret and a failed repeat keeps the edit', async ({
  page
}) => {
  await injectStorageFaults(page);
  await collectPot(page);
  const sheet = page.getByRole('dialog');
  const kept = sheet.getByRole('textbox', { name: 'Dungeness kept' });
  await kept.fill('12');
  await kept.blur();
  await kept.tap();
  await page.keyboard.type('3');
  await expect(kept).toHaveValue('3');
  await kept.tap({ position: { x: 68, y: 24 } });
  await page.keyboard.type('4');
  await expect(kept).toHaveValue('34');
  const repeat = sheet.getByRole('button', {
    name: 'Save & drop pot again here'
  });
  await failStorage(page, 'writes');
  await repeat.click();
  await expect(sheet.getByRole('alert')).toHaveText("Couldn't save");
  await expect(kept).toBeEditable();
  await expect(kept).toHaveValue('34');
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: null }
  ]);
  await failStorage(page, null);
  await repeat.click();
  await expect(sheet).toBeHidden();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: crabs(34, 0) },
    { collected: false, catch: null }
  ]);
});

test('an invalid kept count leaves its guidance and both catch actions in view', async ({
  page
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await collectPot(page);
  const sheet = page.getByRole('dialog');
  const kept = sheet.getByRole('textbox', { name: 'Dungeness kept' });
  const save = sheet.getByRole('button', { name: 'Save catch', exact: true });
  const undo = sheet.getByRole('button', { name: 'Undo collect' });
  const guidance = sheet.getByText('Whole number for Dungeness kept');
  const check = async (value: string) => {
    await kept.fill(value);
    await kept.blur();
    await expect(sheet.getByText(/kept · .* released/)).toBeHidden();
    for (const target of [guidance, undo, save])
      await expect(target).toBeInViewport({ ratio: 1 });
  };

  await expect(undo).toBeInViewport({ ratio: 1 });
  await sheet
    .getByRole('button', { name: 'One more Dungeness kept' })
    .click({ scroll: 'none' });
  await check('7x');
  await save.click();
  await expect(kept).toBeFocused();
  await kept.fill('4');
  await expect(guidance).toBeHidden();

  await page.setViewportSize({ width: 320, height: 640 });
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  await check('2.5');
});

test('Kept and Released take typed whole counts beside the steppers; a blank or fractional count refuses Save and Drop again at its field and leaves the stored catch alone', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const kept = sheet.getByRole('textbox', { name: 'Dungeness kept' });
  const released = sheet.getByRole('textbox', { name: 'Dungeness released' });
  const save = sheet.getByRole('button', { name: 'Save catch', exact: true });
  await collectPot(page);
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();

  await expect(kept).toHaveValue('');
  await expect(released).toHaveValue('');
  await expect(kept).toHaveAttribute('inputmode', 'numeric');
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: not recorded'
  );
  const before = await catchLayout(page);
  expect(before?.section.height).toBeGreaterThan(0);

  await kept.fill('12');
  await expect(released).toHaveValue('0');
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: 12'
  );
  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await expect(kept).toHaveValue('13');
  await released.fill('3');
  await expect(kept).toHaveValue('13');
  expect(await catchLayout(page)).toEqual(before);
  await save.click();
  await expect(sheet).toBeHidden();
  await page.reload();
  await gearTab(page).click();
  await collectedToggle(page).click();
  await expect(collectedRow(page, 'Pot 1')).toContainText(
    '13 Dungeness kept, 3 Dungeness released'
  );

  await collectedRow(page, 'Pot 1').click();
  await expect(kept).toHaveValue('13');
  for (const [keptText, releasedText, keptError, releasedError] of [
    ['13', '', '', 'Enter Dungeness released too'],
    ['2.5', '3', 'Whole number for Dungeness kept', ''],
    ['', 'x', 'Enter Dungeness kept too', 'Whole number for Dungeness released']
  ] as const) {
    await kept.fill(keptText);
    await released.fill(releasedText);
    await save.click();
    await expect(sheet).toBeVisible();
    await expect(keptError ? kept : released).toBeFocused();
    for (const [field, error] of [
      [kept, keptError],
      [released, releasedError]
    ] as const) {
      await expect(field).toHaveAccessibleDescription(error);
      if (error) await expect(field).toHaveAttribute('aria-invalid', 'true');
      else await expect(field).not.toHaveAttribute('aria-invalid');
    }
    await expect(kept).toHaveValue(keptText);
    await expect(released).toHaveValue(releasedText);
    expect(await catchLayout(page)).toEqual(before);
  }
  const rockReleased = sheet.getByRole('textbox', { name: 'Rock released' });
  await kept.fill('13');
  await rockReleased.fill('1.5');
  await save.click();
  for (const field of [released, rockReleased])
    await expect(field).toHaveAccessibleDescription('Whole numbers only');
  await released.fill('3');
  await expect(released).toHaveAccessibleDescription('');
  await save.click();
  await expect(sheet).toBeVisible();
  await expect(rockReleased).toBeFocused();
  await expect(rockReleased).toHaveAttribute('aria-invalid', 'true');
  await expect(rockReleased).toHaveAccessibleDescription(
    'Whole number for Rock released'
  );
  for (const field of [kept, released])
    await expect(field).not.toHaveAttribute('aria-invalid');
  expect(await catchLayout(page)).toEqual(before);
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
  await page.reload();
  await gearTab(page).click();
  await collectedToggle(page).click();
  await expect(collectedRow(page, 'Pot 1')).toContainText(
    '13 Dungeness kept, 3 Dungeness released'
  );

  await collectedRow(page, 'Pot 1').click();
  await kept.fill('');
  await kept.pressSequentially('1400');
  await released.fill(' 0 ');
  await save.click();
  await expect(sheet).toBeHidden();
  await expect(collectedRow(page, 'Pot 1')).toContainText(
    '1400 Dungeness kept'
  );
  await expect(collectedRow(page, 'Pot 1')).not.toContainText('released');

  await collectedRow(page, 'Pot 1').click();
  await expect(released).toBeHidden();
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  await released.fill('x');
  await sheet.getByRole('button', { name: 'Drop pot again here' }).click();
  await expect(released).toBeFocused();
  await expect(released).toHaveAttribute('aria-invalid', 'true');
  await expect(inWaterRow(page, 'Pot 1')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(collectedRow(page, 'Pot 1')).toContainText(
    '1400 Dungeness kept'
  );

  await collectedRow(page, 'Pot 1').click();
  const largest = '9007199254740991';
  await kept.fill(largest);
  await sheet.getByRole('textbox', { name: 'Rock kept' }).fill('2');
  await expect(
    sheet.getByText('9007199254740993 kept · 0 released')
  ).toBeVisible();
  const oneMore = sheet.getByRole('button', {
    name: 'One more Dungeness kept'
  });
  await expect(oneMore).toHaveAttribute('aria-disabled', 'true');
  await oneMore.click({ force: true });
  await expect(kept, 'One more never leaves the counts Save takes').toHaveValue(
    largest
  );
  await expect(kept).not.toHaveAttribute('aria-invalid');
  await sheet.getByRole('button', { name: 'One fewer Dungeness kept' }).click();
  await expect(kept).toHaveValue('9007199254740990');
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
});

test('a whole-number catch refused because another tab put its gear back in the water says so in the sheet and stores nothing', async ({
  page,
  context
}) => {
  const sheet = page.getByRole('dialog');
  await withoutTabUpdates(page);
  await collectPot(page);
  await sheet.getByRole('textbox', { name: 'Dungeness kept' }).fill('4');
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Dungeness released' }).fill('2');

  const other = await context.newPage();
  await other.goto('/');
  await gearTab(other).click();
  await collectedToggle(other).click();
  await collectedRow(other, 'Pot 1').click();
  await other
    .getByRole('dialog')
    .getByRole('button', { name: 'Undo collect' })
    .click();
  await expect(toastOf(other)).toContainText('Pot 1 back in the water');
  await other.close();

  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(sheet.getByRole('alert')).toHaveText(
    "Couldn't save, gear in water"
  );
  await expect(sheet).toBeVisible();
  expect(await storedCollections(page)).toEqual([
    { collected: false, catch: null }
  ]);
});

test('leaving a fractional or one-sided count names the fix at once without storing anything, and emptying every count saves the catch as not recorded, unlike Nothing caught', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const kept = sheet.getByRole('textbox', { name: 'Dungeness kept' });
  const released = sheet.getByRole('textbox', { name: 'Dungeness released' });
  const save = sheet.getByRole('button', { name: 'Save catch', exact: true });
  const reopen = async () => {
    await page.reload();
    await gearTab(page).click();
    await collectedToggle(page).click();
    await collectedRow(page, 'Pot 1').click();
  };
  await collectPot(page);
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  const before = await catchLayout(page);

  await kept.focus();
  await page.keyboard.press('Tab');
  for (const field of [kept, released]) {
    await expect(field).not.toHaveAttribute('aria-invalid');
    await expect(field).toHaveValue('');
    await expect(field).toHaveAccessibleDescription('');
  }

  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await save.click();
  await expect(sheet).toBeHidden();
  await reopen();
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  await expect(released).toHaveValue('0');

  for (const [typed, guidance] of [
    ['2.5', 'Whole number for Dungeness released'],
    ['', 'Enter Dungeness released too']
  ] as const) {
    await released.fill(typed);
    await expect(released).not.toHaveAttribute('aria-invalid');
    await page.keyboard.press('Tab');
    await expect(released).not.toBeFocused();
    await expect(released).toHaveAttribute('aria-invalid', 'true');
    await expect(kept).not.toHaveAttribute('aria-invalid');
    await expect(kept).toHaveAccessibleDescription('');
    await expect(released).toHaveAccessibleDescription(guidance);
    const message = sheet.getByText(guidance);
    await expect(message).toBeInViewport({ ratio: 1 });
    const bottom = await released.evaluate(
      (input) => input.getBoundingClientRect().bottom
    );
    expect((await message.boundingBox())?.y).toBeGreaterThanOrEqual(bottom);
    expect(await catchLayout(page)).toEqual(before);
    await released.fill('3');
    await expect(released).not.toHaveAttribute('aria-invalid');
    await expect(released).toHaveAccessibleDescription('');
  }

  await released.fill('');
  await save.click();
  await expect(sheet).toBeVisible();
  await expect(released).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(collectedRow(page, 'Pot 1')).toContainText('1 Dungeness kept');

  await reopen();
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  const rockCounts = [
    sheet.getByRole('textbox', { name: 'Rock kept' }),
    sheet.getByRole('textbox', { name: 'Rock released' })
  ];
  for (const field of [released, ...rockCounts]) await field.fill('');
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: 1'
  );
  await kept.fill('');
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: not recorded'
  );
  await expect(countOf(page, 'Dungeness released')).toContainText(
    'Dungeness released: not recorded'
  );
  for (const field of [kept, released, ...rockCounts]) {
    await expect(field).not.toHaveAttribute('aria-invalid');
    await expect(field).toHaveValue('');
    await expect(field).toHaveAccessibleDescription('');
  }
  expect(await catchLayout(page)).toEqual(before);
  await save.click();
  await expect(sheet).toBeHidden();
  await reopen();
  await expect(kept).toHaveValue('');
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: not recorded'
  );
  await page.keyboard.press('Escape');
  await expect(collectedRow(page, 'Pot 1')).toContainText('Catch not recorded');

  await collectedRow(page, 'Pot 1').click();
  const nothingCaught = sheet.getByRole('button', { name: 'Nothing caught' });
  await expect(nothingCaught).toHaveAttribute('aria-pressed', 'false');
  await kept.fill('2.5');
  await page.keyboard.press('Tab');
  await expect(kept).toHaveAttribute('aria-invalid', 'true');
  await nothingCaught.click();
  await expect(kept).toHaveValue('0');
  await kept.fill('2.5');
  await expect(kept).not.toHaveAttribute('aria-invalid');
  await nothingCaught.click();
  await expect(nothingCaught).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByRole('button', { name: 'Clear catch' }).click();
  await expect(nothingCaught).toHaveAttribute('aria-pressed', 'false');
  await nothingCaught.click();
  await expect(nothingCaught).toHaveAttribute('aria-pressed', 'true');
  await save.click();
  await expect(sheet).toBeHidden();
  await reopen();
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();
  await expect(kept).toHaveValue('0');
  await expect(released).toHaveValue('0');
  await page.keyboard.press('Escape');
  await expect(collectedRow(page, 'Pot 1')).toContainText('Nothing caught');
});

test('Up and Down Arrow in a count step it like One more and One fewer, leaving a blank catch blank, and on text that is not a whole number both keep the text and name the fix', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const kept = sheet.getByRole('textbox', { name: 'Dungeness kept' });
  const released = sheet.getByRole('textbox', { name: 'Dungeness released' });
  const nothingCaught = sheet.getByRole('button', { name: 'Nothing caught' });
  await page.setViewportSize({ width: 320, height: 640 });
  await collectPot(page);
  await sheet.getByRole('button', { name: 'Released', exact: true }).click();

  await kept.focus();
  await page.keyboard.press('ArrowDown');
  await expect(kept).toHaveValue('');
  await expect(released).toHaveValue('');
  await expect(countOf(page, 'Dungeness kept')).toContainText(
    'Dungeness kept: not recorded'
  );

  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(kept).toHaveValue('2');
  await expect(released).toHaveValue('0');
  await expect(kept).toBeFocused();
  await expect(nothingCaught).toHaveAttribute('aria-pressed', 'false');

  for (let press = 0; press < 3; press += 1) {
    await page.keyboard.press('ArrowDown');
  }
  await expect(kept).toHaveValue('0');
  await expect(nothingCaught).toHaveAttribute('aria-pressed', 'true');

  const stepsOf = [
    () => page.keyboard.press('ArrowUp'),
    () => page.keyboard.press('ArrowDown'),
    () =>
      sheet
        .getByRole('button', { name: 'One more Dungeness released' })
        .click(),
    () =>
      sheet
        .getByRole('button', { name: 'One fewer Dungeness released' })
        .click()
  ];
  for (const typed of ['-1', '2.5']) {
    for (const stepBy of stepsOf) {
      await released.fill('0');
      await released.fill(typed);
      await expect(released).not.toHaveAttribute('aria-invalid');
      await expect(released).toHaveAccessibleDescription('');
      await stepBy();
      await expect(released).toHaveValue(typed);
      await expect(released).toHaveAttribute('aria-invalid', 'true');
      const message = 'Whole number for Dungeness released';
      await expect(released).toHaveAccessibleDescription(message);
      await expect(sheet.getByText(message)).toBeInViewport({ ratio: 1 });
      await expect(kept).toHaveValue('0');
    }
  }

  await released.fill('');
  await released.focus();
  await page.keyboard.press('ArrowUp');
  await expect(released).toHaveValue('1');
  await expect(released).not.toHaveAttribute('aria-invalid');
  await expect(released).toHaveAccessibleDescription('');

  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(sheet).toBeHidden();
  await collectedToggle(page).click();
  await expect(collectedRow(page, 'Pot 1')).toContainText(
    '1 Dungeness released'
  );
});

test('the open sheet shows what Collect and End trip did, including a failed write, and stays open for another try', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const collect = sheet.getByRole('button', { name: 'Collect', exact: true });

  await injectStorageFaults(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await gearTab(page).click();
  await inWaterRow(page, 'Pot 1').click();
  await expect(sheet.getByText('Pot 1 dropped')).toHaveCount(0);

  await failStorage(page, 'writes');
  await collect.click();
  await expect(sheet.getByText("Couldn't collect")).toBeVisible();
  await expect(collect).toBeVisible();

  await failStorage(page, null);
  await collect.click();
  await expect(sheet.getByText('Pot 1 collected')).toBeVisible();
  await expect(sheet.getByText('Collected', { exact: true })).toBeInViewport();
  await expect(sheet.getByText("Couldn't collect")).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  const ask = page.getByRole('alertdialog', { name: 'End trip?' });
  await page.getByRole('button', { name: 'End trip' }).click();
  await expect(ask.getByText('Pot 1 collected')).toHaveCount(0);
  await failStorage(page, 'writes');
  await ask.getByRole('button', { name: 'End trip' }).click();
  await expect(ask.getByText("Couldn't end the trip")).toBeVisible();
  await expect(ask.getByRole('button', { name: 'End trip' })).toBeVisible();
});

test('on a long unnamed trip, Collected hides history until tapped, offers Show more past 20, and Search finds collected and in-water gear by name or label with a one-tap Clear search', async ({
  page
}) => {
  await page.goto('/');
  await seedTrips(page, [
    {
      id: 'long-trip',
      startedAt: Date.now() - 3 * 60 * 60 * 1000,
      endedAt: null,
      pots: 24,
      collected: 22
    }
  ]);
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const collected = page.getByRole('region', { name: 'Collected' });
  const rows = collected.getByRole('listitem');
  const toggle = collectedToggle(page);
  await expect(toggle).toHaveAccessibleName('Collected 22');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(rows).toHaveCount(0);
  await toggle.tap();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(rows).toHaveCount(20);
  await expect(page.getByRole('region', { name: 'Nearest' })).toHaveCount(0);
  await collected.getByRole('button', { name: 'Show more' }).click();
  await expect(rows).toHaveCount(22);
  await expect(
    collected.getByRole('button', { name: 'Show more' })
  ).toHaveCount(0);
  await expect(rows.nth(20).getByRole('button')).toBeFocused();
  const sheet = page.getByRole('dialog');
  await rows.nth(20).getByRole('button').click();
  await sheet.getByRole('button', { name: 'Details' }).click();
  await sheet.getByLabel('Label').fill('blue float');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  await toggle.tap();
  await expect(rows).toHaveCount(0);

  const potButton = (name: string) =>
    page
      .getByRole('main')
      .getByRole('button', { name: new RegExp(`^${name}`) });
  await potButton('Pot 24').click();
  await sheet.getByLabel('Label').fill('red float');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();

  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const search = page.getByRole('textbox', { name: 'Search gear' });
  await search.fill('Pot 2');
  await expect(rows).toHaveText([/Pot 22 /, /Pot 21 /, /Pot 20 /, /Pot 2 /]);
  await expect(potButton('Pot 24')).toBeVisible();
  await search.fill('Blue Float');
  await expect(rows).toHaveText([/Pot 2 .*blue float/]);
  await search.fill('Red Float');
  await expect(potButton('Pot 24')).toBeVisible();
  await expect(potButton('Pot 23')).toHaveCount(0);
  await expect(rows).toHaveCount(0);
  await search.fill('Pot 99');
  await expect(page.getByText('No matching gear')).toBeVisible();
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Clear search', exact: true })
    .last()
    .click();
  await expect(search).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Search', exact: true })
  ).toBeFocused();
  await expect(rows).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('on a long trip the nearest shortcut opens the right pot without duplicating or reordering the list', async ({
  page
}) => {
  const fix = { latitude: -47.123456, longitude: -128.654321 };
  const nearest = page.getByRole('region', { name: 'Nearest' });
  const sheet = page.getByRole('dialog');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.clock.install({ time: new Date('2031-03-04T12:00:00Z') });
  await holdFixes(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, fix);
  await positionReady(page);
  for (let pot = 1; pot <= 10; pot += 1) {
    if (pot === 10) {
      await page.clock.fastForward('30:00');
      await deliverFix(page, { ...fix, latitude: fix.latitude + 0.001 });
    }
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText(`Pot ${String(pot)} dropped`);
  }

  await gearTab(page).click();
  await expect(nearest).toContainText('Pot 10');
  await expect(nearest).toContainText('Within accuracy');
  const rows = page.getByRole('main').getByRole('listitem');
  await expect(rows).toHaveCount(10);
  expect((await rows.first().boundingBox())?.height).toBeLessThanOrEqual(64);
  await expect(rows.first().getByRole('button')).toHaveAccessibleName(
    /^Pot 1\b.*30 minutes.*360 feet south, North up/
  );
  await expect(rows.first().getByText('S', { exact: true })).toBeVisible();
  const northUp = page.getByText('North up', { exact: true });
  await expect(northUp).toBeHidden();
  await expect(rows.last()).toContainText('Pot 10');
  const shortcut = nearest.getByRole('button');
  await expect(shortcut).toBeInViewport({ ratio: 1 });
  await rows.last().scrollIntoViewIfNeeded();
  await expect(northUp).toBeHidden();
  await shortcut.click();
  await expect(sheet.getByRole('heading', { name: 'Pot 10' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await expect(sheet.getByText('Pot 10 collected')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(nearest).not.toContainText('Pot 10');
  await expect(nearest).toContainText('ft');
  await expect(shortcut).toHaveAccessibleName(/360 feet south, North up/);

  await letFixAge(page);
  const first = rows.first();
  const before = await first.boundingBox();
  await page.clock.fastForward(6000);
  await expect(first).not.toContainText('ft');
  await expect(northUp).toBeHidden();
  await expect(shortcut).toHaveCount(0);
  expect(await first.boundingBox()).toEqual(before);
});

import type { Page } from '@playwright/test';
import { MADE_UP_SEA } from '../playwright.config';
import { expectAccessibleInBothThemes } from './accessibility';
import { expect, tapsDuring, test, toastOf } from './fixtures';

const PREPARED = {
  Label: 'red float',
  Bait: 'Squid',
  Depth: '40',
  Notes: 'by the rock'
};

const start = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(page.getByText('Finding position')).toBeHidden();
};

const nextDrop = (page: Page) =>
  page
    .getByRole('region', { name: 'Drop gear' })
    .getByRole('button', { name: /^Next drop/ });

const sheetOf = (page: Page) => page.getByRole('dialog');

const dockRow = (region: Element) =>
  [
    ...region.querySelectorAll(
      '[role="radiogroup"], button:not([role="radio"])'
    )
  ].map((control) => {
    const box = control.getBoundingClientRect();
    return { top: box.top, height: box.height, right: box.right };
  });

const addBait = async (page: Page, bait: string) => {
  const sheet = sheetOf(page);
  await sheet.getByRole('button', { name: 'Add bait' }).click();
  await sheet.getByLabel('Find or add bait').fill(bait);
  await sheet.getByRole('option', { name: `Add ${bait}` }).click();
  await expect(sheet.getByRole('radio', { name: bait })).toBeChecked();
};

const prepare = async (page: Page, label: string) => {
  await nextDrop(page).click();
  await sheetOf(page).getByLabel('Label').fill(label);
  await sheetOf(page).getByRole('button', { name: 'Save' }).click();
  await expect(sheetOf(page)).toBeHidden();
};

test('on a 320 by 640 screen, a next drop prepared with label, bait, depth and notes survives a reload, goes onto the next drop in one tap with its kind, and its mark clears', async ({
  page,
  context
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const sheet = sheetOf(page);
  const bar = page.getByRole('region', { name: 'Drop gear' });
  await start(page);
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop');

  await nextDrop(page).click();
  await expect(sheet.getByRole('heading', { name: 'Next drop' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Clear' })).toHaveCount(0);
  await sheet.getByRole('radio', { name: 'Net' }).click();
  await sheet.getByLabel('Label').fill(PREPARED.Label);
  await addBait(page, PREPARED.Bait);
  await sheet.getByLabel('Depth').fill('-4');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByLabel('Depth')).toBeFocused();
  for (const feet of ['70', '140']) {
    const preset = sheet.getByRole('button', { name: `${feet} ft` });
    await preset.tap();
    await expect(sheet.getByLabel('Depth')).toHaveValue(feet);
    await expect(preset).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet.getByLabel('Depth')).not.toHaveAttribute('aria-invalid');
  }
  await sheet.getByLabel('Depth').fill(PREPARED.Depth);
  await sheet.getByRole('button', { name: 'Add notes' }).click();
  await sheet.getByLabel('Notes').fill(PREPARED.Notes);
  await expectAccessibleInBothThemes(page);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(nextDrop(page)).toBeFocused();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');
  await expect(bar.getByRole('button', { name: 'Drop net' })).toBeVisible();

  const row = await bar.evaluate(dockRow);
  expect(new Set(row.map(({ top }) => top)).size, 'one row').toBe(1);
  expect(row.map(({ height }) => height)).toEqual([64, 64, 64]);
  expect(Math.max(...row.map(({ right }) => right))).toBeLessThanOrEqual(308);

  await page.reload();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');
  await context.setGeolocation({ ...MADE_UP_SEA, accuracy: 8 });
  await expect(page.getByText('Finding position')).toBeHidden();
  const dropTaps = await tapsDuring(page, async () => {
    await bar.getByRole('button', { name: 'Drop net' }).tap();
    await expect(toastOf(page)).toContainText('Net 1 dropped');
  });
  expect(dropTaps, 'taps to drop a prepared next drop').toBe(1);
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop');

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Net 1' })
    .click();
  await expect(sheet.getByRole('heading', { name: 'Net 1' })).toBeVisible();
  for (const field of ['Label', 'Depth', 'Notes'] as const)
    await expect(sheet.getByLabel(field)).toHaveValue(PREPARED[field]);
  await expect(sheet.getByRole('radio', { name: PREPARED.Bait })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await nextDrop(page).click();
  await sheet.getByRole('button', { name: 'Add notes' }).click();
  for (const field of ['Label', 'Depth', 'Notes'] as const)
    await expect(sheet.getByLabel(field)).toHaveValue('');
  await expect(sheet.getByRole('radio', { name: PREPARED.Bait })).toBeVisible();
});

test('Undo restores the prepared drop unless replaced, Discard changes keeps the saved preparation and Clear removes it', async ({
  page
}) => {
  const sheet = sheetOf(page);
  const undo = toastOf(page).getByRole('button', { name: 'Undo' });
  await start(page);

  await prepare(page, 'red float');
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop');
  await undo.click();
  await expect(toastOf(page)).toContainText('Pot 1 removed');
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');
  await nextDrop(page).click();
  await expect(sheet.getByLabel('Label')).toHaveValue('red float');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await prepare(page, 'blue float');
  await undo.click();
  await expect(toastOf(page)).toContainText('Pot 1 removed');
  await nextDrop(page).click();
  await expect(sheet.getByLabel('Label')).toHaveValue('blue float');

  await sheet.getByLabel('Label').fill('green float');
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
  await nextDrop(page).click();
  await expect(sheet.getByLabel('Label')).toHaveValue('blue float');
  await sheet.getByRole('button', { name: 'Clear' }).click();
  await expect(sheet).toBeHidden();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop');

  await page.reload();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop');
});

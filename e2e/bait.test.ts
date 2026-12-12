import type { Page } from '@playwright/test';
import { expect, storedBaits, tapsDuring, test, toastOf } from './fixtures';

const tab = (page: Page, name: string) =>
  page.getByRole('tab', { name, exact: true });

const gearRow = (page: Page, name: string) =>
  page.getByRole('main').getByRole('button').filter({ hasText: name });

const dropPot = async (page: Page, name: string) => {
  await tab(page, 'Map').click();
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText(`${name} dropped`);
  await tab(page, 'Gear').click();
};

const start = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(page.getByText('Finding position')).toBeHidden();
};

test('typed bait saves directly, stays out of suggestions after discard and takes one tap to reuse across trips', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  const save = sheet.getByRole('button', { name: 'Save' });
  const fishHeads = sheet.getByRole('option', { name: 'Fish heads' });
  const reuseFishHeads = () =>
    tapsDuring(page, async () => {
      await expect(bait).toHaveValue('');
      await expect(sheet.getByRole('option')).toHaveCount(1);
      await fishHeads.tap();
      await expect(bait).toHaveValue('Fish heads');
      await expect(bait).not.toBeFocused();
      await expect(fishHeads).toBeHidden();
    });

  await start(page);
  await dropPot(page, 'Pot 1');
  await gearRow(page, 'Pot 1').click();
  await bait.fill('Fish heads');
  await sheet.getByLabel('Depth').fill('-3');
  await save.click();
  await expect(sheet.getByLabel('Depth')).toBeFocused();
  await expect(bait).toHaveValue('Fish heads');
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
  expect(await storedBaits(page)).toEqual(['']);

  await gearRow(page, 'Pot 1').click();
  await expect(sheet.getByRole('option')).toHaveCount(0);
  await sheet.getByLabel('Depth').fill('12');
  await bait.fill('  Fish    heads  ');
  await save.click();
  await expect(sheet).toBeHidden();
  expect(await storedBaits(page)).toEqual(['Fish heads']);

  await dropPot(page, 'Pot 2');
  expect(await storedBaits(page)).toEqual(['Fish heads', '']);
  await page.reload();
  await tab(page, 'Gear').click();
  await gearRow(page, 'Pot 2').click();
  await expect(reuseFishHeads()).resolves.toBe(1);
  await save.click();
  await expect(sheet).toBeHidden();
  expect(await storedBaits(page)).toEqual(['Fish heads', 'Fish heads']);

  await page.getByRole('button', { name: 'End trip' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'End trip' })
    .click();
  await expect(toastOf(page)).toContainText('Trip ended');
  await dropPot(page, 'Pot 1');
  expect(await storedBaits(page)).toEqual(['Fish heads', 'Fish heads', '']);
  await gearRow(page, 'Pot 1').click();
  await expect(reuseFishHeads()).resolves.toBe(1);
});

test('Save reuses a matching bait spelling and Enter saves a partial match as typed', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  const save = sheet.getByRole('button', { name: 'Save' });

  await start(page);
  await dropPot(page, 'Pot 1');
  await gearRow(page, 'Pot 1').click();
  await bait.fill('Fish heads');
  await page.keyboard.press('Enter');
  await expect(sheet).toBeHidden();

  await dropPot(page, 'Pot 2');
  await gearRow(page, 'Pot 2').click();
  await bait.fill('FISH  HEADS');
  await expect(sheet.getByRole('option')).toHaveText(['Fish heads']);
  await save.click();
  await expect(sheet).toBeHidden();
  expect(await storedBaits(page)).toEqual(['Fish heads', 'Fish heads']);

  await gearRow(page, 'Pot 2').click();
  await bait.fill('fish');
  await expect(sheet.getByRole('option')).toHaveText(['Fish heads']);
  await page.keyboard.press('Enter');
  await expect(sheet).toBeHidden();
  expect(await storedBaits(page)).toEqual(['Fish heads', 'fish']);

  await gearRow(page, 'Pot 2').click();
  await sheet.getByRole('button', { name: 'Clear bait' }).focus();
  await page.keyboard.press('Enter');
  await expect(bait).toBeFocused();
  await expect(bait).toHaveValue('');
  await expect(sheet.getByRole('option')).toHaveText(['fish', 'Fish heads']);
  expect(await storedBaits(page)).toEqual(['Fish heads', 'fish']);
  await save.click();
  await expect(sheet).toBeHidden();
  expect(await storedBaits(page)).toEqual(['Fish heads', '']);
});

test('recent bait scrolls to older choices and supports filtering and selection with the keyboard', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const sheet = page.getByRole('dialog');
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  const list = sheet.getByRole('listbox', { name: 'Bait' });
  const options = list.getByRole('option');
  const names = [
    'Fish heads',
    'Mackerel',
    'Squid',
    'Chicken',
    'Frozen salmon heads'
  ];

  await start(page);
  for (const [index, name] of names.entries()) {
    const pot = `Pot ${String(index + 1)}`;
    await dropPot(page, pot);
    await gearRow(page, pot).click();
    await bait.fill(name);
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet).toBeHidden();
  }
  await dropPot(page, 'Pot 6');
  await gearRow(page, 'Pot 6').click();
  await expect(options).toHaveText(names.toReversed());
  await list.scrollIntoViewIfNeeded();
  for (const choice of (await options.all()).slice(0, 4)) {
    await expect(choice).toBeInViewport({ ratio: 1 });
    const box = await choice.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  const older = list.getByRole('option', { name: 'Fish heads' });
  await expect(older).not.toBeInViewport();
  await older.scrollIntoViewIfNeeded();
  await expect(older).toBeInViewport({ ratio: 1 });
  await older.tap();
  await expect(bait).not.toBeFocused();
  await expect(bait).toHaveValue('Fish heads');
  await sheet.getByRole('button', { name: 'Clear bait' }).tap();
  await expect(bait).not.toBeFocused();
  await bait.fill('i');
  await expect(options).toHaveText(['Chicken', 'Squid', 'Fish heads']);
  await expect(
    sheet.getByRole('status').filter({ hasText: '3 suggestions' })
  ).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(list.getByRole('option', { selected: true })).toHaveText(
    'Squid'
  );
  await page.keyboard.press('Enter');
  await expect(bait).toBeFocused();
  await expect(bait).toHaveValue('Squid');
  await expect(options).toHaveText([
    'Frozen salmon heads',
    'Chicken',
    'Mackerel',
    'Fish heads'
  ]);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  const longChoice = list.getByRole('option', { name: 'Frozen salmon heads' });
  await longChoice.scrollIntoViewIfNeeded();
  await expect(longChoice).toBeInViewport({ ratio: 1 });
  const bounds = await longChoice.evaluate((el) => ({
    width: el.clientWidth,
    height: el.clientHeight,
    contentWidth: el.scrollWidth,
    contentHeight: el.scrollHeight
  }));
  expect(bounds.width).toBe(await list.evaluate((el) => el.clientWidth));
  expect(bounds.contentWidth).toBeLessThanOrEqual(bounds.width);
  expect(bounds.contentHeight).toBeLessThanOrEqual(bounds.height);
  expect(await storedBaits(page)).toEqual([...names, '']);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  expect(await storedBaits(page)).toEqual([...names, 'Squid']);
});

test('Enter on blank bait saves other changes and ArrowDown then Enter picks a recent bait', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  const label = sheet.getByLabel('Label', { exact: true });

  await start(page);
  await dropPot(page, 'Pot 1');
  await gearRow(page, 'Pot 1').click();
  await expect(bait).toHaveAttribute('aria-expanded', 'false');
  await bait.fill('Fish heads');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();

  await dropPot(page, 'Pot 2');
  await gearRow(page, 'Pot 2').click();
  await label.fill('North buoy');
  await bait.focus();
  await expect(bait).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Enter');
  await expect(sheet).toBeHidden();
  await expect(gearRow(page, 'Pot 2')).toContainText('North buoy');
  expect(await storedBaits(page)).toEqual(['Fish heads', '']);

  await gearRow(page, 'Pot 2').click();
  await label.fill('South buoy');
  await bait.fill('Fish');
  await page.keyboard.press('ArrowDown');
  await bait.fill('');
  await page.keyboard.press('Enter');
  await expect(sheet).toBeHidden();
  await expect(gearRow(page, 'Pot 2')).toContainText('South buoy');
  expect(await storedBaits(page)).toEqual(['Fish heads', '']);

  await gearRow(page, 'Pot 2').click();
  await bait.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(bait).toHaveValue('Fish heads');
  await expect(sheet).toBeVisible();
});

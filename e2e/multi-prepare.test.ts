import type { Page } from '@playwright/test';
import {
  expect,
  positionReady,
  storedBaits,
  tapsDuring,
  test
} from './fixtures';

const refuseWrite = (page: Page) =>
  page.evaluate(() => {
    const storage = Storage.prototype;
    const write = Reflect.get(storage, 'setItem');
    Reflect.set(storage, 'setItem', () => {
      Reflect.set(storage, 'setItem', write);
      AbortSignal.abort(
        new DOMException('Full', 'QuotaExceededError')
      ).throwIfAborted();
    });
  });

const start = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).tap();
  await positionReady(page);
  await page.getByRole('tab', { name: 'Gear', exact: true }).tap();
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  await page.getByRole('button', { name: 'Add several' }).tap();
  await page.getByLabel('Gear names').fill('C1\nC2\nC3\nC4');
  await page.getByRole('button', { name: 'Add 4 pots' }).tap();
  return page.getByRole('list', { name: 'My gear' });
};

test('three taps prepare four blank setups and keep the original drop selected', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const board = await start(page);
  const sheet = page.getByRole('dialog');
  const taps = await tapsDuring(page, async () => {
    await board.getByRole('button', { name: /^C2 / }).tap();
    const all = sheet.getByRole('button', { name: 'Select all' });
    await expect(all).toBeInViewport({ ratio: 1 });
    await all.tap();
    await sheet.getByRole('button', { name: 'Save for 4' }).tap();
    await expect(sheet).toBeHidden();
  });
  expect(taps).toBe(3);
  await expect(board.getByRole('button', { name: /Ready/i })).toHaveCount(4);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Drop C2' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /, ready/ })).toHaveCount(4);
});

test('a keyboard selection alone protects the draft and discard resets it', async ({
  page
}) => {
  const board = await start(page);
  const opener = board.getByRole('button', { name: /^C1 / });
  await opener.click();
  const sheet = page.getByRole('dialog');
  const pick = sheet.getByRole('button', { name: 'Also prepare' });
  await pick.press('Enter');
  const extra = sheet.getByRole('checkbox', { name: 'C2' });
  await extra.press('Space');
  await expect(extra).toBeChecked();
  await page.keyboard.press('Escape');
  const confirm = page.getByRole('alertdialog', { name: 'Unsaved changes' });
  await confirm.getByRole('button', { name: 'Keep editing' }).click();
  await expect(extra).toBeFocused();
  await expect(extra).toBeChecked();
  await page.keyboard.press('Escape');
  await confirm.getByRole('button', { name: 'Discard changes' }).click();
  await expect(opener).toBeFocused();
  await opener.click();
  await pick.click();
  await expect(extra).not.toBeChecked();
  await expect(
    sheet.getByRole('button', { name: 'Save', exact: true })
  ).toBeEnabled();
});

test('a subset survives refusal and reload, and Drop consumes only its own preparation', async ({
  page
}) => {
  const board = await start(page);
  const sheet = page.getByRole('dialog');
  await board.getByRole('button', { name: /^C1 / }).tap();
  const selectAll = sheet.getByRole('button', { name: 'Select all' });
  await expect(selectAll).toHaveText('Select all');
  await selectAll.tap({ scroll: 'none' });
  await expect(
    sheet.getByRole('button', { name: 'Save for 4', exact: true })
  ).toBeVisible();
  const clearAll = sheet.getByRole('button', { name: 'Clear all' });
  await expect(clearAll).toHaveText('Clear all');
  await clearAll.tap({ scroll: 'none' });
  await expect(
    sheet.getByRole('button', { name: 'Save', exact: true })
  ).toBeVisible();
  await selectAll.tap({ scroll: 'none' });
  await sheet.getByRole('button', { name: 'Also prepare' }).tap();
  const fourth = sheet.getByRole('checkbox', { name: 'C4' });
  await fourth.tap();
  await expect(fourth).not.toBeChecked();
  await sheet.getByRole('combobox', { name: 'Bait' }).fill('Squid');
  const save = sheet.getByRole('button', { name: 'Save for 3' });
  const stored = () =>
    page.evaluate(() => localStorage.getItem('krab.gear-roster'));
  const before = await stored();
  await refuseWrite(page);
  await save.tap();
  await expect(sheet.getByRole('alert')).toContainText(
    "Couldn't save preparation"
  );
  expect(await stored()).toBe(before);
  await expect(fourth).not.toBeChecked();
  await save.tap();
  await expect(sheet).toBeHidden();
  await page.reload();
  await positionReady(page);
  await page.getByRole('radio', { name: 'C2, ready' }).tap();
  await page.getByRole('button', { name: 'Drop C2' }).tap();
  await expect.poll(() => storedBaits(page)).toEqual(['Squid']);
  await page.reload();
  await page.getByRole('tab', { name: 'Gear', exact: true }).tap();
  for (const code of ['C1', 'C3']) {
    await expect(
      board.getByRole('button', { name: new RegExp('^' + code + ' Ready') })
    ).toContainText('Squid');
  }
  await board.getByRole('button', { name: /^C1 Ready/ }).tap();
  await expect(sheet.getByRole('checkbox')).toHaveAccessibleName('C4');
  await sheet.getByRole('checkbox', { name: 'C4' }).tap();
  await sheet.getByRole('button', { name: 'Save for 2' }).tap();
  await expect(board.getByRole('button', { name: /^C4 Ready/ })).toContainText(
    'Squid'
  );
});

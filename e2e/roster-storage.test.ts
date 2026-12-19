import type { Page } from '@playwright/test';
import { expect, positionReady, storedBaits, test, toastOf } from './fixtures';

test.use({ serviceWorkers: 'allow' });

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

test('Drop and Undo commit when next drop changes last for this session only', async ({
  page
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  await page.getByRole('button', { name: 'Add several' }).tap();
  await page.getByLabel('Gear names').fill('West\nNorth\nSouth');
  await page.getByRole('button', { name: 'Add 3 pots' }).tap();
  await page.getByRole('button', { name: /^North / }).tap();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('combobox', { name: 'Bait' }).fill('Squid');
  await sheet.getByRole('button', { name: 'Save', exact: true }).tap();
  await expect(sheet).toBeHidden();
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  const bar = page.getByRole('region', { name: 'Drop gear' });
  const drop = bar.getByRole('button', { name: 'Drop North' });
  const toast = toastOf(page);
  await expect(drop).toHaveAccessibleDescription('Squid');
  await refuseWrite(page);
  await drop.tap();
  await expect(toast).toContainText(/North dropped.*setup not saved/i);
  expect(await storedBaits(page)).toEqual(['Squid']);
  await bar.getByRole('radio', { name: 'West' }).tap();
  await expect(bar.getByRole('button', { name: 'Drop West' })).toBeVisible();

  await refuseWrite(page);
  await toast.getByRole('button', { name: 'Undo' }).tap();
  await expect(toast).toContainText(/North removed.*setup not saved/i);
  expect(await storedBaits(page)).toEqual([]);
  await expect(drop).toHaveAccessibleDescription('Squid');
  await page.reload();
  await expect(bar.getByRole('radio', { name: 'West' })).toBeChecked();
  await expect(
    bar.getByRole('radio', { name: 'North', exact: true })
  ).toBeVisible();
});

test('offline roster edits stay open for retry when device storage refuses a write', async ({
  page,
  context,
  providers
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  providers.cutOff();
  await context.setOffline(true);
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog', { name: 'Add gear' });
  const add = dialog.getByRole('button', { name: 'Add net', exact: true });
  const name = dialog.getByLabel('Gear name', { exact: true });
  const rows = main.getByRole('listitem');
  await gear.click();
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  await dialog.getByRole('radio', { name: 'Net' }).tap();
  await name.fill('North');
  await refuseWrite(page);
  await add.tap();
  await expect(dialog.getByRole('alert')).toContainText("Couldn't save");
  await expect(name).toHaveValue('North');
  await expect(rows).toHaveCount(0);
  await add.tap();
  await expect(rows).toHaveCount(1);
  await expect(
    rows.getByRole('button', { name: /^North/ })
  ).toHaveAccessibleDescription(/Net/);

  const sheet = page.getByRole('dialog');
  await rows.getByRole('button', { name: /^North/ }).tap();
  await expect(sheet.getByRole('heading', { name: 'North' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Name and type' }).tap();
  const sheetName = sheet.getByLabel('Gear name', { exact: true });
  const save = sheet.getByRole('button', { name: 'Save', exact: true });
  await sheetName.fill('Blue');
  await refuseWrite(page);
  await save.tap();
  await expect(sheet.getByRole('alert')).toContainText("Couldn't save");
  await expect(sheetName).toHaveValue('Blue');
  await expect(sheet.getByRole('heading', { name: 'North' })).toBeVisible();
  await save.tap();
  await expect(sheet).toBeHidden();
  await page.reload();
  await gear.click();
  const board = page.getByRole('list', { name: 'My gear' });
  await expect(board.getByRole('listitem')).toHaveCount(1);
  await expect(board).toContainText('Blue');

  await board.getByRole('button', { name: /^Blue/ }).tap();
  await sheet.getByRole('combobox', { name: 'Bait' }).fill('Squid');
  await sheet.getByRole('button', { name: 'Name and type' }).tap();
  await sheetName.fill('Cobalt');
  await refuseWrite(page);
  await save.tap();
  await expect(sheet.getByRole('alert')).toContainText("Couldn't save");
  await expect(sheetName).toHaveValue('Cobalt');
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue(
    'Squid'
  );
  await expect(sheet.getByRole('heading', { name: 'Blue' })).toBeVisible();
  await save.tap();
  await expect(sheet).toBeHidden();
  await expect(board.getByRole('button', { name: /^Cobalt/ })).toContainText(
    'Squid'
  );

  await board.getByRole('button', { name: /^Cobalt/ }).tap();
  await sheet.getByRole('button', { name: 'Name and type' }).tap();
  await sheet.getByRole('button', { name: 'Remove Cobalt' }).tap();
  const confirmation = page.getByRole('alertdialog');
  const remove = confirmation.getByRole('button', {
    name: 'Remove',
    exact: true
  });
  await refuseWrite(page);
  await remove.tap();
  await expect(confirmation.getByRole('alert')).toContainText(
    "Couldn't remove"
  );
  await remove.tap();
  await expect(confirmation).toBeHidden();
  await expect(sheet).toBeHidden();
  await expect(rows).toHaveCount(0);
  await page.reload();
  await gear.click();
  await expect(page.getByText('Nothing in the water')).toBeVisible();
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  await expect(name).toBeVisible();
});

test('offline, gear prepared one at a time and by Repeat setup stays ready after an offline reload', async ({
  page,
  context,
  providers
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  const board = page.getByRole('list', { name: 'My gear' });
  const sheet = page.getByRole('dialog');
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  const save = sheet.getByRole('button', { name: 'Save', exact: true });
  const row = (name: string) =>
    board.getByRole('button', { name: new RegExp(`^${name} `) });
  await gear.click();
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  await page.getByRole('button', { name: 'Add several' }).tap();
  await page.getByLabel('Gear names').fill('Alder\nBirch\nCedar');
  await page.getByRole('button', { name: 'Add 3 pots' }).tap();
  await expect(board.getByRole('listitem')).toHaveCount(3);

  providers.cutOff();
  await context.setOffline(true);
  await row('Alder').tap();
  await expect(sheet.getByRole('heading', { name: 'Alder' })).toBeVisible();
  await bait.fill('Squid');
  await sheet.getByLabel('Depth').fill('40');
  await expect(sheet.getByRole('button', { name: /^Save\b/ })).toHaveCount(1);
  await save.tap();
  await expect(sheet).toBeHidden();

  await row('Birch').tap();
  await expect(sheet.getByRole('heading', { name: 'Birch' })).toBeVisible();
  await expect(bait).toHaveValue('');
  await sheet
    .getByRole('button', { name: 'Repeat setup Squid · 40 ft', exact: true })
    .tap();
  await expect(bait).toHaveValue('Squid');
  await expect(sheet.getByLabel('Depth')).toHaveValue('40');
  await save.tap();
  await expect(sheet).toBeHidden();

  await page.reload();
  await gear.click();
  await expect(row('Alder')).toContainText('Squid · 40 ft');
  await expect(row('Birch')).toContainText('Squid · 40 ft');
  await expect(row('Cedar')).toContainText('Available');
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  const bar = page.getByRole('region', { name: 'Drop gear' });
  await expect(bar.getByRole('button', { name: 'Drop Alder' })).toBeVisible();
  await expect(
    bar.getByRole('button', { name: 'Drop Alder' })
  ).toHaveAccessibleDescription('Squid · 40 ft');
  await expect(bar.getByRole('radio', { name: 'Birch, ready' })).toBeVisible();
});

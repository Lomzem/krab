import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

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
  const sheet = page.getByRole('dialog');
  const add = sheet.getByRole('button', { name: 'Add', exact: true });
  const name = sheet.getByLabel('Gear name');
  const rows = sheet.getByRole('listitem');
  await gear.click();
  await page.getByRole('button', { name: 'Add gear' }).tap();
  await sheet.getByRole('radio', { name: 'Net' }).tap();
  await name.fill('North');
  await refuseWrite(page);
  await add.tap();
  await expect(sheet.getByRole('alert')).toContainText("Couldn't save");
  await expect(name).toHaveValue('North');
  await expect(rows).toHaveCount(0);
  await add.tap();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Net');

  await sheet.getByRole('button', { name: 'Rename North' }).tap();
  const rename = sheet.getByLabel('New name');
  const save = sheet.getByRole('button', { name: 'Save' });
  await rename.fill('Blue');
  await refuseWrite(page);
  await save.tap();
  await expect(sheet.getByRole('alert')).toContainText("Couldn't save");
  await expect(rename).toHaveValue('Blue');
  await expect(sheet.getByText('North', { exact: true })).toBeVisible();
  await save.tap();
  await expect(sheet.getByRole('alert')).toBeHidden();
  await page.reload();
  await gear.click();
  const board = page.getByRole('list', { name: 'My gear' });
  await expect(board.getByRole('listitem')).toHaveCount(1);
  await expect(board).toContainText('Blue');
  await page.getByRole('button', { name: 'My gear' }).tap();
  await sheet.getByRole('button', { name: 'Remove Blue' }).tap();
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
  await expect(rows).toHaveCount(0);
  await page.reload();
  await gear.click();
  await expect(page.getByRole('button', { name: 'Add gear' })).toBeVisible();
});

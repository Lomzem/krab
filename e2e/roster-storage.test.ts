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
  const main = page.getByRole('main');
  const add = main.getByRole('button', { name: 'Add net', exact: true });
  const name = main.getByLabel('Gear names');
  const rows = main.getByRole('listitem');
  await gear.click();
  await main.getByRole('radio', { name: 'Net' }).tap();
  await name.fill('North');
  await refuseWrite(page);
  await add.tap();
  await expect(main.getByRole('alert')).toContainText("Couldn't save");
  await expect(name).toHaveValue('North');
  await expect(rows).toHaveCount(0);
  await add.tap();
  await expect(rows).toHaveCount(1);
  await expect(
    rows.getByRole('button', { name: /^North/ })
  ).toHaveAccessibleDescription(/Net/);

  await main.getByRole('button', { name: 'Edit gear North' }).tap();
  const rename = main.getByLabel('Gear name');
  const save = main.getByRole('button', { name: 'Save' });
  await rename.fill('Blue');
  await refuseWrite(page);
  await save.tap();
  await expect(main.getByRole('alert')).toContainText("Couldn't save");
  await expect(rename).toHaveValue('Blue');
  await expect(main.getByText('North', { exact: true })).toBeVisible();
  await save.tap();
  await expect(main.getByRole('alert')).toBeHidden();
  await page.reload();
  await gear.click();
  const board = page.getByRole('list', { name: 'My gear' });
  await expect(board.getByRole('listitem')).toHaveCount(1);
  await expect(board).toContainText('Blue');
  await page.getByRole('button', { name: 'Edit gear Blue' }).tap();
  await main.getByRole('button', { name: 'Remove Blue' }).tap();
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
  await expect(name).toBeVisible();
});

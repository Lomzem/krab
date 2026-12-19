import type { Page } from '@playwright/test';
import { expect, positionReady, storedDrops, test, toastOf } from './fixtures';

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

const addGear = async (page: Page, names: string[]) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add several' }).click();
  await page
    .getByRole('textbox', { name: 'Gear names' })
    .fill(names.join('\n'));
  await page
    .getByRole('button', { name: `Add ${String(names.length)} pots` })
    .click();
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  return page.getByRole('region', { name: 'Drop gear' });
};

test('releasing Drop after the target changes cancels the press', async ({
  page
}) => {
  const dock = await addGear(page, ['East', 'West']);
  await expect(dock.getByRole('button', { name: 'Choose gear' })).toHaveCount(
    0
  );
  await expect(
    dock.locator(
      '[data-slot="scroll-area-scrollbar"][data-orientation="horizontal"]'
    )
  ).toBeHidden();
  await dock.getByRole('button', { name: 'Drop East' }).hover();
  await page.mouse.down();
  await dock.getByRole('radio', { name: 'West' }).press('Space');
  const west = dock.getByRole('button', { name: 'Drop West' });
  await expect(west).toBeVisible();
  await page.mouse.up();
  await expect(dock.getByRole('alert')).toContainText('Drop canceled');
  expect(await storedDrops(page)).toBe(0);
  await west.tap();
  await expect(toastOf(page)).toContainText('West dropped');
});

test('a failed choice stays selected for this session and leaves the saved choice intact', async ({
  page
}) => {
  const dock = await addGear(page, ['East', 'West']);
  await dock.getByRole('radio', { name: 'West' }).tap();
  await refuseWrite(page);
  await dock.getByRole('radio', { name: 'East' }).tap();
  await expect(dock.getByRole('button', { name: 'Drop East' })).toBeVisible();
  await expect(dock.getByRole('alert')).toContainText('this session only');
  await page.reload();
  await expect(dock.getByRole('radio', { name: 'West' })).toBeChecked();
});

test('long gear names stay distinct on the strip and the full list selects without dropping', async ({
  page
}) => {
  const names = [
    'TrapAEastRedZZ',
    'TrapBEastRedZZ',
    'TrapAEastBluZZ',
    'TrapBEastBluZZ',
    'Juniper',
    'Drift',
    'Sage',
    'Red',
    'Blue',
    'Clam',
    'Pine',
    'Cove',
    'Northern scallop buoy near the old lighthouse red',
    'Northern scallop buoy near the old lighthouse blue'
  ];
  await page.setViewportSize({ width: 320, height: 640 });
  const dock = await addGear(page, names);
  await dock.getByRole('button', { name: 'Next drop' }).tap();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Depth').fill('45');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  const choices = dock.getByRole('radio');
  await expect(choices).toHaveCount(names.length);
  expect(new Set(await choices.allInnerTexts()).size).toBe(names.length);
  const clipped = await choices.evaluateAll((options) => {
    for (const option of options) {
      for (const node of option.querySelectorAll('*')) {
        if (node.getBoundingClientRect().width <= 1) continue;
        if (node.clientWidth && node.scrollWidth > node.clientWidth + 1)
          return node.textContent;
      }
    }
    return null;
  });
  expect(clipped).toBeNull();
  const scrollbar = dock.locator(
    '[data-slot="scroll-area-scrollbar"][data-orientation="horizontal"]'
  );
  await expect(scrollbar).toBeVisible();
  await expect(scrollbar).toHaveAttribute('data-visible', '');
  const thumb = scrollbar.locator('[data-slot="scroll-area-thumb"]');
  await expect(thumb).toBeVisible();
  const thumbBox = await thumb.boundingBox();
  expect(thumbBox?.width ?? 0).toBeGreaterThan(0);
  const all = dock.getByRole('button', { name: 'Choose gear' });
  await all.tap();
  await expect(sheet.getByRole('button', { name: /^Blue / })).toContainText(
    '45 ft'
  );
  const blue = names[13];
  const choose = sheet.getByRole('button', { name: blue });
  await expect(choose).toContainText('Available');
  await choose.tap();
  await expect(sheet).toBeHidden();
  await expect(all).toBeFocused();
  expect(await storedDrops(page)).toBe(0);
  await dock.getByRole('button', { name: 'Drop ' + blue, exact: true }).tap();
  await expect(toastOf(page)).toContainText(blue + ' dropped');
  await all.tap();
  await expect(sheet.getByRole('button', { name: blue })).toHaveCount(0);
});

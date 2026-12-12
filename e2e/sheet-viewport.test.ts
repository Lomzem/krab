import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';

const aboveKeyboard = (sheet: Element) => {
  const viewport = window.visualViewport;
  if (!viewport) return false;
  const { top, bottom } = sheet.getBoundingClientRect();
  return (
    top >= viewport.offsetTop - 1 &&
    Math.abs(bottom - viewport.offsetTop - viewport.height) <= 1
  );
};

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).tap();
});

const openNextDrop = async (page: Page) => {
  await page.getByRole('button', { name: 'Next drop' }).tap();
  await expect(page.getByRole('dialog')).toBeVisible();
};

const expectEntrySize = async (field: Locator) => {
  const size = await field.evaluate((input) =>
    parseFloat(getComputedStyle(input).fontSize)
  );
  expect.soft(size, field.toString()).toBeGreaterThanOrEqual(17);
};

test('entry fields use at least 17 px type and the page allows pinch zoom', async ({
  page
}) => {
  await openNextDrop(page);
  const viewport = page.locator('meta[name="viewport"]');
  await expect(viewport).toHaveAttribute('content', /width=device-width/);
  await expect(viewport).not.toHaveAttribute(
    'content',
    /maximum-scale|user-scalable\s*=\s*(no|0)/i
  );
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByLabel('Depth')).not.toBeFocused();
  await sheet.getByRole('button', { name: 'Add notes' }).tap();
  for (const label of ['Depth', 'Label', 'Notes']) {
    await expectEntrySize(sheet.getByLabel(label));
  }
});

const showKeyboard = async (page: Page, field: Locator, action: Locator) => {
  await expect(field).toBeVisible();
  await expect(field).not.toBeFocused();
  await expectEntrySize(field);
  await field.tap();
  await expect(field).toBeFocused();
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    Object.defineProperties(viewport, {
      height: { value: 280 },
      offsetTop: { value: 48 }
    });
    viewport.dispatchEvent(new Event('resize'));
  });
  const sheet = page.getByRole('dialog');
  await expect.poll(() => sheet.evaluate(aboveKeyboard)).toBe(true);
  await expect(field).toBeInViewport({ ratio: 1 });
  await expect(action).toBeInViewport({ ratio: 1 });
};

test('a keyboard that pans and shrinks the visual viewport leaves the field and Save reachable', async ({
  page
}) => {
  await openNextDrop(page);
  const sheet = page.getByRole('dialog');
  const save = sheet.getByRole('button', { name: 'Save' });
  await showKeyboard(page, sheet.getByLabel('Label'), save);
  await page.keyboard.type('West');
  await save.tap();
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Next drop ready' })
  ).toBeVisible();
});

test('My gear keeps Add steady and Rename reachable above the keyboard', async ({
  page
}) => {
  await page.getByRole('tab', { name: 'Gear', exact: true }).tap();
  await page.getByRole('button', { name: 'Add gear' }).tap();
  const sheet = page.getByRole('dialog');
  const field = sheet.getByLabel('Gear name');
  const add = sheet.getByRole('button', { name: 'Add', exact: true });
  await showKeyboard(page, field, add);
  const position = await field.boundingBox();
  for (const name of ['One', 'Two', 'Three', 'Four']) {
    await page.keyboard.type(name);
    await add.tap();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    expect(await field.boundingBox()).toEqual(position);
    await expect(add).toBeInViewport({ ratio: 1 });
  }
  await sheet.getByRole('button', { name: 'Rename Four' }).tap();
  const rename = sheet.getByLabel('New name');
  const save = sheet.getByRole('button', { name: 'Save' });
  await showKeyboard(page, rename, save);
  await rename.fill('North');
  await save.tap();
  const renamed = sheet.getByRole('button', { name: 'Rename North' });
  await expect(renamed).toBeFocused();
  await expect(renamed).toBeInViewport({ ratio: 1 });
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(sheet).toBeHidden();
});

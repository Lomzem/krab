import type { Locator, Page } from '@playwright/test';
import { expect, positionReady, test, toastOf } from './fixtures';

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
  await simulateKeyboard(page);
  const sheet = page.getByRole('dialog');
  await expect.poll(() => sheet.evaluate(aboveKeyboard)).toBe(true);
  await expect(field).toBeInViewport({ ratio: 1 });
  await expect(action).toBeInViewport({ ratio: 1 });
};

const simulateKeyboard = (page: Page) =>
  page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    Object.defineProperties(viewport, {
      height: { value: 280, configurable: true },
      offsetTop: { value: 48, configurable: true }
    });
    viewport.dispatchEvent(new Event('resize'));
  });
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

const inVisualViewport = (element: Element) => {
  const viewport = window.visualViewport;
  if (!viewport) return false;
  const { top, bottom } = element.getBoundingClientRect();
  return (
    top >= viewport.offsetTop && bottom <= viewport.offsetTop + viewport.height
  );
};

test('Gear keeps multiline entry steady and Save reachable above the keyboard', async ({
  page
}) => {
  await page.getByRole('tab', { name: 'Gear', exact: true }).tap();
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  const single = page.getByLabel('Gear name', { exact: true });
  await expect(single).toBeFocused();
  await expectEntrySize(single);
  await page.getByRole('button', { name: 'Add several' }).tap();
  const field = page.getByRole('textbox', { name: 'Gear names' });
  await expectEntrySize(field);
  await field.tap();
  await simulateKeyboard(page);
  const add = page.getByRole('button', { name: /^Add .*pot/ });
  await expect.poll(() => add.evaluate(inVisualViewport)).toBe(true);
  const position = await field.boundingBox();
  for (const name of ['One', 'Two', 'Three', 'Four']) {
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await expect(field).toBeFocused();
    expect(await field.boundingBox()).toEqual(position);
    expect(await field.evaluate(inVisualViewport)).toBe(true);
    expect(await add.evaluate(inVisualViewport)).toBe(true);
  }
  await expect(field).toHaveValue('One\nTwo\nThree\nFour\n');
  await page.getByRole('button', { name: 'Add 4 pots' }).tap();
  await page
    .getByRole('list', { name: 'My gear' })
    .getByRole('button', { name: /^Four\b/ })
    .tap();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Name and type' }).tap();
  const rename = sheet.getByLabel('Gear name', { exact: true });
  const remove = sheet.getByRole('button', { name: 'Remove Four' });
  const save = sheet.getByRole('button', { name: 'Save', exact: true });
  await expectEntrySize(rename);
  await rename.tap();
  await expect(rename).toBeFocused();
  await simulateKeyboard(page);
  await expect.poll(() => sheet.evaluate(aboveKeyboard)).toBe(true);
  await expect.poll(() => save.evaluate(inVisualViewport)).toBe(true);
  await expect.poll(() => rename.evaluate(inVisualViewport)).toBe(true);
  await remove.scrollIntoViewIfNeeded();
  await expect.poll(() => remove.evaluate(inVisualViewport)).toBe(true);
  await rename.fill('North');
  await save.tap();
  await expect(sheet).toBeHidden();
  const renamed = page
    .getByRole('list', { name: 'My gear' })
    .getByRole('button', { name: /^North\b/ });
  await expect(renamed).toBeFocused();
  await expect(renamed).toBeInViewport({ ratio: 1 });
});

test('Map filter, End trip and Account move focus inside on their first open while their code loads', async ({
  page
}) => {
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).tap();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');

  const filter = page.getByRole('dialog', { name: 'Map filter' });
  await page
    .getByRole('region', { name: 'Map', exact: true })
    .getByRole('button', { name: /^Filter/ })
    .click();
  await expect(filter.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(filter).toBeHidden();

  const ask = page.getByRole('alertdialog', { name: 'End trip?' });
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'End trip' }).click();
  const keep = ask.getByRole('button', { name: 'Keep trip going' });
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(ask).toBeHidden();

  const account = page.getByRole('dialog', { name: 'Account' });
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Account/ })
    .click();
  await expect(account.getByRole('button', { name: 'Close' })).toBeFocused();
});

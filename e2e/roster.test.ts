import { strict as assert } from 'node:assert';
import type { Locator, Page } from '@playwright/test';
import { MADE_UP_SEA } from '../playwright.config';
import { contrastRatio, expectAccessibleInBothThemes } from './accessibility';
import {
  crabs,
  expect,
  inNaturalOrder,
  positionReady,
  storedCollections,
  storedDrops,
  storedPlacements,
  tapsDuring,
  test,
  toastOf
} from './fixtures';
import { deliverFix, holdFixes } from './held-geolocation';

const start = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
};

const sheetOf = (page: Page) => page.getByRole('dialog');

const dropRegion = (page: Page) =>
  page.getByRole('region', { name: 'Drop gear' });

const addRosterGear = async (page: Page, name: string, kind: 'Pot' | 'Net') => {
  await page.getByRole('button', { name: 'Add gear', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add gear' });
  await dialog.getByRole('radio', { name: kind, exact: true }).click();
  await dialog.getByLabel('Gear name', { exact: true }).fill(name);
  await dialog
    .getByRole('button', { name: `Add ${kind.toLowerCase()}`, exact: true })
    .click();
};

test('Share trip and Join trip split the width of the Gear list', async ({
  page
}) => {
  test.skip(
    !process.env.PUBLIC_CONVEX_URL || !process.env.PUBLIC_CLERK_PUBLISHABLE_KEY,
    'Requires both trip actions'
  );
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page);
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  await gear.click();
  await addRosterGear(page, 'East', 'Pot');
  const list = await page.getByRole('list', { name: 'My gear' }).boundingBox();
  const share = await page
    .getByRole('button', { name: 'Share trip' })
    .boundingBox();
  const join = await page
    .getByRole('button', { name: 'Join trip' })
    .boundingBox();
  assert(share && join && list, 'Missing Gear list or trip actions');
  expect(share.width).toBeCloseTo(join.width, 0);
  expect(share.height).toBe(join.height);
  expect(share.y).toBe(join.y);
  expect(share.x).toBeCloseTo(list.x, 0);
  expect(join.x + join.width).toBeCloseTo(list.x + list.width, 0);
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await dropRegion(page).getByRole('button', { name: 'Drop East' }).tap();
  await expect(toastOf(page)).toContainText('East dropped');
  await gear.click();
  const end = await page
    .getByRole('button', { name: 'End trip' })
    .boundingBox();
  assert(end);
  expect(end.height).toBe(share.height);
  expect(end.x + end.width).toBeCloseTo(list.x + list.width, 0);
  for (const name of ['Share trip', 'Join trip']) {
    const box = await page
      .getByRole('button', { name, exact: true })
      .boundingBox();
    assert(box, name);
    expect(box.y).toBe(end.y);
    expect(box.height).toBe(share.height);
    expect(box.x + box.width).toBeLessThan(end.x);
  }
});

test('Pot and Net selection stands out in both themes in Next drop and Gear', async ({
  page
}) => {
  const sheet = sheetOf(page);
  const colors = (radio: Element) => {
    let surface = radio;
    while (
      surface.parentElement &&
      getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)'
    )
      surface = surface.parentElement;
    return {
      fill: getComputedStyle(surface).backgroundColor,
      text: getComputedStyle(radio).color
    };
  };
  const checkSelection = async (scope: Locator) => {
    const pot = scope.getByRole('radio', { name: 'Pot', exact: true });
    const net = scope.getByRole('radio', { name: 'Net', exact: true });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const choice of [net, pot]) {
        await expect(choice).not.toBeChecked();
        const idle = await choice.evaluate(colors);
        await choice.click();
        await expect(choice).toBeChecked();
        const selected = await choice.evaluate(colors);
        expect(contrastRatio(selected.fill, idle.fill)).toBeGreaterThanOrEqual(
          3
        );
        for (const { text, fill } of [selected, idle])
          expect(contrastRatio(text, fill)).toBeGreaterThanOrEqual(4.5);
      }
    }
  };

  await start(page);
  await dropRegion(page).getByRole('button', { name: 'Next drop' }).click();
  await checkSelection(sheet);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add gear', exact: true }).click();
  await checkSelection(sheet);
});

test('keeps a single gear draft across modes and tabs and saves it with Enter', async ({
  page
}) => {
  await start(page);
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  await gear.tap();
  const open = page.getByRole('button', { name: 'Add gear', exact: true });
  await expect(page.getByLabel('Gear name')).toBeHidden();
  await expect(open).toBeVisible();
  await open.tap();
  await expect(page.getByRole('dialog', { name: 'Add gear' })).toBeVisible();
  const field = page.getByLabel('Gear name', { exact: true });
  const list = page.getByLabel('Gear names', { exact: true });
  await expect(field).toBeVisible();
  await expect(field).toBeFocused();
  await page.getByRole('radio', { name: 'Net', exact: true }).tap();
  await field.fill('West');
  await page.getByRole('button', { name: 'Add several' }).tap();
  await expect(list).toBeFocused();
  await expect(list).toHaveValue('West');
  await page.getByRole('button', { name: 'Add one', exact: true }).tap();
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  const resume = page.getByRole('button', { name: 'Resume draft' });
  await expect(resume).toBeFocused();
  await page.getByRole('tab', { name: 'Map', exact: true }).tap();
  await gear.tap();
  await resume.tap();
  await expect(field).toHaveValue('West');
  await expect(page.getByRole('button', { name: 'Add net' })).toBeVisible();
  await field.press('Enter');
  const board = page.getByRole('list', { name: 'My gear' });
  await expect(
    board.getByRole('button', { name: /^West/ })
  ).toHaveAccessibleDescription(/^Net\b/);
  await page.getByRole('button', { name: 'Add gear' }).tap();
  await expect(field).toBeFocused();
  await field.fill('west');
  await field.press('Enter');
  await expect(sheetOf(page).getByRole('alert')).toContainText('west');
  await expect(
    page
      .getByRole('list', { name: 'My gear', includeHidden: true })
      .getByRole('listitem', { includeHidden: true })
  ).toHaveCount(1);
  await page.keyboard.insertText('East');
  await expect(field).toHaveValue('East');
  await field.press('Enter');
  await expect(board.getByRole('listitem')).toContainText(['East', 'West']);
});

test('pasting multiple names into Gear name adds separate items', async ({
  page
}) => {
  await start(page);
  await page.getByRole('tab', { name: 'Gear', exact: true }).tap();
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  const field = page.getByLabel('Gear name', { exact: true });
  await field.fill('Bay');
  await field.press('End');
  await field.evaluate((input) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', ' 1\r\nBay 2');
    input.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, clipboardData })
    );
  });
  const list = page.getByLabel('Gear names', { exact: true });
  await expect(list).toBeFocused();
  await expect(list).toHaveValue('Bay 1\nBay 2');
  await expect(
    page.getByRole('button', { name: 'Add one', exact: true })
  ).toBeHidden();
  await page.getByRole('button', { name: 'Add 2 pots' }).tap();
  const board = page.getByRole('list', { name: 'My gear' });
  await expect(board.getByRole('listitem')).toContainText(['Bay 1', 'Bay 2']);
});

test('adds one list at 320px, selects a duplicate for correction and keeps drafts across tabs', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page);
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  await gear.tap();
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  await page.getByRole('button', { name: 'Add several' }).tap();
  const field = page.getByLabel('Gear names', { exact: true });
  const board = page.getByRole('list', { name: 'My gear' });
  const names = [
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Bluejay near scallop buoy by anchorage #13',
    'Bluejay near scallop buoy by anchorage #14'
  ];
  await field.tap();
  await page.keyboard.insertText(names.join('\n') + '\n  sIX  ');
  await page.getByRole('button', { name: 'Add 15 pots' }).tap();
  const sheet = sheetOf(page);
  await expect(sheet.getByRole('alert')).toContainText('sIX');
  await expect(board).toHaveCount(0);
  await expect(field).toBeFocused();
  const lastLineVisible = (el: Element) => {
    const style = getComputedStyle(el);
    const leading = parseFloat(style.lineHeight) - parseFloat(style.fontSize);
    const hidden = el.scrollHeight - el.scrollTop - el.clientHeight;
    return hidden <= parseFloat(style.paddingBottom) + leading / 2;
  };
  await expect.poll(() => field.evaluate(lastLineVisible)).toBe(true);
  await page.keyboard.press('Backspace');
  await sheet
    .getByRole('button', { name: 'Close', exact: true })
    .tap({ scroll: 'none' });
  await expect(sheet).toBeHidden();
  await page.getByRole('tab', { name: 'Map', exact: true }).tap();
  await gear.tap();
  await page.getByRole('button', { name: 'Resume draft', exact: true }).tap();
  await expect(field).toHaveValue(names.join('\n') + '\n    ');
  await page.getByRole('button', { name: 'Add 14 pots' }).tap();
  const rows = board.getByRole('listitem');
  await expect(rows).toHaveCount(14);
  await expect(rows).toContainText(inNaturalOrder(names));
  const sevenRow = board.getByRole('button', { name: /^Seven\b/ });
  await sevenRow.tap();
  await expect(sheet.getByRole('heading', { name: 'Seven' })).toBeVisible();
  const identityToggle = sheet.getByRole('button', { name: 'Name and type' });
  await expect(identityToggle).toHaveAttribute('aria-expanded', 'false');
  await identityToggle.tap();
  const rename = sheet.getByRole('textbox', { name: 'Gear name', exact: true });
  await expect(rename).toBeInViewport({ ratio: 1 });
  await rename.fill(' Six ');
  await sheet.getByRole('button', { name: 'Save', exact: true }).tap();
  await expect(sheet.getByRole('alert')).toHaveText('Name already used');
  await expect(rename).toBeFocused();
  await rename.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(rename).toHaveValue(' Six ');
  await rename.press('Escape');
  await page
    .getByRole('alertdialog', { name: 'Unsaved changes' })
    .getByRole('button', { name: 'Discard changes', exact: true })
    .tap();
  await expect(sheet).toBeHidden();
  await expect(sevenRow).toBeFocused();

  await sevenRow.tap();
  await identityToggle.tap();
  const net = sheet.getByRole('radio', { name: 'Net' });
  await expect(rename).toHaveValue('Seven');
  await expect(net).not.toBeChecked();
  await net.tap();
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog', { name: 'Unsaved changes' })
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click();
  await expect(sheet).toBeHidden();
  await expect(sevenRow).toBeFocused();
  await expect(sevenRow).toHaveAccessibleDescription(/^Pot\b/);

  await board.getByRole('button', { name: /^Six\b/ }).click();
  await identityToggle.tap();
  await sheet.getByRole('button', { name: 'Remove Six' }).tap();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Remove', exact: true })
    .tap();
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(sheet).toBeHidden();
  await expect(board.getByRole('button', { name: /^Ten\b/ })).toBeFocused();

  await page.getByRole('button', { name: 'Search', exact: true }).tap();
  const search = page.getByRole('textbox', { name: 'Search gear' });
  await search.fill('#14');
  await expect(rows).toHaveCount(1);
  await expect(rows.getByText(names[13], { exact: true })).toBeInViewport({
    ratio: 0.99
  });
  await rows.getByRole('button').first().tap();
  await identityToggle.tap();
  await rename.fill('Bluejay');
  await sheet.getByRole('radio', { name: 'Net' }).tap();
  await sheet.getByRole('button', { name: 'Save', exact: true }).tap();
  await expect(sheet).toBeHidden();
  const bluejay = board.getByRole('button', {
    name: 'Bluejay Available Prepare',
    exact: true
  });
  await expect(bluejay).toBeFocused();
  await expect(bluejay).toHaveAccessibleDescription(/^Net\b/);
  const row = await bluejay.evaluateHandle((el) => el);
  const rowTop = () => row.evaluate((el) => el.getBoundingClientRect().top);
  const top = await rowTop();
  await page.getByRole('button', { name: 'Add gear' }).tap();
  const draft = page.getByLabel('Gear name', { exact: true });
  await expect(draft).toBeFocused();
  await draft.fill('Harbor');
  expect(await rowTop()).toBe(top);
  await page.touchscreen.tap(16, 16);
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Resume draft' })
  ).toBeFocused();
  expect(await rowTop()).toBe(top);
  await page.getByRole('button', { name: 'Resume draft' }).tap();
  await expect(draft).toHaveValue('Harbor');
  await page.getByRole('button', { name: 'Add pot', exact: true }).tap();
  const harbor = rows.filter({ hasText: 'Harbor' });
  await expect(harbor).toHaveCount(1);
  await expect(harbor).toBeInViewport({ ratio: 0.99 });
});

test('shows the whole prepared row above the tabs on return to Gear', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page);
  await page.getByRole('tab', { name: 'Gear', exact: true }).tap();
  const names = Array.from({ length: 14 }, (_, i) => `Pot ${String(i + 1)}`);
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  await page.getByRole('button', { name: 'Add several' }).tap();
  await page.getByLabel('Gear names').fill(names.join('\n'));
  await page.getByRole('button', { name: 'Add 14 pots' }).tap();
  const row = page
    .getByRole('list', { name: 'My gear' })
    .getByRole('listitem')
    .last();
  const prepare = row.getByRole('button', { name: /^Pot 14/ });
  await row.evaluate((el) => {
    el.scrollIntoView({ block: 'end' });
  });
  await prepare.tap();
  const sheet = sheetOf(page);
  await sheet.getByLabel('Depth').fill('70');
  await sheet.getByRole('combobox', { name: 'Bait' }).fill('Herring');
  await page.keyboard.press('Enter');
  await expect(sheet).toBeHidden();
  await expect(prepare).toBeFocused();
  await expect(prepare).toContainText('Herring · 70 ft');
  await expect(row).toBeInViewport({ ratio: 1 });
});

test('configures arbitrary named gear, prepares and renames without a duplicate label, drops in one tap with undo, tracks fixed board order and collect, and blocks generic drops when all gear is in water', async ({
  page,
  context
}) => {
  const sheet = sheetOf(page);
  const bar = dropRegion(page);
  const gearTab = page.getByRole('tab', { name: 'Gear', exact: true });
  const mapTab = page.getByRole('tab', { name: 'Map', exact: true });

  await start(page);
  const emptyNext = bar.getByRole('button', { name: 'Next drop' });
  await expect(emptyNext).toContainText('Next');
  await expect(emptyNext).toContainText('drop');
  await expect(bar.getByRole('button', { name: 'Drop pot' })).toBeVisible();

  await gearTab.click();
  await expect(page.getByText('Nothing in the water')).toBeVisible();
  await expect(page.getByRole('button', { name: 'My gear' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  await expect(page.getByLabel('Gear name', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Add pot', exact: true }).click();
  await expect(page.getByText('Enter a name')).toBeVisible();

  await sheet.getByLabel('Gear name', { exact: true }).fill('Big red');
  await sheet.getByRole('button', { name: 'Add pot', exact: true }).click();
  await addRosterGear(page, 'North hoop', 'Net');
  await addRosterGear(page, 'big RED', 'Net');
  await expect(
    page.getByRole('alert').filter({ hasText: 'big RED' })
  ).toBeVisible();
  await expectAccessibleInBothThemes(page);

  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Gear name')).toBeHidden();
  await page.reload();
  await gearTab.click();
  const board = page.getByRole('list', { name: 'My gear' });
  const items = board.getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Big red');
  await expect(items.nth(0)).toContainText('Available');
  await expect(items.nth(1)).toContainText('North hoop');
  await expect(items.nth(1)).toContainText('Available');

  await board.getByRole('button', { name: /^North hoop/ }).click();
  await expect(
    sheet.getByRole('heading', { name: 'North hoop' })
  ).toBeVisible();
  await expect(sheet.getByLabel('Label')).toHaveCount(0);
  await expect(sheet.getByRole('radiogroup', { name: 'Gear' })).toHaveCount(0);
  await sheet.getByRole('combobox', { name: 'Bait' }).fill('Squid');
  await sheet.getByLabel('Depth').fill('45');
  await sheet.getByRole('button', { name: 'Add notes' }).click();
  await sheet.getByLabel('Notes').fill('by rock');
  await expectAccessibleInBothThemes(page);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();

  await expect(items.nth(0)).toContainText('Big red');
  await expect(items.nth(1)).toContainText('North hoop');
  await expect(items.nth(1)).toContainText('Ready');
  await expect(items.nth(1)).toContainText('Squid · 45 ft');
  await expect(items.nth(1)).toContainText('Edit');
  await expect(items.nth(1)).not.toContainText('Edit prep');
  await page.getByRole('button', { name: 'Ready 1' }).tap();
  await expect(items).toHaveCount(1);
  await expect(items).toContainText('North hoop');
  await page.getByRole('button', { name: 'Available 1' }).tap();
  await expect(items).toContainText('Big red');
  await page.getByRole('button', { name: 'All 2' }).tap();

  const northRow = board.getByRole('button', { name: /^North hoop\b/ });
  const identityToggle = sheet.getByRole('button', { name: 'Name and type' });
  const field = sheet.getByLabel('Gear name', { exact: true });
  await northRow.tap();
  await expect(identityToggle).toHaveAttribute('aria-expanded', 'false');
  await identityToggle.tap();
  await expect(field).toHaveValue('North hoop');
  await field.fill(' big RED ');
  await field.press('Enter');
  await expect(sheet.getByText('Name already used')).toBeVisible();
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog', { name: 'Unsaved changes' })
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click();
  await expect(sheet).toBeHidden();
  await expect(northRow).toBeFocused();
  await page.keyboard.press('Enter');
  await identityToggle.tap();
  await expect(field).toHaveValue('North hoop');
  await field.fill(' North ring ');
  await field.press('Enter');
  await expect(sheet).toBeHidden();
  await expect(
    board.getByRole('button', { name: /^North ring\b/ })
  ).toBeFocused();
  await expect(
    board.getByRole('button', { name: /^North ring\b/ })
  ).toContainText('Ready');
  await expect(
    board.getByRole('button', { name: /^North ring\b/ })
  ).toContainText('Squid · 45 ft');

  await page.reload();
  await context.setGeolocation({ ...MADE_UP_SEA, accuracy: 8 });
  await positionReady(page);

  const gearRadios = bar.getByRole('radiogroup', { name: 'Gear to drop' });
  await expect(
    gearRadios.getByRole('radio', { name: 'Big red' })
  ).toBeVisible();
  const northRadio = gearRadios.getByRole('radio', {
    name: 'North ring, ready'
  });
  await expect(northRadio).toBeChecked();
  const radioBox = await northRadio.boundingBox();
  expect(radioBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(radioBox?.width ?? 0).toBeGreaterThanOrEqual(44);
  await expect(
    bar.getByRole('button', { name: 'Next drop ready' })
  ).toBeVisible();
  await expect(
    bar.getByRole('button', { name: 'Drop North ring' })
  ).toBeVisible();
  await expectAccessibleInBothThemes(page);

  const dropTaps = await tapsDuring(page, async () => {
    await bar.getByRole('button', { name: 'Drop North ring' }).tap();
    await expect(toastOf(page)).toContainText('North ring dropped');
  });
  expect(dropTaps, 'taps to drop prepared named gear').toBe(1);
  await expect(bar.getByRole('button', { name: 'Drop Big red' })).toBeVisible();

  await toastOf(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toastOf(page)).toContainText('North ring removed');
  await expect(
    bar.getByRole('button', { name: 'Drop North ring' })
  ).toBeVisible();
  await expect(
    bar.getByRole('button', { name: 'Next drop ready' })
  ).toBeVisible();
  await bar.getByRole('button', { name: 'Next drop ready' }).click();
  await expect(sheet.getByLabel('Depth')).toHaveValue('45');
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue(
    'Squid'
  );
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await bar.getByRole('button', { name: 'Drop North ring' }).click();
  await expect(toastOf(page)).toContainText('North ring dropped');
  await bar.getByRole('button', { name: 'Drop Big red' }).click();
  await expect(toastOf(page)).toContainText('Big red dropped');

  await expect(bar.getByText('All gear in water')).toBeVisible();
  await expect(bar.getByRole('button', { name: /^Drop / })).toHaveCount(0);

  await gearTab.click();
  await expect(items.nth(0)).toContainText('Big red');
  await expect(page.getByRole('button', { name: 'In water 2' })).toBeVisible();
  await expect(items.nth(0)).toContainText('in the water');
  await expect(items.nth(1)).toContainText('North ring');
  await expect(items.nth(1)).toContainText('in the water');
  await expect(items.nth(1)).toContainText('Squid · 45 ft');
  await expectAccessibleInBothThemes(page);

  await board.getByRole('button', { name: /^North ring/ }).click();
  await expect(
    sheet.getByRole('heading', { name: 'North ring' })
  ).toBeVisible();
  await expect(sheet.getByLabel('Depth')).toHaveValue('45');
  await expect(sheet.getByRole('textbox', { name: 'Label' })).toHaveCount(0);
  await expect(sheet.getByLabel('Notes')).toHaveValue('by rock');
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue(
    'Squid'
  );
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await expect(items.nth(1)).toContainText('North ring');
  await expect(items.nth(1)).toContainText('Available');
  const collected = page.getByRole('region', { name: 'Collected' });
  await expect(collected.getByRole('listitem')).toHaveCount(0);
  await page.getByRole('button', { name: 'Available 1' }).click();
  await expect(collected).toBeHidden();
  await page.getByRole('button', { name: 'All 2' }).click();
  await collected.getByRole('button', { name: 'Collected 1' }).click();
  await expect(
    collected.getByRole('listitem').getByRole('button')
  ).toHaveAccessibleName('North ring Catch not recorded Squid · 45 ft');

  await mapTab.click();
  await expect(
    bar.getByRole('button', { name: 'Drop North ring' })
  ).toBeVisible();
});

test('a double tap drops one named trap and a deliberate selection works immediately', async ({
  page
}) => {
  await page.clock.install({ time: new Date('2031-03-04T05:00:00Z') });
  await holdFixes(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  for (const name of ['East', 'West', 'North'])
    await addRosterGear(page, name, 'Pot');
  await expect(page.getByLabel('Gear name')).toBeHidden();
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await page.clock.pauseAt(new Date('2031-03-04T06:00:00Z'));
  await deliverFix(page, MADE_UP_SEA);

  const bar = dropRegion(page);
  const north = bar.getByRole('button', { name: 'Drop North' });
  await bar.getByRole('button', { name: 'Drop East' }).tap();
  await expect
    .poll(async () => {
      await page.clock.runFor(0);
      return north.isVisible();
    })
    .toBe(true);
  await page.clock.runFor(120);
  await north.tap();
  await page.clock.runFor(0);
  expect(await storedDrops(page)).toBe(1);
  await expect(toastOf(page)).toContainText('East dropped');

  await bar.getByRole('radio', { name: 'West' }).tap();
  await bar.getByRole('button', { name: 'Drop West' }).tap();
  await expect.poll(() => storedDrops(page)).toBe(2);
  await expect(north).toBeVisible();
});

test('two same-minute pot catches stay distinct when a prepared net takes the same name', async ({
  page
}) => {
  const sheet = sheetOf(page);
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  await holdFixes(page);
  await page.clock.install({ time: new Date('2026-06-01T10:00:00Z') });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, MADE_UP_SEA);
  await gear.click();
  await addRosterGear(page, 'Red', 'Pot');
  const dropAndOpen = async () => {
    await page.getByRole('tab', { name: 'Map', exact: true }).click();
    await dropRegion(page).getByRole('button', { name: 'Drop Red' }).click();
    await expect(toastOf(page)).toContainText('Red dropped');
    await gear.click();
    await page.getByRole('button', { name: /Red .*in the water/i }).click();
  };
  const collect = async () => {
    await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
    await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  };
  for (let i = 0; i < 2; i += 1) {
    await dropAndOpen();
    await collect();
  }
  const collected = page.getByRole('region', { name: 'Collected' });
  const first = collected.getByRole('button', {
    name: 'Red Soak 1 Catch not recorded'
  });
  const second = collected.getByRole('button', {
    name: 'Red Soak 2 Catch not recorded'
  });
  await collected.getByRole('button', { name: 'Collected 2' }).click();
  await expect(first.getByText('Soak 1')).toBeVisible();
  await expect(second.getByText('Soak 2')).toBeVisible();
  await first.click();
  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(second).toBeVisible();
  expect(await storedCollections(page)).toEqual([
    { collected: true, catch: crabs(1, 0) },
    { collected: true, catch: null }
  ]);

  await page
    .getByRole('list', { name: 'My gear' })
    .getByRole('button', { name: /^Red\b/ })
    .click();
  await sheet.getByRole('button', { name: 'Name and type' }).click();
  await sheet.getByRole('button', { name: 'Remove Red' }).click();
  const alert = page.getByRole('alertdialog');
  await alert.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(alert).toBeHidden();
  await expect(sheet).toBeHidden();
  await addRosterGear(page, 'Red', 'Net');
  await page
    .getByRole('list', { name: 'My gear' })
    .getByRole('button', { name: /^Red/ })
    .click();
  await sheet.getByLabel('Depth').fill('70');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await second.click();
  await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeVisible();
  await expect
    .soft(sheet.getByRole('button', { name: /Drop .*again/ }))
    .toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await dropAndOpen();
  await expect(sheet.getByLabel('Depth')).toHaveValue('70');
  expect((await storedPlacements(page)).map(({ kind }) => kind)).toEqual([
    'pot',
    'pot',
    'net'
  ]);
  await collect();
  await second.click();
  await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Undo collect' })).toHaveCount(
    0
  );
});

test('clears prepared gear, guards active gear removal, and keeps the distance visible at 200% zoom after the roster is emptied', async ({
  page,
  context
}) => {
  const sheet = sheetOf(page);
  const bar = dropRegion(page);
  const gearTab = page.getByRole('tab', { name: 'Gear', exact: true });
  const mapTab = page.getByRole('tab', { name: 'Map', exact: true });

  await start(page);
  await gearTab.click();
  await addRosterGear(page, 'Red buoy at the pier', 'Pot');
  await addRosterGear(page, 'West ring at the reef', 'Net');
  await expect(page.getByLabel('Gear name')).toBeHidden();

  const board = page.getByRole('list', { name: 'My gear' });
  await board.getByRole('button', { name: /^West ring/ }).click();
  await sheet.getByLabel('Depth').fill('30');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(board.getByRole('button', { name: /^West ring/ })).toContainText(
    'Ready'
  );

  const alert = page.getByRole('alertdialog');
  await board.getByRole('button', { name: /^West ring/ }).click();
  await sheet.getByRole('button', { name: 'Name and type' }).click();
  await sheet.getByRole('button', { name: 'Remove West ring' }).click();
  await expect(alert.getByRole('button', { name: 'Keep gear' })).toBeFocused();
  await expect(alert.getByText('Still in the water')).toHaveCount(0);
  await expect(alert).toContainText('Also removes saved preparation');
  await alert.getByRole('button', { name: 'Keep gear' }).click();
  await expect(alert).toBeHidden();
  await expect(sheet.getByLabel('Depth')).toHaveValue('30');
  await sheet.getByRole('button', { name: 'Clear preparation' }).click();
  await expect(sheet).toBeHidden();
  await expect(board.getByRole('button', { name: /^West ring/ })).toContainText(
    'Available'
  );

  await mapTab.click();
  const west = bar.getByRole('radio', { name: /^West ring/ });
  await west.click();
  await page.reload();
  await expect(west).toBeChecked();
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(west).toBeInViewport({ ratio: 0.99 });
  await page.setViewportSize({ width: 852, height: 300 });
  const mapHeight = await page
    .getByRole('region', { name: 'Map view' })
    .boundingBox();
  expect(mapHeight?.height ?? 0).toBeGreaterThanOrEqual(120);
  await bar
    .getByRole('radiogroup', { name: 'Gear to drop' })
    .getByRole('radio', { name: 'Red buoy' })
    .click();
  await bar.getByRole('button', { name: 'Drop Red buoy' }).click();
  await expect(toastOf(page)).toContainText('Red buoy at the pier dropped');
  await page.setViewportSize({ width: 393, height: 852 });

  await gearTab.click();
  const deployed = board.getByRole('listitem').filter({ hasText: 'Red buoy' });
  await expect(deployed).toContainText('in the water');
  await expect(deployed.getByRole('button', { name: /Prepare/ })).toHaveCount(
    0
  );
  const placements = await storedPlacements(page);
  expect(placements).toMatchObject([
    { kind: 'pot', lat: MADE_UP_SEA.latitude }
  ]);
  await board.getByRole('button', { name: /^West ring/ }).click();
  await sheet.getByRole('button', { name: 'Name and type' }).click();
  await sheet
    .getByLabel('Gear name', { exact: true })
    .fill('West ring renamed');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(
    board.getByRole('button', { name: /^West ring renamed/ })
  ).toBeFocused();
  await expect(
    board.getByRole('button', { name: /^West ring renamed/ })
  ).toContainText('Available');
  expect(await storedPlacements(page)).toEqual(placements);
  await page.getByRole('button', { name: 'Remove Red buoy' }).click();
  await expect(alert.getByText('Still in the water')).toBeVisible();
  await expect(
    alert.getByRole('heading', { name: 'Remove Red buoy at the pier?' })
  ).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Keep gear' })).toBeFocused();
  await alert.getByRole('button', { name: 'Keep gear' }).click();
  await expect(alert).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Remove Red buoy' })
  ).toBeVisible();

  await page.getByRole('button', { name: 'Remove Red buoy' }).click();
  await alert.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Remove Red buoy' })
  ).toHaveCount(0);

  await board.getByRole('button', { name: /^West ring renamed/ }).click();
  await sheet.getByRole('button', { name: 'Name and type' }).click();
  await sheet.getByRole('button', { name: 'Remove West ring renamed' }).click();
  await alert.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(alert).toBeHidden();
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Add gear', exact: true })
  ).toBeFocused();

  await expect(
    page.getByRole('main').getByRole('listitem').filter({ hasText: 'Red buoy' })
  ).toBeVisible();

  await mapTab.click();
  await expect(bar.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await gearTab.click();
  await expect(page.getByRole('button', { name: 'Add gear' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await context.setGeolocation({
    ...MADE_UP_SEA,
    latitude: MADE_UP_SEA.latitude + 0.0072
  });
  const row = page.getByRole('button', { name: /Red buoy.*0\.5 miles south/ });
  await expect(row.getByText('0.5 mi', { exact: true })).toBeVisible();
  expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test('sorts gear names naturally across the Gear list, dock strip, Choose gear sheet, and default Drop target', async ({
  page
}) => {
  const seeded = ['C3', 'C2', 'B1', 'C1', 'Pot 10', 'Pot 2'];
  const expected = ['B1', 'C1', 'C2', 'C3', 'Pot 2', 'Pot 10'];
  const gearTab = page.getByRole('tab', { name: 'Gear', exact: true });
  const mapTab = page.getByRole('tab', { name: 'Map', exact: true });
  const bar = dropRegion(page);

  await start(page);
  await gearTab.click();
  await page.getByRole('button', { name: 'Add gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add several' }).click();
  await page.getByLabel('Gear names', { exact: true }).fill(seeded.join('\n'));
  await page.getByRole('button', { name: 'Add 6 pots', exact: true }).click();

  const listItems = page
    .getByRole('list', { name: 'My gear' })
    .getByRole('listitem');
  await expect(listItems).toHaveCount(expected.length);
  await expect(listItems).toContainText(expected);

  await mapTab.click();
  await expect(bar.getByRole('button', { name: 'Drop B1' })).toBeVisible();
  const radios = bar
    .getByRole('radiogroup', { name: 'Gear to drop' })
    .getByRole('radio');
  await expect(radios).toHaveCount(expected.length);
  for (const [index, code] of expected.entries()) {
    await expect(radios.nth(index)).toHaveAccessibleName(code);
  }

  await bar.getByRole('button', { name: 'Choose gear, 6 available' }).click();
  const sheet = sheetOf(page);
  await expect(
    sheet.getByRole('heading', { name: 'Choose gear' })
  ).toBeVisible();
  await expect(sheet.getByRole('listitem')).toContainText(expected);
});

const waitSheetFrame = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      })
  );

const drawerSettled = async (page: Page) => {
  await waitSheetFrame(page);
  await waitSheetFrame(page);
  await page.evaluate(async () => {
    const sheet = document.querySelector<HTMLElement>(
      '[data-slot="drawer-content"]'
    );
    if (!sheet) return;
    const timed = (animation: Animation) =>
      animation.timeline instanceof DocumentTimeline &&
      animation.effect?.getComputedTiming().iterations !== Infinity;
    const wait = (animation: Animation) => animation.finished.catch(() => null);
    await Promise.all(sheet.getAnimations().filter(timed).map(wait));
  });
};

const swipeDismissDrawer = (page: Page) =>
  page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>(
      '[data-slot="drawer-viewport"]'
    );
    if (!viewport || viewport.scrollTop <= 0) return false;
    viewport.scrollTo({ top: 0, behavior: 'instant' });
    return true;
  });

const watchSoloRemovedBanner = (page: Page) =>
  page.evaluate(() => {
    let sawRemovedBanner = false;
    const onMutation = (records: MutationRecord[]) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.textContent?.includes('Removed by crew')) {
            sawRemovedBanner = true;
          }
        }
      }
    };
    const observer = new MutationObserver(onMutation);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
    const finish = () => {
      observer.disconnect();
      return sawRemovedBanner;
    };
    Reflect.set(window, '__checkSoloRemovedBanner', finish);
  });

const readSoloRemovedBanner = (page: Page) =>
  page.evaluate(() => {
    const check = Reflect.get(
      window,
      '__checkSoloRemovedBanner'
    ) as () => boolean;
    return check();
  });

test('unified sheet keeps Clear preparation in place when identity is dirty, keeps identity-only Available, and supports Remove from Map dock', async ({
  page
}) => {
  const sheet = sheetOf(page);
  const bar = dropRegion(page);
  const gearTab = page.getByRole('tab', { name: 'Gear', exact: true });
  const mapTab = page.getByRole('tab', { name: 'Map', exact: true });

  await start(page);
  await gearTab.click();
  await addRosterGear(page, 'Alpha', 'Pot');
  await addRosterGear(page, 'Beta', 'Pot');
  const board = page.getByRole('list', { name: 'My gear' });

  await board.getByRole('button', { name: /^Beta\b/ }).click();
  await expect(sheet).toBeVisible();
  await drawerSettled(page);
  expect(
    await swipeDismissDrawer(page),
    'clean Drawer scroll-snap viewport scrolls to dismiss'
  ).toBe(true);
  await expect(sheet).toBeHidden();

  await board.getByRole('button', { name: /^Beta\b/ }).click();
  await sheet.getByRole('button', { name: 'Name and type' }).click();
  await sheet.getByRole('radio', { name: 'Net', exact: true }).click();
  await sheet.getByLabel('Gear name', { exact: true }).fill('Beta net');
  await drawerSettled(page);
  const betaBox = await sheet.boundingBox();
  expect(betaBox).not.toBeNull();
  expect(
    await swipeDismissDrawer(page),
    'dirty Drawer scroll-snap viewport scrolls to dismiss'
  ).toBe(true);
  await drawerSettled(page);
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(sheet.getByLabel('Gear name', { exact: true })).toHaveValue(
    'Beta net'
  );
  await expect
    .poll(async () =>
      Math.abs(((await sheet.boundingBox())?.y ?? 0) - (betaBox?.y ?? 0))
    )
    .toBeLessThanOrEqual(4);
  await watchSoloRemovedBanner(page);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  expect(await readSoloRemovedBanner(page)).toBe(false);
  await expect(
    board.getByRole('button', { name: /^Beta net\b/ })
  ).toContainText('Available');
  await mapTab.click();
  await expect(bar.getByRole('button', { name: 'Drop Alpha' })).toBeVisible();

  await gearTab.click();
  await board.getByRole('button', { name: /^Alpha\b/ }).click();
  await sheet.getByRole('combobox', { name: 'Bait' }).fill('Squid');
  await sheet.getByLabel('Depth').fill('40');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(board.getByRole('button', { name: /^Alpha\b/ })).toContainText(
    'Ready'
  );

  await board.getByRole('button', { name: /^Alpha\b/ }).click();
  await sheet.getByRole('button', { name: 'Name and type' }).click();
  await sheet.getByLabel('Gear name', { exact: true }).fill('Alpha renamed');
  await sheet.getByRole('button', { name: 'Clear preparation' }).click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue('');
  await expect(sheet.getByLabel('Depth')).toHaveValue('');
  await expect(
    sheet.getByRole('button', { name: 'Clear preparation' })
  ).toHaveCount(0);
  await expect(sheet.getByLabel('Gear name', { exact: true })).toHaveValue(
    'Alpha renamed'
  );
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  const alphaRenamed = board.getByRole('button', { name: /^Alpha renamed\b/ });
  await expect(alphaRenamed).toBeFocused();
  await expect(alphaRenamed).toContainText('Available');

  await mapTab.click();
  const nextDropBtn = bar.getByRole('button', { name: /^Next drop/ });
  await expect(
    bar.getByRole('button', { name: 'Drop Alpha renamed' })
  ).toBeVisible();
  await nextDropBtn.click();
  await expect(
    sheet.getByRole('heading', { name: 'Alpha renamed' })
  ).toBeVisible();
  await sheet.getByRole('button', { name: 'Name and type' }).click();
  await sheet.getByRole('button', { name: 'Remove Alpha renamed' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Remove', exact: true })
    .click();
  await expect(sheet).toBeHidden();
  await expect(nextDropBtn).toBeFocused();
  await expect(
    bar.getByRole('button', { name: 'Drop Beta net' })
  ).toBeVisible();
});

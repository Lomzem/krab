import type { Page } from '@playwright/test';
import { MADE_UP_SEA } from '../playwright.config';
import { contrastRatio, expectAccessibleInBothThemes } from './accessibility';
import {
  crabs,
  expect,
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
  await expect(page.getByText('Finding position')).toBeHidden();
};

const sheetOf = (page: Page) => page.getByRole('dialog');

const dropRegion = (page: Page) =>
  page.getByRole('region', { name: 'Drop gear' });

const addRosterGear = async (page: Page, name: string, kind: 'Pot' | 'Net') => {
  const sheet = sheetOf(page);
  await sheet.getByRole('radio', { name: kind, exact: true }).click();
  await sheet.getByLabel('Gear name').fill(name);
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
};

test('Pot and Net selection stands out in both themes in Next drop and My gear', async ({
  page
}) => {
  const sheet = sheetOf(page);
  const pot = sheet.getByRole('radio', { name: 'Pot', exact: true });
  const net = sheet.getByRole('radio', { name: 'Net', exact: true });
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
  const checkSelection = async () => {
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
  await checkSelection();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add gear' }).click();
  await checkSelection();
});

test('keeps batch entry steady at 320px and returns focus to the roster after removal', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page);
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add gear' }).tap();
  const sheet = sheetOf(page);
  const field = sheet.getByLabel('Gear name');
  const add = sheet.getByRole('button', { name: 'Add', exact: true });
  await expect(field).toBeVisible();
  await expect(field).not.toBeFocused();
  expect(
    await field.evaluate((input) =>
      parseFloat(getComputedStyle(input).fontSize)
    )
  ).toBeGreaterThanOrEqual(17);
  await field.tap();
  const startBox = await field.boundingBox();
  for (const name of ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']) {
    await page.keyboard.type(name);
    if (name === 'Two') await add.tap();
    else await page.keyboard.press('Enter');
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
  }
  await expect(sheet.getByRole('listitem')).toHaveCount(7);
  expect(await field.boundingBox()).toEqual(startBox);
  await sheet.getByRole('button', { name: 'Rename Seven' }).tap();
  await sheet.getByLabel('New name').fill(' Six ');
  await sheet.getByRole('button', { name: 'Save' }).tap();
  await expect(sheet.getByRole('alert')).toHaveText('Name already used');
  await page.keyboard.press('Escape');
  await expect(
    sheet.getByRole('button', { name: 'Rename Seven' })
  ).toBeFocused();
  const longName = 'Bluejay near scallop buoy by anchorage #13';
  await field.fill(longName);
  await field.press('Enter');
  await expect(sheet.getByText(longName, { exact: true })).toBeInViewport({
    ratio: 0.99
  });
  await sheet.getByRole('button', { name: 'Remove Six' }).tap();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Remove', exact: true })
    .tap();
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(field).not.toBeFocused();
  await expect(
    sheet.getByRole('button', { name: 'Rename Seven' })
  ).toBeFocused();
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
  await page.getByRole('button', { name: 'Add gear' }).click();
  await expect(sheet.getByRole('heading', { name: 'My gear' })).toBeVisible();

  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet.getByText('Enter a name')).toBeVisible();

  await addRosterGear(page, 'Big red', 'Pot');
  await addRosterGear(page, 'North hoop', 'Net');
  await addRosterGear(page, 'big RED', 'Net');
  await expect(sheet.getByText('Name already used')).toBeVisible();
  await expectAccessibleInBothThemes(page);

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await page.reload();
  await gearTab.click();
  const board = page.getByRole('list', { name: 'My gear' });
  const items = board.getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Big red');
  await expect(items.nth(0)).toContainText('Available');
  await expect(items.nth(1)).toContainText('North hoop');
  await expect(items.nth(1)).toContainText('Available');

  await board.getByRole('button', { name: /North hoop/ }).click();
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

  await page.getByRole('button', { name: 'My gear' }).click();
  const rename = sheet.getByRole('button', { name: 'Rename North hoop' });
  const field = sheet.getByLabel('New name');
  await rename.tap();
  await expect(field).toHaveValue('North hoop');
  await expect(field).not.toBeFocused();
  await field.fill(' big RED ');
  await field.press('Enter');
  await expect(sheet.getByText('Name already used')).toBeVisible();
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(rename).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('North hoop');
  await field.fill(' North ring ');
  await field.press('Enter');
  await expect(
    sheet.getByRole('button', { name: 'Rename North ring' })
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await page.reload();
  await context.setGeolocation({ ...MADE_UP_SEA, accuracy: 8 });
  await expect(page.getByText('Finding position')).toBeHidden();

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
  await expect(items.nth(0)).toContainText('in the water');
  await expect(items.nth(1)).toContainText('North ring');
  await expect(items.nth(1)).toContainText('in the water');
  await expect(items.nth(1)).toContainText('Squid · 45 ft');
  await expectAccessibleInBothThemes(page);

  await board.getByRole('button', { name: /North ring/ }).click();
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
  await expect(collected.getByRole('button')).toHaveAccessibleName(
    'North ring Catch not recorded Squid · 45 ft'
  );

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
  await page.getByRole('button', { name: 'Add gear' }).click();
  for (const name of ['East', 'West', 'North'])
    await addRosterGear(page, name, 'Pot');
  await page.keyboard.press('Escape');
  await expect(sheetOf(page)).toBeHidden();
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await page.clock.pauseAt(new Date('2031-03-04T06:00:00Z'));
  await deliverFix(page, MADE_UP_SEA);

  const bar = dropRegion(page);
  const west = bar.getByRole('button', { name: 'Drop West' });
  await bar.getByRole('button', { name: 'Drop East' }).tap();
  await expect
    .poll(async () => {
      await page.clock.runFor(0);
      return west.isVisible();
    })
    .toBe(true);
  await page.clock.runFor(120);
  await west.tap();
  await page.clock.runFor(0);
  expect(await storedDrops(page)).toBe(1);
  await expect(toastOf(page)).toContainText('East dropped');

  await bar.getByRole('radio', { name: 'North' }).tap();
  await bar.getByRole('button', { name: 'Drop North' }).tap();
  await expect.poll(() => storedDrops(page)).toBe(2);
  await expect(west).toBeVisible();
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
  await page.getByRole('button', { name: 'Add gear' }).click();
  await addRosterGear(page, 'Red', 'Pot');
  await page.keyboard.press('Escape');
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

  await page.getByRole('button', { name: 'My gear' }).click();
  await sheet.getByRole('button', { name: 'Remove Red' }).click();
  const alert = page.getByRole('alertdialog');
  await alert.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(alert).toBeHidden();
  await addRosterGear(page, 'Red', 'Net');
  await page.keyboard.press('Escape');
  await page
    .getByRole('list', { name: 'My gear' })
    .getByRole('button', { name: /Red/ })
    .click();
  await sheet.getByRole('button', { name: '70 ft', exact: true }).click();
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
  await page.getByRole('button', { name: 'Add gear' }).click();
  await addRosterGear(page, 'Red buoy at the pier', 'Pot');
  await addRosterGear(page, 'West ring at the reef', 'Net');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  const board = page.getByRole('list', { name: 'My gear' });
  await board.getByRole('button', { name: /West ring/ }).click();
  await sheet.getByLabel('Depth').fill('30');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(board.getByRole('button', { name: /West ring/ })).toContainText(
    'Ready'
  );

  const alert = page.getByRole('alertdialog');
  await page.getByRole('button', { name: 'My gear' }).click();
  await sheet.getByRole('button', { name: 'Remove West ring' }).click();
  await expect(alert.getByRole('button', { name: 'Keep gear' })).toBeFocused();
  await expect(alert.getByText('Still in the water')).toHaveCount(0);
  await alert.getByRole('button', { name: 'Keep gear' }).click();
  await expect(alert).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await board.getByRole('button', { name: /West ring/ }).click();
  await expect(sheet.getByLabel('Depth')).toHaveValue('30');
  await sheet.getByRole('button', { name: 'Clear' }).click();
  await expect(sheet).toBeHidden();
  await expect(board.getByRole('button', { name: /West ring/ })).toContainText(
    'Available'
  );

  await mapTab.click();
  const west = bar.getByRole('radio', { name: /West ring/ });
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
  await page.getByRole('button', { name: 'My gear' }).click();
  const deployed = sheet.getByRole('listitem').filter({ hasText: 'Red buoy' });
  await expect(deployed).toContainText('In water');
  await expect(deployed.getByRole('button', { name: /Rename/ })).toHaveCount(0);
  const placements = await storedPlacements(page);
  expect(placements).toMatchObject([
    { kind: 'pot', lat: MADE_UP_SEA.latitude }
  ]);
  await sheet.getByRole('button', { name: 'Rename West ring' }).click();
  await sheet.getByLabel('New name').fill('West ring renamed');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(
    sheet.getByRole('button', { name: 'Rename West ring renamed' })
  ).toBeFocused();
  expect(await storedPlacements(page)).toEqual(placements);
  await sheet.getByRole('button', { name: 'Remove Red buoy' }).click();
  await expect(alert.getByText('Still in the water')).toBeVisible();
  await expect(
    alert.getByRole('heading', { name: 'Remove Red buoy at the pier?' })
  ).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Keep gear' })).toBeFocused();
  await alert.getByRole('button', { name: 'Keep gear' }).click();
  await expect(alert).toBeHidden();
  await expect(
    sheet.getByRole('button', { name: 'Remove Red buoy' })
  ).toBeVisible();

  await sheet.getByRole('button', { name: 'Remove Red buoy' }).click();
  await alert.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(
    sheet.getByRole('button', { name: 'Remove Red buoy' })
  ).toHaveCount(0);

  await sheet.getByRole('button', { name: 'Remove West ring' }).click();
  await alert.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(alert).toBeHidden();
  await expect(
    sheet.getByRole('button', { name: 'Add', exact: true })
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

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

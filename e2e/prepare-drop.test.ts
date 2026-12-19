import type { Locator, Page } from '@playwright/test';
import { MADE_UP_SEA } from '../playwright.config';
import { expectAccessibleInBothThemes } from './accessibility';
import {
  expect,
  inNaturalOrder,
  positionReady,
  tapsDuring,
  test,
  toastOf
} from './fixtures';

const PREPARED = {
  Label: 'red float',
  Bait: 'Squid',
  Depth: '40',
  Notes: 'by the rock'
};

const start = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
};

const nextDrop = (page: Page) =>
  page
    .getByRole('region', { name: 'Drop gear' })
    .getByRole('button', { name: /^Next drop/ });

const sheetOf = (page: Page) => page.getByRole('dialog');

const dockRow = (region: Element) =>
  [
    ...region.querySelectorAll(
      '[role="radiogroup"], button:not([role="radio"])'
    )
  ].map((control) => {
    const box = control.getBoundingClientRect();
    return { top: box.top, height: box.height, right: box.right };
  });

const LONG_TRAP = 'North channel by the old ferry landing red';

const FOURTEEN_TRAPS = [
  'Alder',
  'Birch',
  'Cedar',
  'Drift',
  'Eddy',
  'Fjord',
  LONG_TRAP,
  'Harbor',
  'Inlet',
  'Jetty',
  'Kelp',
  'Ledge',
  'Moor',
  'Narrows'
] as const;

const expectSingleSave = async (sheet: Locator, bait: Locator) => {
  await expect(sheet.getByRole('button', { name: /^Save\b/ })).toHaveCount(1);
  const bounds = (element: Element) => {
    const { height, left, right } = element.getBoundingClientRect();
    return { height, left, right };
  };
  const saveBox = await sheet
    .getByRole('button', { name: 'Save', exact: true })
    .evaluate(bounds);
  const fieldBox = await bait.evaluate(bounds);
  expect(saveBox.height).toBeGreaterThanOrEqual(44);
  expect(Math.abs(saveBox.left - fieldBox.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(saveBox.right - fieldBox.right)).toBeLessThanOrEqual(1);
};

const prepare = async (page: Page, label: string) => {
  await nextDrop(page).click();
  await sheetOf(page).getByLabel('Label').fill(label);
  await sheetOf(page)
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(sheetOf(page)).toBeHidden();
};

const addRoster = async (page: Page, names: readonly string[]) => {
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add several' }).click();
  const field = page.getByRole('textbox', { name: 'Gear names', exact: true });
  await field.fill(names.join('\n'));
  await page
    .getByRole('button', {
      name: `Add ${String(names.length)} pots`,
      exact: true
    })
    .click();
  await expect(field).toBeHidden();
  const rows = page
    .getByRole('list', { name: 'My gear' })
    .getByRole('listitem');
  await expect(rows).toHaveCount(names.length);
  await expect(rows).toContainText(inNaturalOrder(names));
};

const blockPrepStorage = async (
  page: Page,
  keys: readonly string[],
  blocked: boolean
) => {
  await page.evaluate(
    ({ blockedKeys, fail }) => {
      const target = window as unknown as {
        __origSetItem?: PropertyDescriptor;
      };
      target.__origSetItem ??= Object.getOwnPropertyDescriptor(
        Storage.prototype,
        'setItem'
      );
      const descriptor = target.__origSetItem;
      if (!descriptor) return;
      if (!fail) {
        Object.defineProperty(Storage.prototype, 'setItem', descriptor);
        return;
      }
      const original = descriptor.value as (key: string, value: string) => void;
      Object.defineProperty(Storage.prototype, 'setItem', {
        ...descriptor,
        value(this: Storage, key: string, value: string) {
          Reflect.apply(
            original,
            blockedKeys.includes(key) ? ({} as Storage) : this,
            [key, value]
          );
        }
      });
    },
    { blockedKeys: [...keys], fail: blocked }
  );
};

test('shortened gear names on the drop bar keep their full names for assistive tech and pass the accessibility checks in both themes', async ({
  page
}) => {
  const names = ['01', '02', '03', '04', '05', '06'].map(
    (number) => `North Channel Pot ${number}`
  );
  const bar = page.getByRole('region', { name: 'Drop gear' });
  await start(page);
  await addRoster(page, names);
  await page.getByRole('tab', { name: 'Map', exact: true }).click();

  const first = bar.getByRole('radio', { name: 'North Channel Pot 01' });
  await expect(first).toBeVisible();
  await expect(first).toContainText('Nort…01');
  await expect(
    bar.getByRole('button', { name: 'Choose gear, 6 available' })
  ).toContainText('Choose');
  await expectAccessibleInBothThemes(page);
});

test('on a 320 by 640 screen, a next drop prepared with label, bait, depth and notes survives a reload, goes onto the next drop in one tap with its kind, and its mark clears', async ({
  page,
  context
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const sheet = sheetOf(page);
  const bar = page.getByRole('region', { name: 'Drop gear' });
  await start(page);
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop');

  await nextDrop(page).click();
  await expect(sheet.getByRole('heading', { name: 'Next drop' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Clear' })).toHaveCount(0);
  await sheet.getByRole('radio', { name: 'Net' }).click();
  await sheet.getByLabel('Label').fill(PREPARED.Label);
  await sheet.getByRole('combobox', { name: 'Bait' }).fill(PREPARED.Bait);
  await sheet.getByLabel('Depth').fill('-4');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByLabel('Depth')).toBeFocused();
  await expect(sheet.getByRole('button', { name: /^\d.* ft$/ })).toHaveCount(0);
  await sheet.getByLabel('Depth').fill(PREPARED.Depth);
  await expect(sheet.getByLabel('Depth')).not.toHaveAttribute('aria-invalid');
  await sheet.getByRole('button', { name: 'Add notes' }).click();
  await sheet.getByLabel('Notes').fill(PREPARED.Notes);
  await expectAccessibleInBothThemes(page);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(nextDrop(page)).toBeFocused();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');
  const drop = bar.getByRole('button', { name: 'Drop net', exact: true });
  await expect(drop.getByText('Squid · 40 ft')).toBeVisible();

  const row = await bar.evaluate(dockRow);
  expect(new Set(row.map(({ top }) => top)).size, 'one row').toBe(1);
  expect(row.map(({ height }) => height)).toEqual([64, 64, 64]);
  expect(Math.max(...row.map(({ right }) => right))).toBeLessThanOrEqual(308);

  await page.reload();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');
  await context.setGeolocation({ ...MADE_UP_SEA, accuracy: 8 });
  await positionReady(page);
  await expect(drop).toHaveAccessibleDescription('Squid · 40 ft');
  const dropTaps = await tapsDuring(page, async () => {
    await drop.tap();
    await expect(toastOf(page)).toContainText('Net 1 dropped');
  });
  expect(dropTaps, 'taps to drop a prepared next drop').toBe(1);
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop');

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Net 1 / })
    .click();
  await expect(sheet.getByRole('heading', { name: 'Net 1' })).toBeVisible();
  for (const field of ['Label', 'Depth', 'Notes'] as const)
    await expect(sheet.getByLabel(field)).toHaveValue(PREPARED[field]);
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue(
    PREPARED.Bait
  );
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await nextDrop(page).click();
  await sheet.getByRole('button', { name: 'Add notes' }).click();
  for (const field of ['Label', 'Depth', 'Notes'] as const)
    await expect(sheet.getByLabel(field)).toHaveValue('');
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue('');
  await expect(
    sheet.getByRole('option', { name: PREPARED.Bait })
  ).toBeVisible();
  const repeat = sheet.getByRole('button', {
    name: `Repeat setup ${PREPARED.Bait} · ${PREPARED.Depth} ft`
  });
  await expect(repeat).toBeVisible();
  await repeat.click();
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue(
    PREPARED.Bait
  );
  await expect(sheet.getByLabel('Depth')).toHaveValue(PREPARED.Depth);
  await expect(sheet.getByLabel('Label')).toHaveValue('');
  await expect(sheet.getByLabel('Notes')).toHaveValue('');
  await expect(repeat).toHaveCount(0);
});

test('Undo restores the prepared drop unless replaced, Discard changes keeps the saved preparation and Clear removes it', async ({
  page
}) => {
  const sheet = sheetOf(page);
  const undo = toastOf(page).getByRole('button', { name: 'Undo' });
  await start(page);

  await prepare(page, 'red float');
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop');
  await undo.click();
  await expect(toastOf(page)).toContainText('Pot 1 removed');
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');
  await nextDrop(page).click();
  await expect(sheet.getByLabel('Label')).toHaveValue('red float');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await prepare(page, 'blue float');
  await undo.click();
  await expect(toastOf(page)).toContainText('Pot 1 removed');
  await nextDrop(page).click();
  await expect(sheet.getByLabel('Label')).toHaveValue('blue float');

  const label = sheet.getByLabel('Label');
  await label.fill('green float');
  await page.touchscreen.tap(160, 12);
  const unsaved = page.getByRole('alertdialog', { name: 'Unsaved changes' });
  const keep = unsaved.getByRole('button', { name: 'Keep editing' });
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(label).toBeFocused();
  await expect(label).toHaveValue('green float');
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
  await nextDrop(page).click();
  await expect(sheet.getByLabel('Label')).toHaveValue('blue float');
  await sheet.getByRole('button', { name: 'Clear' }).click();
  await expect(sheet).toBeHidden();
  await expect(toastOf(page)).toContainText('Preparation cleared');
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop');

  await page.reload();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop');
});

test('preparing individual gear reuses the prior setup, keeps the first ready selection and resets empty notes', async ({
  page,
  context
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const sheet = sheetOf(page);
  const bar = page.getByRole('region', { name: 'Drop gear' });
  const board = page.getByRole('list', { name: 'My gear' });
  const gearTab = page.getByRole('tab', { name: 'Gear', exact: true });
  const mapTab = page.getByRole('tab', { name: 'Map', exact: true });
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  const save = sheet.getByRole('button', { name: 'Save', exact: true });

  await start(page);
  await addRoster(page, FOURTEEN_TRAPS);

  await board.getByRole('button', { name: /^Narrows / }).click();
  await expect(sheet.getByRole('heading', { name: 'Narrows' })).toBeVisible();
  await expectSingleSave(sheet, bait);
  await expect(sheet.getByText(LONG_TRAP, { exact: true })).toHaveCount(0);
  await expect(bait).toHaveAttribute('autocorrect', 'off');
  await expect(bait).toHaveAttribute('spellcheck', 'false');
  await bait.fill('  Fresh   herring ');
  await sheet.getByLabel('Depth').fill('70');
  await sheet.getByRole('button', { name: 'Add notes' }).click();
  await expect(sheet.getByLabel('Notes')).toBeVisible();
  await save.tap();
  await expect(sheet).toBeHidden();

  await board.getByRole('button', { name: /^Alder / }).click();
  await expect(sheet.getByRole('heading', { name: 'Alder' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Add notes' })).toBeVisible();
  await expect(sheet.getByLabel('Notes')).toHaveCount(0);
  await expect(
    sheet.getByRole('option', { name: 'Fresh herring' })
  ).toBeVisible();
  const repeat = sheet.getByRole('button', {
    name: 'Repeat setup Fresh herring · 70 ft'
  });
  await expect(repeat).toBeVisible();
  await expectAccessibleInBothThemes(page);

  const repeatTaps = await tapsDuring(page, async () => {
    await repeat.tap();
    await save.tap();
    await expect(sheet).toBeHidden();
    await board.getByRole('button', { name: /^Birch / }).click();
    await expect(sheet.getByRole('heading', { name: 'Birch' })).toBeVisible();
    await repeat.tap();
    await save.tap();
    await expect(sheet).toBeHidden();
  });
  expect(
    repeatTaps,
    'taps to repeat and save two traps from the first sheet'
  ).toBe(5);
  await expect(board.getByRole('button', { name: /^Birch / })).toBeFocused();

  await board
    .getByRole('button', { name: new RegExp(`^${LONG_TRAP} `) })
    .click();
  await expect(sheet.getByRole('heading', { name: LONG_TRAP })).toBeVisible();
  await sheet.getByLabel('Depth').fill('140');
  await bait.fill('Mackerel');
  await sheet.getByRole('button', { name: 'Add notes' }).click();
  await sheet.getByLabel('Notes').fill('Extra line');
  await save.tap();
  await expect(sheet).toBeHidden();

  await board.getByRole('button', { name: /^Cedar / }).click();
  await expect(sheet.getByRole('button', { name: /^\d.* ft$/ })).toHaveText([
    '140 ft',
    '70 ft'
  ]);
  await expect(sheet.getByRole('option')).toHaveText([
    'Mackerel',
    'Fresh herring'
  ]);
  await expect(
    sheet.getByRole('button', { name: 'Repeat setup Mackerel · 140 ft' })
  ).toBeVisible();
  await bait.fill('Discarded bait');
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();

  await mapTab.click();
  await expect(bar.getByRole('button', { name: 'Drop Narrows' })).toBeVisible();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');

  await page.reload();
  await context.setGeolocation({ ...MADE_UP_SEA, accuracy: 8 });
  await positionReady(page);
  await expect(bar.getByRole('button', { name: 'Drop Narrows' })).toBeVisible();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');

  await bar.getByRole('button', { name: 'Drop Narrows' }).tap();
  await expect(toastOf(page)).toContainText('Narrows dropped');
  await expect(bar.getByRole('button', { name: 'Drop Alder' })).toBeVisible();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');

  await gearTab.click();
  const longRow = board.getByRole('button', {
    name: new RegExp(`^${LONG_TRAP} `)
  });
  await expect(longRow).toContainText('Mackerel · 140 ft');
  await longRow.click();
  await expect(sheet.getByRole('heading', { name: LONG_TRAP })).toBeVisible();
  await expect(sheet.getByLabel('Notes')).toHaveValue('Extra line');
  await expect(
    sheet.getByRole('button', { name: 'Clear preparation', exact: true })
  ).toBeVisible();
  await expectSingleSave(sheet, bait);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await board.getByRole('button', { name: /^Moor / }).click();
  await expect(
    sheet.getByRole('option', { name: 'Fresh herring' })
  ).toBeVisible();
  await expect(
    sheet.getByRole('option', { name: 'Discarded bait' })
  ).toHaveCount(0);
  await bait.fill('FRESH  HERRING');
  await sheet.getByLabel('Depth').fill('1234.5');
  await save.tap();
  await expect(sheet).toBeHidden();
  await expect(board.getByRole('button', { name: /^Cedar / })).toContainText(
    'Available'
  );
  await expect(board.getByRole('button', { name: /^Moor / })).toContainText(
    'Fresh herring · 1234.5 ft'
  );

  await mapTab.click();
  await expect(bar.getByRole('button', { name: 'Drop Alder' })).toBeVisible();
  await bar.getByRole('radio', { name: 'Birch, ready' }).click();
  await expect(bar.getByRole('button', { name: 'Drop Birch' })).toBeVisible();

  await gearTab.click();
  await board.getByRole('button', { name: /^Drift / }).click();
  const longDepth = sheet.getByRole('button', {
    name: '1234.5 ft',
    exact: true
  });
  const lines = await longDepth.evaluate((button) => {
    const text = document.createRange();
    text.selectNodeContents(button);
    return text.getClientRects().length;
  });
  expect(lines, 'saved depth and unit fit on one line').toBe(1);
  await save.tap();
  await expect(sheet).toBeHidden();

  await mapTab.click();
  await expect(bar.getByRole('button', { name: 'Drop Birch' })).toBeVisible();
});

test('generic kind is staged until save while dock selection stays immediate, and failed save or clear stays open for retry', async ({
  page
}) => {
  const sheet = sheetOf(page);
  const bar = page.getByRole('region', { name: 'Drop gear' });
  const save = sheet.getByRole('button', { name: 'Save', exact: true });

  await start(page);
  await expect(bar.getByRole('button', { name: 'Drop pot' })).toBeVisible();

  await nextDrop(page).click();
  await sheet.getByRole('radio', { name: 'Net', exact: true }).click();
  await expect(bar.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
  await expect(bar.getByRole('button', { name: 'Drop pot' })).toBeVisible();

  await nextDrop(page).click();
  await sheet.getByRole('radio', { name: 'Net', exact: true }).click();
  await sheet.getByRole('combobox', { name: 'Bait' }).fill('Clam');
  await blockPrepStorage(page, ['krab.next-drop'], true);
  await save.click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('alert')).toHaveText(
    "Couldn't save preparation"
  );
  await expect(
    sheet.getByRole('radio', { name: 'Net', exact: true })
  ).toBeChecked();
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue(
    'Clam'
  );
  await expect(bar.getByRole('button', { name: 'Drop pot' })).toBeVisible();

  await blockPrepStorage(page, ['krab.next-drop'], false);
  await save.click();
  await expect(sheet).toBeHidden();
  await expect(bar.getByRole('button', { name: 'Drop net' })).toBeVisible();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');

  await page.reload();
  await expect(bar.getByRole('button', { name: 'Drop net' })).toBeVisible();
  await expect(nextDrop(page)).toHaveAccessibleName('Next drop ready');
  await bar.getByRole('radio', { name: 'Pot', exact: true }).click();
  await expect(bar.getByRole('button', { name: 'Drop pot' })).toBeVisible();

  await addRoster(page, ['Red pot', 'Blue net']);
  const board = page.getByRole('list', { name: 'My gear' });
  await board.getByRole('button', { name: /^Red pot / }).click();
  await sheet.getByRole('combobox', { name: 'Bait' }).fill('Sardine');
  await sheet.getByLabel('Depth').fill('83.5');
  await blockPrepStorage(
    page,
    ['krab.gear-roster', 'krab.next-drop-gear'],
    true
  );
  await save.click();
  await expect(sheet.getByRole('heading', { name: 'Red pot' })).toBeVisible();
  await expect(sheet.getByRole('alert')).toHaveText(
    "Couldn't save preparation"
  );
  await expect(
    sheet.getByRole('button', { name: /^Repeat setup/ })
  ).toHaveCount(0);
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue(
    'Sardine'
  );
  const depth = sheet.getByLabel('Depth');
  await expect(depth).toHaveValue('83.5');
  await depth.fill('86.5');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await save.click();
  await expect(sheet.getByRole('alert')).toHaveText(
    "Couldn't save preparation"
  );
  await expect(depth).toHaveValue('86.5');
  await depth.fill('-1');
  await save.click();
  await expect(depth).toBeFocused();
  await expect(depth).toHaveAccessibleDescription('Enter 0 or more feet');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await depth.fill('86.5');

  await blockPrepStorage(
    page,
    ['krab.gear-roster', 'krab.next-drop-gear'],
    false
  );
  await save.click();
  await expect(sheet).toBeHidden();
  await board.getByRole('button', { name: /^Blue net / }).click();
  await expect(sheet.getByRole('heading', { name: 'Blue net' })).toBeVisible();
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await expect(
    sheet.getByRole('button', { name: 'Repeat setup Sardine · 86.5 ft' })
  ).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^\d.* ft$/ })).toHaveText([
    '86.5 ft'
  ]);
  const shortcut = sheet.getByRole('button', { name: '86.5 ft', exact: true });
  await expect(depth).toHaveValue('');
  await depth.fill('-1');
  await shortcut.tap();
  await expect(depth).toHaveValue('86.5');
  await expect(depth).not.toHaveAttribute('aria-invalid');
  await expect(shortcut).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue('');
  await depth.clear();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(board.getByRole('button', { name: /^Red pot / })).toContainText(
    'Ready'
  );

  await board.getByRole('button', { name: /^Red pot / }).click();
  await blockPrepStorage(
    page,
    ['krab.gear-roster', 'krab.next-drop-gear'],
    true
  );
  const clear = sheet.getByRole('button', { name: 'Clear preparation' });
  await clear.click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('alert')).toHaveText(
    "Couldn't clear preparation"
  );
  await expect(depth).toHaveValue('86.5');
  await depth.fill('87');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await clear.click();
  await expect(sheet.getByRole('alert')).toHaveText(
    "Couldn't clear preparation"
  );
  await expect(depth).toHaveValue('87');
  await blockPrepStorage(
    page,
    ['krab.gear-roster', 'krab.next-drop-gear'],
    false
  );
  await clear.click();
  await expect(sheet).toBeHidden();
  await expect(board.getByRole('button', { name: /^Red pot / })).toContainText(
    'Available'
  );
});

test('repeat and drop uses one tap for a new net with only the last bait and depth', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const sheet = sheetOf(page);
  const bar = page.getByRole('region', { name: 'Drop gear' });
  await start(page);
  await nextDrop(page).click();
  await sheet.getByRole('radio', { name: 'Net' }).click();
  await sheet.getByLabel('Label').fill(PREPARED.Label);
  await sheet.getByRole('combobox', { name: 'Bait' }).fill(PREPARED.Bait);
  await sheet.getByLabel('Depth').fill(PREPARED.Depth);
  await sheet.getByRole('button', { name: 'Add notes' }).click();
  await sheet.getByLabel('Notes').fill(PREPARED.Notes);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await bar.getByRole('button', { name: 'Drop net', exact: true }).tap();
  await expect(toastOf(page)).toContainText('Net 1 dropped');
  const quick = bar.getByRole('button', { name: /Repeat and drop/ });
  await expect(quick).toContainText('Squid · 40 ft');
  await bar.getByRole('radio', { name: 'Pot' }).click();
  await expect(quick).toBeHidden();
  await bar.getByRole('radio', { name: 'Net' }).click();
  expect(
    await tapsDuring(page, async () => {
      await quick.tap();
      await expect(toastOf(page)).toContainText('Net 2 dropped');
    })
  ).toBe(1);
  await page.reload();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Net 2 / })
    .click();
  await expect(sheet.getByLabel('Label')).toHaveValue('');
  await sheet.getByRole('button', { name: 'Add notes' }).click();
  await expect(sheet.getByLabel('Notes')).toHaveValue('');
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toHaveValue(
    PREPARED.Bait
  );
  await expect(sheet.getByLabel('Depth')).toHaveValue(PREPARED.Depth);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await prepare(page, 'another buoy');
  await expect(quick).toBeHidden();
});

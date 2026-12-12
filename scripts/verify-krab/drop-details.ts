#!/usr/bin/env bun
import type { Page } from '@playwright/test';
import { expect, test } from './recipe';
import {
  expectAccessibleInBothThemes,
  expectFocusTrapped
} from '../../e2e/accessibility';
import { toastOf } from '../../e2e/fixtures';
import { readTrips, recorder } from './evidence';
import { MADE_UP_SEA } from '../../playwright.config';

const gearTab = (page: Page) =>
  page.getByRole('tab', { name: 'Gear', exact: true });

const gearRow = (page: Page, name: string) =>
  page.getByRole('main').getByRole('button').filter({ hasText: name });

test('drop details stay a draft until Save, refuse a bad depth, save and survive reload, switch kind, and delete with Undo', async ({
  page,
  context
}, info) => {
  const { log, capture, keep } = recorder(page, info, 'drop-details', 'Gear');
  const sheet = page.getByRole('dialog');
  const label = sheet.getByLabel('Label');
  const depth = sheet.getByLabel('Depth');
  const save = sheet.getByRole('button', { name: 'Save' });
  const pot1 = gearRow(page, 'Pot 1');
  const drop = async (kind: 'Pot' | 'Net', name: string) => {
    await page
      .getByRole('radiogroup', { name: 'Gear to drop' })
      .getByText(kind, { exact: true })
      .click();
    await expect(page.getByText('Finding position')).toBeHidden();
    await page
      .getByRole('button', { name: `Drop ${kind.toLowerCase()}`, exact: true })
      .click();
    await expect(toastOf(page)).toContainText(`${name} dropped`);
  };
  const storedPot1 = async () => {
    const trips = await readTrips(page);
    const gear = trips[0]?.gear.find((item) => item.kind === 'pot');
    return trips[0]?.drops.find((item) => item.gearId === gear?.id);
  };

  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ ...MADE_UP_SEA, accuracy: 8 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await drop('Pot', 'Pot 1');
  await drop('Net', 'Net 1');
  log('made-up mid-ocean fix; drop Pot 1, then choose Net and drop Net 1');

  await gearTab(page).click();
  const opened = await readTrips(page);
  keep('indexeddb-before-sheet.json', opened);
  await pot1.click();
  await expect(sheet.getByRole('heading', { name: 'Pot 1' })).toBeVisible();
  expect(
    await sheet.evaluate((element) => element.contains(document.activeElement))
  ).toBe(true);
  await expect(depth).toHaveAttribute('inputmode', 'decimal');
  log('open Pot 1 from Gear; focus inside the dialog; Depth is decimal');
  await capture('01-open');
  await expectAccessibleInBothThemes(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await expectFocusTrapped(page, sheet);

  await label.fill('red float');
  await page.keyboard.press('Escape');
  const unsaved = page.getByRole('alertdialog', { name: 'Unsaved changes' });
  await expect(
    unsaved.getByRole('button', { name: 'Keep editing' })
  ).toBeFocused();
  await capture('02a-unsaved-changes');
  await unsaved.getByRole('button', { name: 'Discard changes' }).click();
  await expect(sheet).toBeHidden();
  await expect(pot1).toBeFocused();
  expect(await readTrips(page)).toEqual(opened);
  log(
    'fill Label, press Escape; Unsaved changes asks first; Discard changes closes, row focused, IndexedDB unchanged'
  );
  await capture('02-draft-discarded');

  await pot1.click();
  await expect(label).toHaveValue('');

  await label.fill('red float');
  await depth.fill('-3');
  await expect(depth).toHaveAttribute('aria-invalid', 'true');
  await expect(depth).toHaveAccessibleDescription('Enter 0 or more feet');
  await depth.press('Tab');
  await expect(depth).toHaveAttribute('aria-invalid', 'true');
  await save.click();
  await expect(sheet).toBeVisible();
  await expect(depth).toBeFocused();
  await expect(depth).toHaveAttribute('aria-invalid', 'true');
  await expect(depth).not.toHaveAccessibleDescription('');
  expect(await readTrips(page)).toEqual(opened);
  log(
    'Depth -3 then Save; sheet stays open, Depth focused and invalid, nothing stored'
  );
  await capture('03-depth-refused');

  await depth.fill('4');
  await expect(depth).not.toHaveAttribute('aria-invalid');
  await expect(depth).toHaveAccessibleDescription('');
  await depth.fill('4 ft');
  await expect(depth).toHaveAttribute('aria-invalid', 'true');
  await depth.fill('');
  await expect(depth).not.toHaveAttribute('aria-invalid');
  await expect(depth).toHaveAccessibleDescription('');
  await depth.fill('12.5');
  await sheet.getByRole('button', { name: 'Add bait' }).click();
  await sheet.getByLabel('Find or add bait').fill('Chicken');
  await sheet.getByRole('option', { name: 'Add Chicken' }).click();
  await expect(sheet.getByRole('radio', { name: 'Chicken' })).toBeChecked();
  await save.click();
  await expect(sheet).toBeHidden();
  expect(await storedPot1()).toMatchObject({
    label: 'red float',
    bait: 'Chicken',
    depthFt: 12.5
  });
  const saved = await readTrips(page);
  keep('indexeddb-details-saved.json', saved);
  log(
    'Label red float, Depth 12.5, Bait Chicken, Save; stored drop has all three'
  );
  await capture('04-saved');

  await page.reload();
  await gearTab(page).click();
  await pot1.click();
  await expect(label).toHaveValue('red float');
  await expect(depth).toHaveValue('12.5');
  await expect(sheet.getByRole('radio', { name: 'Chicken' })).toBeChecked();
  expect(await readTrips(page)).toEqual(saved);
  await page.keyboard.press('Escape');
  log('reload, reopen Pot 1; same Label, Depth and Bait; IndexedDB unchanged');
  await capture('05-restored');

  await gearRow(page, 'Net 1').click();
  await sheet
    .getByRole('radiogroup', { name: 'Gear' })
    .getByText('Pot', { exact: true })
    .click();
  await save.click();
  await expect(sheet).toBeHidden();
  await expect(gearRow(page, 'Pot 2')).toBeVisible();
  await expect(gearRow(page, 'Net 1')).toHaveCount(0);
  const switched = await readTrips(page);
  keep('indexeddb-kind-switched.json', switched);
  log('open Net 1, choose Pot, Save; row becomes Pot 2 and Net 1 is gone');
  await capture('06-kind-switched');

  await pot1.click();
  await sheet.getByRole('button', { name: 'Delete drop' }).click();
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole('heading', { name: 'Gear', level: 1 })
  ).toBeFocused();
  await expect(toastOf(page)).toContainText('Pot 1 deleted');
  await expect(pot1).toHaveCount(0);
  log(
    'open Pot 1, Delete drop; row gone, Gear heading focused, toast Pot 1 deleted'
  );
  await capture('07-deleted');

  await toastOf(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 restored');
  await expect(pot1).toBeVisible();
  const restored = await readTrips(page);
  expect(restored).toEqual(switched);
  keep('indexeddb-restored.json', restored);
  log(
    'Undo; toast Pot 1 restored; IndexedDB equals the snapshot before delete'
  );
  await capture('08-restored');
  await pot1.click();
  await expect(label).toHaveValue('red float');
  await expect(depth).toHaveValue('12.5');
  log('reopen the restored Pot 1 with its saved label and depth');
});

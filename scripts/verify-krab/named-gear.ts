#!/usr/bin/env bun
import { expectFocusTrapped } from '../../e2e/accessibility';
import { toastOf } from '../../e2e/fixtures';
import { MADE_UP_SEA } from '../../playwright.config';
import { readTrips, recorder } from './evidence';
import { expect, test } from './recipe';

test('change a label to available gear and swap two in-water labels without moving either drop', async ({
  page,
  context
}, info) => {
  const { log, capture, keep } = recorder(page, info, 'named-gear', 'Gear');
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  const map = page.getByRole('tab', { name: 'Map', exact: true });
  const board = page.getByRole('list', { name: 'My gear' });
  const row = (name: string) =>
    board.getByRole('button', { name: new RegExp(`^${name} `) });
  const sheet = page.getByRole('dialog');
  const button = (name: string) =>
    sheet.getByRole('button', { name, exact: true });
  const snapshot = async (stage: string) => {
    const trips = await readTrips(page);
    keep(`indexeddb-${stage}.json`, trips);
    expect(trips).toHaveLength(1);
    const [trip] = trips;
    const names = new Map(trip.gear.map(({ id, code }) => [id, code]));
    return trip.drops.map(({ gearId, ...drop }) => ({
      ...drop,
      name: names.get(gearId)
    }));
  };

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await gear.click();
  const field = page.getByRole('textbox', { name: 'Gear name', exact: true });
  for (const [index, name] of ['Johnny', 'Charlie', 'Greg'].entries()) {
    if (index > 0)
      await page.getByRole('button', { name: 'Add gear', exact: true }).click();
    await expect(field).toHaveValue('');
    await field.fill(name);
    await page.getByRole('button', { name: 'Add pot', exact: true }).click();
    await expect(field).toBeHidden();
    await expect(row(name)).toContainText('Available');
  }
  await row('Johnny').click();
  await sheet.getByLabel('Depth').fill('45');
  await button('Save').click();
  await expect(row('Johnny')).toContainText('Ready');
  log('Add Johnny, Charlie and Greg. Prepare Johnny for 45 feet.');
  await capture('01-ready');

  await map.click();
  await context.setGeolocation({ ...MADE_UP_SEA, accuracy: 8 });
  await page.getByRole('button', { name: 'Drop Johnny', exact: true }).click();
  await expect(toastOf(page)).toContainText('Johnny dropped');
  await gear.click();
  const south = MADE_UP_SEA.latitude - 0.0009;
  await context.setGeolocation({
    ...MADE_UP_SEA,
    latitude: south,
    accuracy: 8
  });
  await expect(row('Johnny')).toContainText('330 ft');
  await map.click();
  await page.getByRole('button', { name: 'Drop Charlie', exact: true }).click();
  await expect(toastOf(page)).toContainText('Charlie dropped');
  const pins = page.getByRole('region', { name: 'Map', exact: true });
  await expect(pins.getByRole('button', { name: /^Johnny,/ })).toBeVisible();
  await expect(pins.getByRole('button', { name: /^Charlie,/ })).toBeVisible();
  log('Drop Johnny and Charlie at separate fictional positions.');
  await capture('02-named-pins');

  await gear.click();
  await expect(row('Greg')).toContainText('Available');
  const before = await snapshot('before');
  expect(before).toMatchObject([
    { name: 'Johnny', position: { lat: MADE_UP_SEA.latitude }, depthFt: 45 },
    { name: 'Charlie', position: { lat: south } }
  ]);
  await capture('03-in-water');
  await row('Johnny').click();
  await expect(button('Change label')).toBeVisible();
  await capture('04-gear-sheet');
  await button('Change label').click();
  await expect(button('Greg')).toBeVisible();
  await capture('05-label-choices');
  await button('Greg').click();
  await expect(sheet.getByRole('heading', { name: 'Greg' })).toBeVisible();
  const first = before[0];
  const second = before[1];
  const changed = [{ ...first, name: 'Greg' }, second];
  expect(await snapshot('changed')).toEqual(changed);
  log('Change Johnny to Greg. Only the first name changes.');

  await button('Change label').click();
  await button('Charlie In water').click();
  const swap = page.getByRole('alertdialog', { name: 'Swap labels' });
  await expect(swap).toContainText('Greg becomes Charlie');
  await expect(swap).toContainText('Charlie becomes Greg');
  await expect(swap).toContainText('Times and positions stay unchanged');
  expect(await snapshot('pending')).toEqual(changed);
  await capture('06-confirm-swap');
  const active = page.locator(':not([inert], [inert] *)');
  await expect(sheet.and(active)).toHaveCount(0);
  await expect(page.getByRole('heading').and(active)).toHaveText([
    'Swap labels'
  ]);
  await expect(swap.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expectFocusTrapped(page, swap);
  await page.keyboard.press('Escape');
  await expect(button('Change label')).toBeFocused();
  await expect(sheet).toHaveAccessibleName('Greg');
  await expect(sheet.getByLabel('Depth')).toHaveValue('45');
  await button('Charlie In water').click();
  await swap.getByRole('button', { name: 'Swap labels' }).click();
  await expect(sheet.getByRole('heading', { name: 'Charlie' })).toBeVisible();
  const swapped = [
    { ...first, name: 'Charlie' },
    { ...second, name: 'Greg' }
  ];
  expect(await snapshot('swapped')).toEqual(swapped);
  log(
    'Confirm the swap. Both positions, times and depths stay with the drops.'
  );

  await page.reload();
  await gear.click();
  await expect(row('Johnny')).toContainText('Available');
  await expect(row('Charlie')).toContainText('330 ft');
  await expect(row('Greg')).toContainText('At gear');
  expect(await snapshot('restored')).toEqual(swapped);
  log('Reload. Charlie is 330 feet away and Greg is at the current position.');
  await capture('07-restored');
});

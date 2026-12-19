#!/usr/bin/env bun
import type { Page } from '@playwright/test';
import { expect, test } from './recipe';
import { positionReady, toastOf } from '../../e2e/fixtures';
import { readTrips, recorder } from './evidence';
import { MADE_UP_SEA } from '../../playwright.config';

const gearTab = (page: Page) =>
  page.getByRole('tab', { name: 'Gear', exact: true });

const inWaterRow = (page: Page) =>
  page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' })
    .filter({ hasText: 'in the water' });

const collectedRow = (page: Page) =>
  page
    .getByRole('region', { name: 'Collected' })
    .getByRole('button')
    .filter({ hasText: 'Pot 1' });

test('collecting a pot records its catch, survives reload, and drops it again', async ({
  page,
  context
}, info) => {
  const { log, capture, keep } = recorder(page, info, 'collecting', 'Gear');
  const sheet = page.getByRole('dialog');
  const collect = sheet.getByRole('button', { name: 'Collect', exact: true });
  const latest = async () => {
    const trips = await readTrips(page);
    return trips[0]?.drops.at(-1);
  };

  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ ...MADE_UP_SEA, accuracy: 8 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot', exact: true }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  log('made-up mid-ocean fix; tap Drop pot; Pot 1 dropped');
  await capture('01-dropped');

  await gearTab(page).click();
  await inWaterRow(page).click();
  await expect(sheet.getByRole('heading', { name: 'Pot 1' })).toBeVisible();
  await expect(sheet).toContainText('in the water');
  await expect(collect).toBeVisible();
  keep('indexeddb-before.json', await readTrips(page));
  log('open Pot 1 from Gear; sheet shows time in the water and Collect');
  await capture('02-sheet-in-water');

  await collect.click();
  await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeFocused();
  await expect(toastOf(page)).toContainText('Pot 1 collected');
  await expect(
    sheet.getByRole('button', { name: 'Undo collect' })
  ).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeVisible();
  expect(await latest()).toMatchObject({ catch: null });
  expect((await latest())?.collectedAt).toEqual(expect.any(Number));
  log(
    'tap Collect; sheet shows Collected and Catch with focus on its heading, footer Done; toast Pot 1 collected; stored collectedAt set, catch null'
  );
  await capture('03-collected');

  const step = (name: string) =>
    sheet.getByRole('button', { name, exact: true });
  await step('One more Dungeness kept').click();
  await step('One more Dungeness kept').click();
  await step('Released').click();
  await step('One more Dungeness released').click();
  await step('One more Rock kept').click();
  expect(await latest()).toMatchObject({ catch: null });
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(sheet).toBeHidden();
  expect(await latest()).toMatchObject({
    catch: {
      dungeness: { kept: 2, released: 1 },
      rock: { kept: 1, released: 0 }
    }
  });
  const toggle = page.getByRole('button', { name: 'Collected 1', exact: true });
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(collectedRow(page)).toBeHidden();
  await capture('04a-collected-collapsed');
  await toggle.tap();
  await expect(collectedRow(page)).toContainText(
    '2 Dungeness kept, 1 Dungeness released, 1 Rock kept'
  );
  await expect(page.getByRole('main')).toContainText('Nothing in the water');
  const saved = await readTrips(page);
  keep('indexeddb-catch-saved.json', saved);
  log(
    'step Dungeness kept to 2, Dungeness released to 1 and Rock kept to 1 (store unchanged until Save catch); Save catch stores the catch by species and focuses the closed Collected section. Tap Collected once. The row reads 2 Dungeness kept, 1 Dungeness released, 1 Rock kept'
  );
  await capture('04-catch-saved');

  await page.reload();
  await gearTab(page).click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.tap();
  await expect(collectedRow(page)).toContainText(
    '2 Dungeness kept, 1 Dungeness released, 1 Rock kept'
  );
  expect(await readTrips(page)).toEqual(saved);
  log(
    'reload and reopen Collected. The row and read-only IndexedDB are unchanged'
  );
  await capture('05-restored');

  await collectedRow(page).click();
  await sheet.getByRole('button', { name: 'Drop pot again here' }).click();
  await expect(sheet).toBeHidden();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(inWaterRow(page)).toBeVisible();
  const again = await readTrips(page);
  const drops = again[0]?.drops ?? [];
  expect(drops).toHaveLength(2);
  expect(new Set(drops.map((drop) => drop.gearId)).size).toBe(1);
  expect(drops[1]).toMatchObject({
    collectedAt: null,
    catch: null,
    position: {
      lat: MADE_UP_SEA.latitude,
      lon: MADE_UP_SEA.longitude,
      accuracyM: 8
    }
  });
  keep('indexeddb-dropped-again.json', again);
  log(
    'open collected Pot 1; Drop pot again here; second drop of the same gear stored in the water at the made-up fix'
  );
  await capture('06-dropped-again');

  await inWaterRow(page).click();
  await collect.click();
  await sheet.getByRole('button', { name: 'Undo collect' }).click();
  await expect(collect).toBeFocused();
  expect(await latest()).toMatchObject({ collectedAt: null, catch: null });
  keep('indexeddb-after.json', await readTrips(page));
  log(
    'collect the new drop, then Undo collect in the sheet; Collect regains focus; stored drop back in the water'
  );
  await capture('07-undo-collect');
});

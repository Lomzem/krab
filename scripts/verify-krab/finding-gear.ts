#!/usr/bin/env bun
import { expect, test } from './recipe';
import { positionReady, toastOf } from '../../e2e/fixtures';
import { deliverFix, holdFixes } from '../../e2e/held-geolocation';
import { readTrips, recorder } from './evidence';
import { MADE_UP_SEA } from '../../playwright.config';

test('finding gear on the Map tab and from the Gear list', async ({
  page,
  context
}, info) => {
  const { log, capture, keep } = recorder(page, info, 'finding-gear', 'Map');
  const requested: string[] = [];
  context.on('request', (request) => requested.push(request.url()));
  await context.grantPermissions(['geolocation']);
  await holdFixes(page);
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, { ...MADE_UP_SEA, accuracy: 8 });
  await positionReady(page);
  log('fresh context; made-up mid-ocean fix; position ready');
  await page.getByRole('button', { name: 'Drop pot', exact: true }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  log('tap Drop pot on the Map tab; saved toast visible');

  const map = page.getByRole('region', { name: 'Map', exact: true });
  const pot = map.getByRole('button', { name: /^Pot 1,/ });
  await expect(pot).toBeVisible();
  await expect(
    map.getByRole('img', { name: /^Current position/ })
  ).toBeVisible();
  await expect(
    map.getByRole('button', { name: '© OpenMapTiles © OpenStreetMap' })
  ).toBeVisible();
  log('the map opens with OpenMapTiles and OpenStreetMap credits showing');
  await page.mouse.move(0, 0);
  await page.clock.fastForward(8000);
  await expect(toastOf(page)).toBeHidden();
  await expect(
    page.getByRole('button', {
      name: /^Nearest gear: Pot 1\b.*Within accuracy$/
    })
  ).toBeVisible();
  const credits = map.getByRole('button', { name: 'Map credits' });
  await expect(credits).toBeVisible();
  log(
    'Map shows Pot 1 and my position; after 5 seconds the credits fold to Map credits; the nearest readout shows Within accuracy'
  );
  await capture('01-map');

  await pot.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Pot 1' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Show on map' })).toHaveCount(
    0
  );
  log('tap Pot 1 on the map; its sheet opens without Show on map');
  await capture('02-sheet-from-map');
  await page.keyboard.press('Escape');
  await expect(pot).toBeFocused();
  log('Escape closes the sheet; focus returns to Pot 1 on the map');

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' })
    .click();
  await sheet.getByRole('button', { name: 'Show on map' }).click();
  await expect(pot).toBeFocused();
  await expect(pot).toBeInViewport();
  await expect(pot).toHaveAttribute('aria-current', 'true');
  log(
    'Gear > Pot 1 > Show on map returns to the Map focused on Pot 1, marked as the shown gear'
  );
  await capture('03-shown-on-map');

  await map.getByRole('button', { name: 'Centre on my position' }).click();
  await expect(pot).toBeInViewport();
  await credits.click();
  const creditLinks = page
    .getByRole('dialog', { name: 'Map credits' })
    .getByRole('link');
  await expect(creditLinks).toHaveText([
    'OpenFreeMap',
    '© OpenMapTiles',
    '© OpenStreetMap contributors'
  ]);
  log(
    'Centre on my position keeps Pot 1 in view; Map credits opens the OpenFreeMap, OpenMapTiles and OpenStreetMap links'
  );
  await capture('04-street-credits');
  await page.keyboard.press('Escape');
  await expect(credits).toBeFocused();

  keep('indexeddb-after.json', await readTrips(page));
  keep('requests.json', requested);
  log('kept read-only IndexedDB and every request URL of this journey');
});

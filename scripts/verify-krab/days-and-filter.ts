#!/usr/bin/env bun
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './recipe';
import { expectAccessibleInBothThemes } from '../../e2e/accessibility';
import { chooseDays } from '../../e2e/day-choices';
import { positionReady, toastOf } from '../../e2e/fixtures';
import { readTrips, recorder } from './evidence';
import { MADE_UP_SEA } from '../../playwright.config';
import { deliverFix, holdFixes } from '../../e2e/held-geolocation';

const LATE_EVENING = new Date('2031-06-10T23:40:00-04:00');
const POT_2_IN_FOR_58_MINUTES = new Date('2031-06-11T01:09:00-04:00');

const dropPotAt = async (page: Page, north: number, name: string) => {
  await deliverFix(page, {
    latitude: MADE_UP_SEA.latitude + north,
    longitude: MADE_UP_SEA.longitude
  });
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot', exact: true }).click();
  await expect(toastOf(page)).toContainText(`${name} dropped`);
};

test.use({ timezoneId: 'America/New_York' });

test('an overnight trip groups gear by day and the Map filter narrows only the map', async ({
  page,
  context
}, info) => {
  test.slow();
  const { log, capture, keep } = recorder(
    page,
    info,
    'days-and-map-filter',
    'Map'
  );
  const requested: string[] = [];
  context.on('request', (request) => requested.push(request.url()));
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const mapArea = page.getByRole('region', { name: 'Map', exact: true });
  const pin = (name: RegExp) => mapArea.getByRole('button', { name });
  const sheet = page.getByRole('dialog');
  const alsoShow = sheet.getByRole('group', { name: 'Also show' });
  const days = sheet.getByRole('radiogroup', { name: 'Days on this trip' });
  const filterButton = mapArea.getByRole('button', { name: /^Filter/ });
  const collectedGear = alsoShow.getByRole('checkbox', {
    name: 'Collected gear',
    exact: true
  });
  const showTime = alsoShow.getByRole('checkbox', {
    name: 'Time in the water',
    exact: true
  });
  const openFilter = async () => {
    await filterButton.click();
    await expect(
      sheet.getByRole('heading', { name: 'Map filter' })
    ).toBeVisible();
  };
  const closeFilter = async () => {
    await sheet.getByRole('button', { name: 'Done' }).click();
    await expect(sheet).toBeHidden();
  };

  await context.grantPermissions(['geolocation']);
  await holdFixes(page);
  await page.clock.install({ time: LATE_EVENING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  keep('indexeddb-before.json', await readTrips(page));
  await dropPotAt(page, 0, 'Pot 1');
  log('New York 23:40; made-up mid-ocean fix; Pot 1 dropped');

  await expect(filterButton).toHaveAccessibleName(
    'Filter, showing gear in the water, time in the water'
  );
  await openFilter();
  await expect(alsoShow).toBeVisible();
  await expect(collectedGear).not.toBeChecked();
  await expect(days).toHaveCount(0);
  log('one-day trip: Map filter has Also show and no Days on this trip');
  await capture('01-filter-one-day');
  await closeFilter();

  await page.clock.fastForward('30:00');
  await dropPotAt(page, 0.001, 'Pot 2');
  log('clock past local midnight (00:10); Pot 2 dropped a little north');

  await tab('Gear').click();
  const day1 = page.getByRole('region', { name: 'Day 1' });
  const day2 = page.getByRole('region', { name: 'Day 2' });
  await expect(day1.getByRole('button')).toHaveText([/Pot 1/]);
  await expect(day2.getByRole('button')).toHaveText([/Pot 2/]);

  log('Gear list: Day 1 holds Pot 1, Day 2 holds Pot 2');
  await capture('02-gear-by-day');

  await tab('Map').click();
  for (const [name, day] of [
    [/^Pot 1, Day 1,/, 'Day 1'],
    [/^Pot 2, Day 2,/, 'Day 2']
  ] as const) {
    await expect(pin(name)).toBeVisible();
    await expect(pin(name)).toContainText(day, { useInnerText: true });
  }
  log('Map: pins named Pot 1, Day 1 and Pot 2, Day 2');
  await capture('03-map-two-days');

  const filterFill = () =>
    filterButton.evaluate((button) => getComputedStyle(button).backgroundColor);
  const nearest = (name: string) =>
    page.getByRole('button', { name: new RegExp(`^Nearest gear: ${name}\\b`) });
  await page.clock.fastForward(10_000);
  await expect(toastOf(page)).toBeHidden();
  await deliverFix(page, MADE_UP_SEA);
  await expect(nearest('Pot 1')).toBeVisible();
  await expect(
    mapArea.getByRole('button', { name: 'Show all gear', exact: true })
  ).toBeVisible();
  const unfilteredFill = await filterFill();
  await openFilter();
  await expectAccessibleInBothThemes(page);
  await page.emulateMedia({ colorScheme: 'light' });
  for (const toggle of [
    collectedGear,
    showTime,
    days.getByRole('radio', { name: 'Today', exact: true }),
    days.getByRole('radio', { name: 'Earlier days', exact: true }),
    days.getByRole('radio', { name: 'All', exact: true })
  ]) {
    const box = await toggle.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  await expect(days.getByRole('radio', { name: 'All' })).toBeChecked();
  log('multi-day: Days on this trip shows, All chosen');
  await capture('04-filter-sheet');
  await chooseDays(days, 'Today');
  await closeFilter();
  await expect(pin(/^Pot 1,/)).toHaveCount(0);
  await expect(pin(/^Pot 2,/)).toBeVisible();
  expect(await filterFill(), 'the Filter button shows it hides gear').not.toBe(
    unfilteredFill
  );
  await expect(
    mapArea.getByRole('button', { name: 'Fit shown gear', exact: true })
  ).toBeVisible();
  await expect(nearest('Pot 2')).toBeVisible();

  log('Today hides Pot 1 and changes nearest gear from Pot 1 to Pot 2');
  await capture('05-today-only');

  const collect = async (day: Locator, name: string) => {
    await tab('Gear').click();
    await day.getByRole('button', { name }).click();
    await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
    await expect(toastOf(page)).toContainText(`${name} collected`);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  };
  await collect(day1, 'Pot 1');
  log('Gear list still lists Day 1 under Today; Pot 1 collected from it');

  await tab('Map').click();
  await openFilter();
  await expect(collectedGear).not.toBeChecked();
  await expect(days.getByRole('radio', { name: 'Today' })).toBeChecked();
  await closeFilter();
  log('Collected gear still off by default, days still Today');

  await tab('Gear').click();
  const collectedList = page.getByRole('region', {
    name: 'Collected',
    exact: true
  });
  await collectedList.getByRole('button', { name: 'Collected 1' }).click();
  await collectedList.getByRole('button', { name: /Pot 1/ }).click();
  await sheet.getByRole('button', { name: 'Show on map' }).click();
  const collected = pin(/^Pot 1, Day 1, collected/);
  await expect(sheet).toBeHidden();
  await expect(collected).toBeVisible();
  await expect(collected).toBeFocused();
  await expect(pin(/^Pot 2, Day 2,/)).toBeVisible();
  log('Show on map: collected Pot 1 dashed pin focused beside Pot 2');
  await capture('06-show-on-map-collected');

  await openFilter();
  await expect(collectedGear).toBeChecked();
  await expect(days.getByRole('radio', { name: 'All' })).toBeChecked();
  log('filter after Show on map: Collected gear on, All days');
  await collectedGear.uncheck();
  await closeFilter();
  await expect(filterButton).toBeFocused();
  await expect(pin(/^Pot 1,/)).toHaveCount(0);
  await expect(pin(/^Pot 2, Day 2,/)).toBeVisible();
  log(
    'Collected gear off over All days: collected Pot 1 pin gone, Pot 2 stays'
  );
  expect(await filterFill()).toBe(unfilteredFill);
  await expect(filterButton).not.toHaveAccessibleName(/collected gear/);
  await expect(pin(/^Fit shown gear$/)).toBeVisible();
  await capture('07-collected-off');
  await openFilter();
  await collectedGear.check();
  await closeFilter();
  await expect(collected).toBeVisible();
  log('Collected gear back on: collected Pot 1 pin back');

  await page.clock.pauseAt(POT_2_IN_FOR_58_MINUTES);
  await page.clock.runFor('00:59');
  const timeLabel = mapArea.getByText('59 min', { exact: true });
  await expect(timeLabel).toBeVisible();
  await openFilter();
  await showTime.uncheck();
  await capture('08-filter-time-off');
  await closeFilter();
  await expect(timeLabel).toHaveCount(0);
  await expect(pin(/^Pot 2, Day 2,/)).toBeVisible();
  log(
    'Time in the water off: the 59m label under Pot 2 is gone, the pin stays'
  );
  await capture('09-no-time-labels');
  await openFilter();
  await showTime.check();
  await closeFilter();
  await expect(timeLabel).toHaveCount(1);
  await expect(pin(/^Pot 2, Day 2,/)).toBeVisible();
  await openFilter();
  await showTime.uncheck();
  await closeFilter();
  await page.clock.resume();

  await page.reload();
  await openFilter();
  await expect(showTime).toBeChecked();
  await expect(collectedGear).not.toBeChecked();
  log(
    'Time in the water restores the label, then reload resets the unchecked choice'
  );

  await closeFilter();
  await expect(pin(/^Pot 2, Day 2,/)).toBeVisible();
  await expect(pin(/^Pot 1,/)).toHaveCount(0);
  await openFilter();
  await showTime.uncheck();
  await chooseDays(days, 'Earlier days');
  await closeFilter();
  await expect(mapArea.getByText('No matching gear')).toBeVisible();
  await expect(pin(/^Pot [12],/)).toHaveCount(0);
  await pin(/^Show all$/).click();
  await expect(filterButton).toBeFocused();
  await expect(filterButton).not.toHaveAccessibleName(/time in the water/);
  await expect(mapArea.getByText('No matching gear')).toBeHidden();
  await expect(collected).toBeInViewport();
  await expect(pin(/^Pot 2, Day 2,/)).toBeVisible();
  log(
    'Reload hid collected gear. Show all restored both days and kept time labels off.'
  );
  await collect(day2, 'Pot 2');
  await collectedList.getByRole('button', { name: 'Collected 2' }).click();
  await expect(collectedList.getByRole('heading', { level: 3 })).toHaveText([
    'Day 1',
    'Day 2'
  ]);
  for (const [day, name] of [
    ['Collected Day 1', /Pot 1/],
    ['Collected Day 2', /Pot 2/]
  ] as const) {
    await expect(
      collectedList.getByRole('region', { name: day }).getByRole('button')
    ).toHaveText([name]);
  }
  log('collect Pot 2 and check the collected rows under Day 1 and Day 2');

  keep('indexeddb-after.json', await readTrips(page));
  keep('requests.json', requested);
  log('kept trips and every request URL of this journey');
});

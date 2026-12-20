#!/usr/bin/env bun
import { positionReady, toastOf } from '../../e2e/fixtures';
import { deliverFix, holdFixes } from '../../e2e/held-geolocation';
import { MADE_UP_SEA } from '../../playwright.config';
import { readTrips, recorder } from './evidence';
import { testWithFixtureProviders as test, expect } from './recipe';

test('pickup distance follows a corrected mark and its restoration', async ({
  page
}, info) => {
  test.setTimeout(90000);
  const { capture, keep, log } = recorder(page, info, 'on-water-tools', 'Map');
  const sheet = page.getByRole('dialog');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  };
  const plan = async () => {
    await button('Map tools, tracking').click();
    await button('Pickup planner').click();
    await expect(sheet).toContainText('Ready 12:30');
  };

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.context().grantPermissions(['geolocation']);
  await page.clock.setFixedTime(new Date('2030-06-07T12:00:00-04:00'));
  await holdFixes(page);
  await page.goto('/');
  await button('Turn on location').click();
  await deliverFix(page, MADE_UP_SEA);
  await positionReady(page);
  await button('Map tools').click();
  await button('Offline maps').click();
  await expect(button('Download area')).toBeEnabled();
  await capture('01-offline-area', button('Download area'));
  await button('Back to map tools').click();
  await expect(button('Offline maps')).toBeFocused();
  await button('Boat tracking').click();
  await button('Start tracking').click();
  await capture('02-launch', button('Pause tracking'));
  await close();
  log('Checked download controls and started recording before the first drop');

  await button('Drop pot').click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  const pot = page
    .getByRole('main')
    .getByRole('button', { name: /^Pot 1 .*in the water/i });
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  const map = page.getByRole('tab', { name: 'Map', exact: true });
  await gear.click();
  await pot.click();
  keep('drop.json', await readTrips(page));
  await button('Soak alarm').click();
  await button('Enable and test sound').scrollIntoViewIfNeeded();
  await capture('03-alarm', button('Enable and test sound'));
  await button('30 min').click();
  await expect(sheet).toContainText('30 min · Alarm');
  await button('Correct position').click();
  await sheet.getByLabel('Latitude').fill(String(MADE_UP_SEA.latitude + 0.01));
  await sheet.getByLabel('Reason').fill('Checked buoy');
  await button('Save position').click();
  await expect(sheet).toContainText('Manual position · Checked buoy');
  await button('Correct position').click();
  await button('Restore original').scrollIntoViewIfNeeded();
  await capture('04-corrected', button('Restore original'));
  keep('corrected.json', await readTrips(page));
  await close();
  await map.click();
  await plan();
  await capture('05-planner', sheet.getByText('1.20 nm', { exact: true }));
  await close();
  log('Planned a round trip to the mark 0.01 degrees north of launch');

  await gear.click();
  await pot.click();
  await button('Correct position').click();
  await button('Restore original').click();
  await expect(sheet).not.toContainText('Manual position');
  keep('restored.json', await readTrips(page));
  await close();
  await map.click();
  await plan();
  await expect(sheet.getByText('0.00 nm', { exact: true })).toBeVisible();
  log('Restored the mark at launch and checked the distance and ready time');
});

#!/usr/bin/env bun
import { positionReady, toastOf } from '../../e2e/fixtures';
import { deliverFix, holdFixes } from '../../e2e/held-geolocation';
import { MADE_UP_SEA } from '../../playwright.config';
import { readTrips, recorder } from './evidence';
import { testWithFixtureProviders as test, expect } from './recipe';

test('the planner includes the return to launch', async ({ page }, info) => {
  test.setTimeout(90000);
  const { capture, keep, log } = recorder(page, info, 'on-water-tools', 'Map');
  const sheet = page.getByRole('dialog');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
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

  await page.clock.setFixedTime(new Date('2030-06-07T12:06:00-04:00'));
  await deliverFix(page, {
    ...MADE_UP_SEA,
    latitude: MADE_UP_SEA.latitude + 0.01
  });
  await button('Drop pot').click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  keep('drop.json', await readTrips(page));
  await page.clock.setFixedTime(new Date('2030-06-07T12:12:00-04:00'));
  await deliverFix(page, MADE_UP_SEA);
  await button('Map tools, tracking').click();
  await button('Pickup planner').click();
  await capture('03-planner', sheet.getByText('1.20 nm', { exact: true }));
  await close();
  log('Planned a round trip to the mark 0.01 degrees north of launch');
});

import type { Page } from '@playwright/test';
import { expect, positionReady, test, toastOf } from './fixtures';
import { MADE_UP_SEA } from '../playwright.config';
import { chooseDays } from './day-choices';
import { deliverFix, holdFixes } from './held-geolocation';

const LATE_EVENING = new Date('2031-06-10T23:40:00-04:00');

const dropPotAt = async (page: Page, north: number, name: string) => {
  await deliverFix(page, {
    latitude: MADE_UP_SEA.latitude + north,
    longitude: MADE_UP_SEA.longitude
  });
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText(`${name} dropped`);
};

test.use({ timezoneId: 'America/New_York' });

test('with Today chosen, an open Gear here chooser keeps its gear across midnight, and Close returns focus to the map', async ({
  page
}) => {
  const mapArea = page.getByRole('region', { name: 'Map', exact: true });
  const group = mapArea.getByRole('button', {
    name: /^Pot \d Day 2 \+1 more here/
  });
  const sheet = page.getByRole('dialog');
  const chooser = sheet.getByRole('heading', { name: '2 gear here' });

  await holdFixes(page);
  await page.clock.install({ time: LATE_EVENING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await dropPotAt(page, 0.0005, 'Pot 1');
  await page.clock.fastForward('24:15:00');
  await dropPotAt(page, 0, 'Pot 2');
  await dropPotAt(page, 0, 'Pot 3');
  await page.clock.fastForward(10_000);
  await expect(toastOf(page)).toBeHidden();

  await mapArea.getByRole('button', { name: /^Filter/ }).click();
  const days = sheet.getByRole('radiogroup', { name: 'Days on this trip' });
  await page.setViewportSize({ width: 320, height: 640 });
  await chooseDays(days, 'Earlier days');
  await page.setViewportSize({ width: 375, height: 812 });
  await chooseDays(days, 'Today');
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();
  await expect(mapArea.getByRole('button', { name: /^Pot 1,/ })).toHaveCount(0);

  await group.click();
  await expect(chooser).toBeVisible();
  await page.clock.fastForward('20:00');
  await expect(group, 'midnight moves Pot 2 and Pot 3 off Today').toHaveCount(
    0
  );
  await expect(chooser).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^Pot \d,/ })).toHaveText([
    /Pot 2/,
    /Pot 3/
  ]);

  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
  await expect(mapArea.locator('canvas')).toBeFocused();
});

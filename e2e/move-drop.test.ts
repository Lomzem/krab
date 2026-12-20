import type { Page } from '@playwright/test';
import { expect, storedPlacements, test, toastOf } from './fixtures';
import {
  deliverFix,
  denyLocation,
  holdFixes,
  letFixAge
} from './held-geolocation';

const START = new Date('2031-03-04T05:00:00Z');
const PAUSED = new Date('2031-03-04T06:00:00Z');
const MADE_UP_SEA = { latitude: -47.1, longitude: -128.6, accuracy: 5 };
const AWAY = { ...MADE_UP_SEA, latitude: -47.1009 };
const SOAK_MS = 20 * 60_000;

test('Move here puts gear at a fresh fix with a new drop time, Undo puts it back where and when it was, and a stale or denied fix keeps it in place', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const move = sheet.getByRole('button', { name: 'Move here' });
  const row = page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' })
    .filter({ hasText: 'in the water' });
  await holdFixes(page);
  await letFixAge(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);
  await deliverFix(page, MADE_UP_SEA, PAUSED);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  const dropped = [
    { kind: 'pot', placedAt: PAUSED.getTime(), lat: MADE_UP_SEA.latitude }
  ];
  await expect.poll(() => storedPlacements(page)).toEqual(dropped);

  await page.clock.runFor(SOAK_MS);
  const later = new Date(PAUSED.getTime() + SOAK_MS);
  await deliverFix(page, AWAY, later);
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await expect(row).toContainText('20 min in the water');
  await expect(row).toContainText('330 ft');
  await row.click();
  await expect(move).toBeVisible();
  await expect(move).toHaveAccessibleDescription('Restarts the soak');
  await expect(sheet.getByText('Restarts the soak')).toBeInViewport({
    ratio: 1
  });

  await move.click();
  await expect(sheet).toBeHidden();
  await expect(toastOf(page)).toContainText('Pot 1 moved');
  await expect(row).toContainText('0 min in the water');
  await expect(row).toContainText('Within accuracy');
  expect(await storedPlacements(page)).toEqual([
    { kind: 'pot', placedAt: later.getTime(), lat: AWAY.latitude }
  ]);

  await toastOf(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 moved back');
  await expect(row).toContainText('20 min in the water');
  await expect(row).toContainText('330 ft');
  expect(await storedPlacements(page)).toEqual(dropped);

  await page.clock.runFor(5001);
  await row.click();
  await move.click();
  await expect(sheet).toContainText("Couldn't move, no fresh position");
  await expect(sheet).toBeVisible();
  expect(await storedPlacements(page)).toEqual(dropped);

  await deliverFix(page, AWAY, new Date(later.getTime() + 5001));
  await denyLocation(page);
  await move.click();
  await expect(sheet).toContainText("Couldn't move, location off");
  expect(await storedPlacements(page)).toEqual(dropped);
});

const openFirstPot = async (page: Page) => {
  await holdFixes(page);
  await letFixAge(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);
  await deliverFix(page, MADE_UP_SEA, PAUSED);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Pot 1 .*in the water/i })
    .click();
};

test('a corrected mark keeps its alarm through a snooze, then acknowledgment clears it', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const button = (name: string) =>
    sheet.getByRole('button', { name, exact: true });
  await openFirstPot(page);
  await button('Soak alarm').click();
  await button('Enable sound').click();
  await expect(button('Mute alarms').or(button('Retry sound'))).toBeVisible();
  await button('30 min').click();
  await expect(sheet).toContainText('30 min · Alarm');
  await expect(button('Move here')).toHaveAccessibleDescription(
    'Restarts soak, clears alarm'
  );
  await button('Correct position').click();
  await sheet.getByLabel('Latitude').fill('91');
  await sheet.getByLabel('Reason').fill('Manual check');
  await button('Save position').click();
  await expect(sheet).toContainText('Latitude from -90 to 90');
  await sheet.getByLabel('Latitude').fill(String(AWAY.latitude));
  await button('Save position').click();
  await expect(sheet).toContainText('Manual position · Manual check');
  expect(await storedPlacements(page)).toEqual([
    { kind: 'pot', placedAt: PAUSED.getTime(), lat: AWAY.latitude }
  ]);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  const due = page.getByRole('button', { name: /Soak due.*Pot 1/ });
  await page.clock.fastForward(30 * 60000 - 1);
  await expect(due).toHaveCount(0);
  await page.clock.fastForward(1);
  await due.click();
  await button('Snooze 10 min').click();
  await expect(button('Snooze 10 min')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(due).toHaveCount(0);
  await page.clock.fastForward(600000);
  await due.click();
  await button('Acknowledge').click();
  await expect(sheet).toContainText('Acknowledged');
  await button('Correct position').click();
  await button('Restore original').click();
  await expect
    .poll(() => storedPlacements(page))
    .toEqual([
      { kind: 'pot', placedAt: PAUSED.getTime(), lat: MADE_UP_SEA.latitude }
    ]);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(due).toHaveCount(0);
});

const soundTest = test.extend({ browserName: 'chromium' });
soundTest(
  'foreground tones repeat each minute, stop on snooze and finish on acknowledgment',
  async ({ page }) => {
    await page.addInitScript(() => {
      let count = 0;
      OscillatorNode.prototype.start = function (time?: number) {
        AudioScheduledSourceNode.prototype.start.call(this, time);
        document.documentElement.dataset.tones = String(++count);
      };
    });
    const tones = async (expected: number) =>
      expect(page.locator('html')).toHaveAttribute(
        'data-tones',
        String(expected)
      );
    await openFirstPot(page);
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const sheet = page.getByRole('dialog');
    await button('Soak alarm').click();
    await button('30 min').click();
    await button('Sound off · Enable sound').click();
    await tones(2);
    await button('Sound on · Mute alarms').click();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await page.clock.fastForward(30 * 60000);
    const due = page.getByRole('button', { name: /Soak due.*Pot 1/ });
    await expect(due).toBeVisible();
    await tones(2);
    await button('Sound off · Enable sound').click();
    await tones(4);
    await page.clock.fastForward(59999);
    await tones(4);
    await page.clock.fastForward(1);
    await tones(6);
    await due.click();
    await button('Snooze 10 min').click();
    await expect(button('Snooze 10 min')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await page.clock.fastForward(599999);
    await tones(6);
    await page.clock.fastForward(1);
    await tones(8);
    await due.click();
    await button('Acknowledge').click();
    await expect(sheet).toContainText('Acknowledged');
    await page.clock.fastForward(120000);
    await tones(8);
  }
);

test('custom minutes open on demand and an invalid duration leaves the alarm off', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openFirstPot(page);
  const sheet = page.getByRole('dialog');
  const button = (name: string) =>
    sheet.getByRole('button', { name, exact: true });
  const duration = sheet.getByLabel('Minutes', { exact: true });
  await button('Soak alarm').click();
  await expect(duration).toHaveCount(0);
  await button('Custom').click();
  await duration.fill('0');
  await button('Set alarm').click();
  await expect(duration).toHaveAttribute('aria-invalid', 'true');
  await expect(button('Turn off alarm')).toHaveCount(0);
  await duration.fill('17');
  await button('Set alarm').click();
  await expect(sheet).toContainText('17 min · Alarm');
  await button('Soak alarm').click();
  await expect(duration).toHaveCount(0);
  await button('Turn off alarm').click();
  await expect(sheet).not.toContainText('17 min · Alarm');
});

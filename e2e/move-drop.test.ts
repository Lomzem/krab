import { expect, seedTrips, storedPlacements, test, toastOf } from './fixtures';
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

test('an older trip keeps its corrected mark and elapsed soak without alarms or position controls', async ({
  page
}) => {
  const startedAt = PAUSED.getTime() - SOAK_MS;
  await page.clock.setFixedTime(PAUSED);
  await holdFixes(page);
  await page.goto('/');
  await seedTrips(page, [
    {
      id: 'older-trip',
      startedAt,
      endedAt: null,
      pots: 1,
      collected: 0,
      firstPlacement: {
        position: { lat: AWAY.latitude, lon: AWAY.longitude, accuracyM: 0 },
        noPosition: null,
        alarm: { id: 'old-alarm', at: startedAt, minutes: 10 },
        correction: {
          id: 'old-mark',
          at: startedAt,
          reason: 'Checked buoy',
          original: {
            position: {
              lat: MADE_UP_SEA.latitude,
              lon: MADE_UP_SEA.longitude,
              accuracyM: 5
            },
            noPosition: null
          }
        }
      }
    }
  ]);
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, MADE_UP_SEA, PAUSED);
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const row = page
    .getByRole('main')
    .getByRole('button', { name: /^Pot 1 .*in the water/i });
  await expect(row).toContainText('20 min in the water');
  await expect(row).toContainText('330 ft');
  await expect(page.getByRole('button', { name: /Soak due/ })).toHaveCount(0);
  await page.clock.setFixedTime(new Date(PAUSED.getTime() + 5 * 60_000));
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange'))
  );
  await expect(row).toContainText('25 min in the water');
  await row.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: 'Move here' })).toBeVisible();
  await expect(
    sheet.getByRole('button', {
      name: /Soak alarm|Correct position|Snooze|Acknowledge|Restore original/i
    })
  ).toHaveCount(0);
});

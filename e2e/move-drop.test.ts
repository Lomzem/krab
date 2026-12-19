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

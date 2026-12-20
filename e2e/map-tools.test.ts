import type { Page } from '@playwright/test';
import { shareInColour } from './gear-on-map';
import { expect, positionReady, test, toastOf, workerReady } from './fixtures';
import { MADE_UP_SEA } from '../playwright.config';
import { deliverFix, holdFixes, letFixAge } from './held-geolocation';

const installCoast = async (page: Page) => {
  const server = 'https://tiles.openfreemap.org/planet';
  const geometry = [9, 0, 0, 26, 154, 51, 0, 0, 128, 64, 153, 51, 0, 15];
  const feature = [24, 3, 34, geometry.length, ...geometry];
  const layer = [
    120,
    2,
    10,
    5,
    ...Buffer.from('water'),
    40,
    128,
    32,
    18,
    feature.length,
    ...feature
  ];

  await page.addInitScript(
    ({ server, layer }) => {
      const base = window.fetch.bind(window);
      window.fetch = (request, init) => {
        const url =
          request instanceof Request ? request.url : request.toString();
        if (!navigator.onLine || !url.startsWith(server))
          return base(request, init);
        return Promise.resolve(
          url === server
            ? Response.json({ tiles: [server + '/sample/{z}/{x}/{y}.pbf'] })
            : new Response(new Uint8Array([26, layer.length, ...layer]), {
                headers: { 'content-type': 'application/x-protobuf' }
              })
        );
      };
    },
    { server, layer }
  );
};

test.use({ timezoneId: 'America/New_York' });
test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' });

  test('a saved coast renders on an offline reload and can be removed', async ({
    page,
    context,
    providers
  }) => {
    await installCoast(page);
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    await page.goto('/');
    await button('Turn on location').click();
    await positionReady(page);
    await workerReady(page);
    await button('Map tools').click();
    await button('Offline maps').click();
    await button('Download area').click();
    await expect(page.getByText('Saved area', { exact: true })).toBeVisible();
    await button('Show saved map').press('Enter');
    await expect(page.getByText('Saved map', { exact: true })).toBeVisible();

    providers.cutOff();

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('Saved map', { exact: true })).toBeVisible();
    const shore = async () => {
      const box = await page
        .getByRole('region', { name: 'Map view' })
        .boundingBox();
      if (!box) return false;
      const y = box.y + box.height / 2 - 20;
      const x = box.x + box.width / 2;
      const sea = await shareInColour(
        page,
        { x: x - 100, y, width: 40, height: 40 },
        'rgb(207,226,236)'
      );
      const land = await shareInColour(
        page,
        { x: x + 60, y, width: 40, height: 40 },
        'rgb(238,236,230)'
      );

      return sea > 0.8 && land > 0.8;
    };
    await expect.poll(shore, { timeout: 10000 }).toBe(true);
    await button('Map tools').click();
    await button('Offline maps').click();
    await page.getByRole('button', { name: /Saved area/ }).click();
    await button('Delete map').click();
    await button('Delete saved map').click();
    await expect(page.getByText('Saved area', { exact: true })).toBeHidden();
  });
});

const tapTest = test.extend({ browserName: 'chromium' });
tapTest(
  'a tap opens the chosen map tool and Close returns to the map',
  async ({ page }) => {
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    await page.goto('/');
    await button('Turn on location').tap();
    await positionReady(page);
    for (const tool of ['Boat tracking', 'Pickup planner']) {
      await button('Map tools').tap();
      await button(tool).tap();
      const sheet = page.getByRole('dialog', { name: tool });
      await expect(sheet).toBeVisible();
      await sheet.getByRole('button', { name: 'Close' }).tap();
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(button('Map tools')).toBeVisible();
    }
  }
);

test('the launch track follows the first drop, pauses on reload and clears with its trip', async ({
  page
}) => {
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: true });
  await page.clock.install();
  await holdFixes(page);
  await letFixAge(page);
  await page.goto('/');
  await button('Turn on location').click();
  await page.clock.pauseAt(
    new Date((await page.evaluate(() => Date.now())) + 1000)
  );
  await deliverFix(page, MADE_UP_SEA);
  await positionReady(page);
  await button('Map tools').click();
  await button('Boat tracking').click();
  await button('Start tracking').click();
  await expect(button('Pause tracking')).toBeVisible();
  for (let i = 1; i <= 4; i++) {
    await page.clock.fastForward(3000);
    await deliverFix(page, {
      ...MADE_UP_SEA,
      longitude: MADE_UP_SEA.longitude + 0.0002 * i
    });
  }
  await expect(page.getByText('2 positions')).toBeVisible();
  await page.keyboard.press('Escape');
  await button('Drop pot').click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await button('Map tools, tracking').click();
  await button(/^Boat tracking/).click();
  await expect(page.getByText('2 positions')).toBeVisible();
  await page.clock.fastForward(60000);
  await deliverFix(page, {
    ...MADE_UP_SEA,
    latitude: MADE_UP_SEA.latitude + 0.002
  });
  await expect(page.getByText('3 positions')).toBeVisible();

  await page.reload();
  await button('Map tools').click();
  await button('Boat tracking').click();
  await expect(button('Resume tracking')).toBeVisible();
  await expect(page.getByText('3 positions')).toBeVisible();
  const tracks = () =>
    page.evaluate(
      () =>
        new Promise<unknown[]>((resolve, reject) => {
          const open = indexedDB.open('krab-boat');
          open.onerror = () => {
            reject(new Error('Open tracks'));
          };
          open.onsuccess = () => {
            const db = open.result;
            const query = db
              .transaction('tracks')
              .objectStore('tracks')
              .getAll();
            db.close();
            query.onsuccess = () => {
              resolve(query.result);
            };
          };
        })
    );
  expect(await tracks()).toMatchObject([
    { points: [{ gap: true }, { gap: false }, { gap: true }] }
  ]);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await button('End trip').click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'End trip' })
    .click();
  await page.getByRole('tab', { name: 'Past trips', exact: true }).click();
  await button(/1 drop, 1 uncollected/).click();
  await button('Delete trip').click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Delete trip' })
    .click();
  await expect.poll(tracks).toEqual([]);
});

test('the planner includes the soak alarm in the deadline and keeps edits on reconnect', async ({
  page,
  context
}) => {
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: true });
  await page.clock.setFixedTime(new Date('2030-06-07T12:00:00-04:00'));
  await page.goto('/');
  await button('Turn on location').click();
  await positionReady(page);
  await button('Drop pot').click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await button(/^Pot 1,/).click();
  await button('Soak alarm').click();
  await button('30 min').click();
  await expect(page.getByText(/30 min · Alarm/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await button('Map tools').click();
  await button('Pickup planner').click();
  const sheet = page.getByRole('dialog', { name: 'Pickup planner' });
  await expect(sheet).toContainText('Straight-line estimates');
  await expect(sheet).toContainText('1 of 1 selected');
  await expect(sheet).toContainText('Ready 12:30');
  await button('Trip settings').click();
  await page.getByLabel('Return by').fill('2030-06-07T12:20');
  await expect(sheet).toContainText('12 min late');
  await page.getByLabel('Speed').fill('8');
  await context.setOffline(true);
  await context.setOffline(false);
  await expect(page.getByLabel('Speed')).toHaveValue('8');
  await button('Trip settings').click();
  await expect(sheet.getByText('Return 12:32 PM')).toBeVisible();
  await expect(sheet.getByText('12 min late')).toBeVisible();
  await sheet.getByRole('button', { name: /Pot 1 Ready/ }).click();
  await expect(sheet).toContainText('0 of 1 selected');
  await expect(sheet).not.toContainText('min late');
});

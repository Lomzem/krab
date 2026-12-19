import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import {
  expect,
  holdStorage,
  positionReady,
  releaseStorage,
  seedTrips,
  storedDrops,
  storedPlacements,
  test,
  toastOf,
  withoutTabUpdates
} from './fixtures';
import { expectAccessibleInBothThemes } from './accessibility';
import { MADE_UP_SEA } from '../playwright.config';
import { deliverFix, holdFixes } from './held-geolocation';
import {
  failStorage,
  holdFirstOpen,
  holdNextRead,
  injectStorageFaults,
  releaseFirstOpen,
  releaseHeldRead
} from './storage-faults';

const MORNING = new Date('2031-06-10T07:30:00-04:00');
const TRIP_LOAD_FAILED = "Couldn't load the trip";
const PAST_LOAD_FAILED = "Couldn't load past trips";
const EMPTY_GEAR = 'Nothing in the water';

test.use({ timezoneId: 'America/New_York' });

const tab = (page: Page, name: string) =>
  page.getByRole('tab', { name, exact: true });

const inWaterRow = (page: Page, name: string) =>
  page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: name })
    .filter({ hasText: 'in the water' });

const dropPot = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText(`${name} dropped`);
};

const startWithLocation = async (page: Page) => {
  await injectStorageFaults(page);
  await page.clock.install({ time: MORNING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
};

const endTheTrip = async (page: Page) => {
  const confirmation = page.getByRole('alertdialog', { name: 'End trip?' });
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'End trip' }).click();
  await confirmation.getByRole('button', { name: 'End trip' }).click();
  await expect(confirmation).toBeHidden();
};

test('a trip whose stored records fail to read shows that it could not load, not an empty trip, and Retry loads the running trip and past trips', async ({
  page
}) => {
  const main = page.getByRole('main');
  const pastTrip = main.getByRole('button', {
    name: 'Tuesday, June 10, 2031 1 drop, 1 uncollected',
    exact: true
  });

  await startWithLocation(page);
  await dropPot(page, 'Pot 1');
  await endTheTrip(page);
  await tab(page, 'Map').click();
  await dropPot(page, 'Pot 1');

  await failStorage(page, 'reads');
  await page.reload();
  await expect(main).toContainText(TRIP_LOAD_FAILED);
  await expect(page.getByText(EMPTY_GEAR)).toHaveCount(0);
  await expect(main.getByRole('region', { name: 'Map view' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await expectAccessibleInBothThemes(page);
  await tab(page, 'Gear').click();
  await expect(main).toContainText(TRIP_LOAD_FAILED);
  await expect(page.getByText(EMPTY_GEAR)).toHaveCount(0);
  await tab(page, 'Past trips').click();
  await expect(main).toContainText(PAST_LOAD_FAILED);
  await expect(main).not.toContainText('No past trips');

  await tab(page, 'Gear').click();
  await failStorage(page, null);
  await holdNextRead(page);
  await main.getByRole('button', { name: 'Retry' }).click();
  await expect(
    main.getByRole('button', { name: 'Loading trip' })
  ).toBeVisible();
  await releaseHeldRead(page);
  await expect(inWaterRow(page, 'Pot 1')).toBeVisible();
  await expect(main).not.toContainText(TRIP_LOAD_FAILED);
  await tab(page, 'Past trips').click();
  await expect(pastTrip).toBeVisible();
  await expect(main).not.toContainText(PAST_LOAD_FAILED);
});

test('storage that fails to open says the trip could not load, Retry opens it again, and a drop while it could not load opens it and shows the whole trip', async ({
  page
}) => {
  const main = page.getByRole('main');

  await startWithLocation(page);
  await dropPot(page, 'Pot 1');

  await failStorage(page, 'open');
  await page.reload();
  await tab(page, 'Gear').click();
  await expect(main).toContainText(TRIP_LOAD_FAILED);
  await expect(main).not.toContainText(EMPTY_GEAR);
  await failStorage(page, null);
  await main.getByRole('button', { name: 'Retry' }).click();
  await expect(inWaterRow(page, 'Pot 1')).toBeVisible();

  await failStorage(page, 'open');
  await page.reload();
  await tab(page, 'Gear').click();
  await expect(main).toContainText(TRIP_LOAD_FAILED);
  await failStorage(page, null);
  await tab(page, 'Map').click();
  await dropPot(page, 'Pot 2');
  await positionReady(page);
  await tab(page, 'Gear').click();
  await expect(inWaterRow(page, 'Pot 1')).toBeVisible();
  await expect(inWaterRow(page, 'Pot 2')).toBeVisible();
  await expect(main).not.toContainText(TRIP_LOAD_FAILED);
});

test('a double tap while storage is still opening makes one drop attempt, and its Cancel saves nothing', async ({
  page
}) => {
  const main = page.getByRole('main');

  await holdFixes(page);
  await holdFirstOpen(page);
  await page.goto('/');
  await expect(page.getByRole('main')).toContainText('Loading trip');
  await expect(page.getByText(EMPTY_GEAR)).toHaveCount(0);
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(page.getByText('Finding position')).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Drop pot' })
    .evaluate((button: HTMLElement) => {
      button.click();
      button.click();
    });
  await expect(
    page.getByRole('heading', { name: 'Waiting for position' })
  ).toBeFocused();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(toastOf(page)).toContainText('Drop cancelled');
  await releaseFirstOpen(page);
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeEnabled();
  expect(await storedDrops(page)).toBe(0);

  await deliverFix(page, MADE_UP_SEA);
  await positionReady(page);
  await dropPot(page, 'Pot 1');
  await tab(page, 'Gear').click();
  await expect(main).toContainText('1 in the water');
  await expect(inWaterRow(page, 'Pot 1')).toHaveCount(1);
});

test('a drop tapped while storage is still opening keeps the tap time and the fix at the tap', async ({
  page
}) => {
  const pot = inWaterRow(page, 'Pot 1');

  await holdFixes(page);
  await holdFirstOpen(page);
  await page.clock.install({ time: MORNING });
  await page.goto('/');
  await expect(page.getByRole('main')).toContainText('Loading trip');
  await expect(page.getByText(EMPTY_GEAR)).toHaveCount(0);
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, MADE_UP_SEA);
  await page.getByRole('button', { name: 'Drop pot' }).click();

  await page.clock.fastForward('10:00');
  const away = {
    latitude: MADE_UP_SEA.latitude + 0.01,
    longitude: MADE_UP_SEA.longitude
  };
  await deliverFix(page, away);
  await releaseFirstOpen(page);
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.clock.fastForward(15_000);
  await deliverFix(page, away);
  await tab(page, 'Gear').click();
  await expect(pot).toContainText('10 min');
  await expect(pot).toContainText('0.7 mi');
});

test('a drop saved while an older reload is still reading stays on the Gear list after that reload finishes', async ({
  page,
  context
}) => {
  const sheet = page.getByRole('dialog');
  const inWater = page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'in the water' });

  await withoutTabUpdates(page);
  await startWithLocation(page);
  await dropPot(page, 'Pot 1');
  await dropPot(page, 'Pot 2');
  await tab(page, 'Gear').click();
  await expect(inWater).toHaveCount(2);

  const other = await context.newPage();
  await other.goto('/');
  await tab(other, 'Gear').click();
  await inWaterRow(other, 'Pot 1').click();
  await other
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete drop' })
    .dblclick();
  await expect(toastOf(other)).toContainText('Pot 1 deleted');
  await other.close();

  await inWaterRow(page, 'Pot 1').click();
  await holdNextRead(page);
  await sheet.getByRole('button', { name: 'Delete drop' }).dblclick();
  await expect(sheet).toBeHidden();
  await tab(page, 'Map').click();
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 3 dropped');
  await tab(page, 'Gear').click();
  await expect(inWaterRow(page, 'Pot 3')).toHaveCount(1);

  await releaseHeldRead(page);
  await expect(inWaterRow(page, 'Pot 3')).toHaveCount(1);
  await expect(inWaterRow(page, 'Pot 2')).toHaveCount(1);
  await expect(inWater).toHaveCount(2);
});

test('two tabs each dropping gear show each other’s drops without a reload, and every drop stays after both reload', async ({
  page,
  context
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await dropPot(page, 'Pot 1');

  const other = await context.newPage();
  await other.goto('/');
  await dropPot(other, 'Pot 2');

  await tab(page, 'Gear').click();
  await expect(inWaterRow(page, 'Pot 2')).toHaveCount(1);
  await tab(page, 'Map').click();
  await dropPot(page, 'Pot 3');
  await tab(other, 'Gear').click();
  await expect(inWaterRow(other, 'Pot 3')).toHaveCount(1);

  await page.reload();
  await other.reload();
  for (const shown of [page, other]) {
    await tab(shown, 'Gear').click();
    for (const name of ['Pot 1', 'Pot 2', 'Pot 3'])
      await expect(inWaterRow(shown, name)).toHaveCount(1);
  }
  expect(await storedDrops(page)).toBe(3);
});

test('a failed End trip write keeps the unsaved drop and its setup available for Retry', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await startWithLocation(page);
  await dropPot(page, 'Pot 1');
  await page.getByRole('button', { name: 'Next drop', exact: true }).click();
  const setup = page.getByRole('dialog');
  await setup.getByRole('combobox', { name: 'Bait' }).fill('Squid');
  await setup.getByLabel('Depth').fill('70');
  await setup.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(setup).toBeHidden();

  await failStorage(page, 'writes');
  await page.getByRole('button', { name: 'Drop pot' }).click();
  const recovery = page.getByRole('region', { name: 'Unsaved drops' });
  await expect(recovery).toContainText('1 unsaved');
  await expect(
    page.getByRole('button', { name: 'Next drop ready' })
  ).toBeVisible();
  await tab(page, 'Gear').click();
  const end = page.getByRole('main').getByRole('button', { name: 'End trip' });
  await end.click();
  const ask = page.getByRole('alertdialog', { name: 'End trip?' });
  await expect(ask).toContainText('Squid · 70 ft');
  await expect(ask).toContainText('7:30:');
  await ask.getByRole('button', { name: 'Discard and end trip' }).click();
  await expect(ask).toContainText("Couldn't end the trip");
  await ask.getByRole('button', { name: 'Keep trip going' }).click();
  await expect(end).toBeFocused();
  expect(await storedDrops(page)).toBe(1);
  await failStorage(page, null);
  await recovery.getByRole('button', { name: 'Retry' }).click();
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  await expect(recovery).toBeHidden();
  await page.reload();
  await tab(page, 'Gear').click();
  await inWaterRow(page, 'Pot 2').click();
  await expect(setup.getByRole('combobox', { name: 'Bait' })).toHaveValue(
    'Squid'
  );
  await expect(setup.getByLabel('Depth')).toHaveValue('70');
  expect(await storedDrops(page)).toBe(2);
});

test('one unreadable trip record leaves the other trips listed and exportable, and downloads unchanged for recovery', async ({
  page
}) => {
  const day = 24 * 60 * 60 * 1000;
  const startedAt = Date.parse('2031-05-01T08:00:00-04:00');
  const main = page.getByRole('main');
  const unreadable = main.getByRole('region', { name: '1 trip unreadable' });
  await page.goto('/');
  await seedTrips(
    page,
    Array.from({ length: 30 }, (_, index) => ({
      id: `past-${String(index + 1)}`,
      startedAt: startedAt + index * day,
      endedAt: startedAt + index * day + 4 * 60 * 60 * 1000,
      pots: 2,
      collected: 1
    }))
  );
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const request = indexedDB.open('krab');
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('trips', 'readwrite');
          const store = tx.objectStore('trips');
          const row = store.get('past-1');
          row.onsuccess = () => {
            store.put({ ...row.result, endedAt: 'not a time' });
          };
          tx.oncomplete = () => {
            db.close();
            done();
          };
        };
      })
  );
  await page.reload();
  await tab(page, 'Past trips').click();

  await expect(unreadable).toBeVisible();
  await expect(main).not.toContainText(PAST_LOAD_FAILED);
  await expect(
    main.getByRole('group', { name: 'Past trip totals' })
  ).toContainText('29 trips');

  const raw = page.waitForEvent('download');
  await unreadable.getByRole('button', { name: 'Download record' }).click();
  const rawFile = await raw;
  expect(rawFile.suggestedFilename()).toBe('krab-unreadable-trips.json');
  const records: unknown = JSON.parse(
    await readFile(await rawFile.path(), 'utf8')
  );
  expect(records).toMatchObject([{ id: 'past-1', endedAt: 'not a time' }]);

  await main.getByRole('button', { name: 'Export CSV' }).click();
  const csv = page.waitForEvent('download');
  await page
    .getByRole('alertdialog', { name: 'Download all trips' })
    .getByRole('button', { name: 'Download CSV' })
    .click();
  const lines = (await readFile(await (await csv).path(), 'utf8'))
    .trim()
    .split('\r\n');
  expect(lines).toHaveLength(1 + 29 * 2);
  expect(lines.join()).not.toContain('past-1,');
});

test('a damaged running trip blocks drops until it is set aside in Past trips, and its record still downloads unchanged after a reload', async ({
  page
}) => {
  const main = page.getByRole('main');
  const recovery = page.getByRole('region', { name: 'Unsaved drops' });
  const unreadable = main.getByRole('region', { name: '1 trip unreadable' });
  const confirm = page.getByRole('alertdialog', {
    name: 'Set damaged trip aside?'
  });
  await startWithLocation(page);
  await dropPot(page, 'Pot 1');
  const damaged = await page.evaluate(
    () =>
      new Promise<unknown>((done) => {
        const request = indexedDB.open('krab');
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('trips', 'readwrite');
          const store = tx.objectStore('trips');
          const rows = store.getAll();
          let row: unknown = null;
          rows.onsuccess = () => {
            for (const trip of rows.result as { endedAt: unknown }[]) {
              if (trip.endedAt === null) row = { ...trip, drops: 'not a list' };
            }
            store.put(row);
          };
          tx.oncomplete = () => {
            db.close();
            done(row);
          };
        };
      })
  );
  await page.reload();
  await expect(main).toContainText(TRIP_LOAD_FAILED);
  await expect(main).toContainText('Set aside in Past trips');
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(recovery).toContainText('1 unsaved');
  await expect(recovery.getByRole('button', { name: 'Retry' })).toBeVisible();

  const reload = main.getByRole('button', { name: 'Reload trip' });
  await expect(reload).toBeVisible();
  await tab(page, 'Gear').click();
  await expect(reload).toBeVisible();
  await tab(page, 'Past trips').click();
  await expect(reload).toBeVisible();
  await expect(unreadable).toContainText('Blocks new drops');
  const setAside = unreadable.getByRole('button', { name: 'Set aside' });
  await setAside.click();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(setAside).toBeFocused();
  await expect(unreadable).toContainText('Blocks new drops');
  await setAside.click();
  await expect(confirm).toContainText('Record stays on this phone');
  await expectAccessibleInBothThemes(page);
  await confirm.getByRole('button', { name: 'Set aside' }).click();
  await expect(confirm).toBeHidden();
  await expect(toastOf(page)).toContainText('Damaged trip set aside');
  await expect(unreadable).not.toContainText('Blocks new drops');
  await expect(main).not.toContainText("Couldn't load active trip");

  await recovery.getByRole('button', { name: 'Retry' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(recovery).toBeHidden();
  await page.reload();
  await tab(page, 'Gear').click();
  await expect(inWaterRow(page, 'Pot 1')).toBeVisible();
  await expect(main).not.toContainText(TRIP_LOAD_FAILED);
  await tab(page, 'Past trips').click();
  const raw = page.waitForEvent('download');
  await unreadable.getByRole('button', { name: 'Download record' }).click();
  const records: unknown = JSON.parse(
    await readFile(await (await raw).path(), 'utf8')
  );
  expect(records).toEqual([damaged]);
});

test('while an older Krab tab holds storage, each screen asks to close it, and the trip loads as soon as it closes', async ({
  page
}) => {
  const main = page.getByRole('main');
  const blocked = main
    .getByRole('alert')
    .filter({ hasText: 'Close other Krab tabs' });
  await page.addInitScript(() => {
    const older = indexedDB.open('krab', 1);
    older.onsuccess = () => {
      Object.assign(window, {
        closeOlderKrab: () => {
          older.result.close();
        }
      });
    };
  });
  await page.goto('/');
  await expect(blocked).toBeVisible();
  await tab(page, 'Gear').click();
  await expect(blocked).toBeVisible();
  await tab(page, 'Past trips').click();
  await expect(blocked).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { closeOlderKrab: () => void }).closeOlderKrab();
  });
  await expect(main).toContainText('No past trips');
  await expect(blocked).toHaveCount(0);
});

test('a drop whose write fails survives reloads with its tap time and fix until Retry saves it once or the user discards it', async ({
  page
}) => {
  const recovery = page.getByRole('region', { name: 'Unsaved drops' });
  const ask = page.getByRole('alertdialog', { name: 'Unsaved drop' });
  await holdFixes(page);
  await injectStorageFaults(page);
  await page.clock.install({ time: MORNING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, MADE_UP_SEA);
  await positionReady(page);

  await failStorage(page, 'writes');
  const tapAt = await page.evaluate(() => Date.now());
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(recovery).toContainText('1 unsaved');
  await failStorage(page, null);
  await page.reload();
  await expect(recovery).toContainText('1 unsaved');
  await expect(recovery).toContainText('Pot');
  await page.reload();
  await expect(recovery).toContainText('1 unsaved');
  await page.clock.fastForward(60_000);
  await recovery.getByRole('button', { name: 'Retry' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(recovery).toBeHidden();
  const [saved] = await storedPlacements(page);
  expect(saved).toMatchObject({ kind: 'pot', lat: MADE_UP_SEA.latitude });
  expect(saved.placedAt).toBeGreaterThanOrEqual(tapAt);
  expect(saved.placedAt).toBeLessThan(tapAt + 30_000);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await expect(recovery).toBeHidden();
  expect(await storedDrops(page)).toBe(1);

  await failStorage(page, 'writes');
  await deliverFix(page, MADE_UP_SEA);
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(recovery).toContainText('1 unsaved');
  await failStorage(page, null);
  await page.reload();
  await recovery.getByRole('button', { name: 'Review' }).click();
  await expect(ask).toContainText('47.12346° S, 128.65432° W');
  await ask.getByRole('button', { name: 'Discard drop' }).click();
  await expect(recovery).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await expect(recovery).toBeHidden();
  expect(await storedDrops(page)).toBe(1);
});

const refuseSettings = () => {
  Reflect.set(Storage.prototype, 'setItem', () => {
    AbortSignal.abort(
      new DOMException('Full', 'QuotaExceededError')
    ).throwIfAborted();
  });
};

test('a failed drop warns of reload loss when both storage writes fail', async ({
  page
}) => {
  const recovery = page.getByRole('region', { name: 'Unsaved drops' });
  await startWithLocation(page);
  await failStorage(page, 'writes');
  await page.evaluate(refuseSettings);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(recovery).toContainText('1 unsaved');
  await expect(recovery).toContainText('Lost on reload');
  await page.getByRole('radio', { name: 'Net' }).click();
  await page.getByRole('button', { name: 'Drop net' }).click();
  const status = recovery.getByRole('status');
  await expect(status).toContainText('2 unsaved');
  await expect(status).toContainText('Next: Pot');
  await expect(status).toContainText('7:30');
  await expect(recovery.getByText('2 lost on reload')).toBeInViewport();
  await recovery.getByRole('button', { name: 'Review' }).click();
  const list = page.getByRole('alertdialog', { name: 'Unsaved drops' });
  for (const kind of ['Pot', 'Net'])
    await expect(list.getByRole('group', { name: kind })).toContainText(
      'Lost on reload'
    );
});

test('independent failed drops in two tabs survive discard and retry in the other tab', async ({
  page,
  context
}) => {
  const recovery = (tab: Page) =>
    tab.getByRole('region', { name: 'Unsaved drops' });
  const failDrop = async (tab: Page, kind: string, count = 1) => {
    await failStorage(tab, 'writes');
    await tab.getByRole('button', { name: 'Drop ' + kind }).click();
    await expect(recovery(tab)).toContainText(String(count) + ' unsaved');
    await failStorage(tab, null);
  };
  await startWithLocation(page);
  const other = await context.newPage();
  await injectStorageFaults(other);
  await other.goto('/');
  await positionReady(other);
  await failDrop(page, 'pot');
  await other.getByRole('radio', { name: 'Net' }).click();
  await failDrop(other, 'net');
  await recovery(page).getByRole('button', { name: 'Review' }).click();
  await page.getByRole('button', { name: 'Discard drop' }).click();
  await expect(recovery(page)).toBeHidden();
  await page.reload();
  await expect(recovery(page)).toContainText('1 unsaved');
  await expect(recovery(page)).toContainText('Net');

  await positionReady(page);
  await page.getByRole('radio', { name: 'Pot' }).click();
  await failDrop(page, 'pot', 2);
  await expect(recovery(page).getByRole('status')).toContainText('Next: Net');
  await recovery(other).getByRole('button', { name: 'Retry' }).click();
  await expect(toastOf(other)).toContainText('Net 1 dropped');
  await other.close();
  await page.reload();
  await expect(recovery(page)).toContainText('1 unsaved');
  await expect(recovery(page)).toContainText('Pot');
  await recovery(page).getByRole('button', { name: 'Retry' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  expect((await storedPlacements(page)).map(({ kind }) => kind)).toEqual([
    'net',
    'pot'
  ]);
});

const keptUnsavedDrops = (page: Page) =>
  page.evaluate(
    () =>
      Object.keys(localStorage).filter(
        (key) =>
          key.startsWith('krab.unsaved-drop.') && localStorage.getItem(key)
      ).length
  );

test('a drop whose trip ended in another tab stays for review while Retry saves the later drop', async ({
  page,
  context
}) => {
  const recovery = page.getByRole('region', { name: 'Unsaved drops' });
  const retry = recovery.getByRole('button', { name: 'Retry' });
  await startWithLocation(page);
  await dropPot(page, 'Pot 1');
  const other = await context.newPage();
  await holdFixes(other);
  await injectStorageFaults(other);
  await other.goto('/');
  await expect(other.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await deliverFix(other, { ...MADE_UP_SEA, accuracy: 8 });
  await positionReady(other);

  await failStorage(page, 'writes');
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(recovery).toContainText('1 unsaved');
  await failStorage(page, null);

  await endTheTrip(other);
  await tab(other, 'Map').click();
  await positionReady(other);
  await page.clock.fastForward(60_000);
  await failStorage(other, 'writes');
  const laterTapAt = await other.evaluate(() => Date.now());
  await other.getByRole('button', { name: 'Drop pot' }).click();
  await expect(
    other.getByRole('region', { name: 'Unsaved drops' })
  ).toContainText('1 unsaved');
  await other.close();

  await page.reload();
  await expect(recovery).toContainText('2 unsaved');
  await retry.click();
  await expect(toastOf(page)).toContainText("Couldn't save, trip changed");
  await expect(recovery).toContainText('2 unsaved');
  await expect(recovery).toContainText("1 can't save");
  await page.clock.fastForward(60_000);
  await retry.click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(recovery).toContainText('1 unsaved');

  await page.reload();
  await expect(recovery).toContainText('1 unsaved');
  expect(await keptUnsavedDrops(page)).toBe(1);
  const placements = await storedPlacements(page);
  expect(placements).toHaveLength(2);
  const later = placements.find(({ placedAt }) => placedAt >= laterTapAt);
  expect(later).toMatchObject({ kind: 'pot', lat: MADE_UP_SEA.latitude });
  expect(later?.placedAt).toBeLessThan(laterTapAt + 30_000);
  await recovery.getByRole('button', { name: 'Review' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Unsaved drop' });
  await expect(ask).toContainText('47.12346° S, 128.65432° W');
  await page.keyboard.press('Escape');
  await retry.click();
  await expect(toastOf(page)).toContainText("Couldn't save, trip changed");
  await recovery.getByRole('button', { name: 'Review' }).click();
  await expect(ask).toContainText("Can't save, trip changed");
});

test('on a 320 px screen, Review shows each unsaved drop at its original position and discards or retries only the chosen drop', async ({
  page
}) => {
  const recovery = page.getByRole('region', { name: 'Unsaved drops' });
  const review = recovery.getByRole('button', { name: 'Review' });
  const list = page.getByRole('alertdialog', { name: 'Unsaved drops' });
  const ask = page.getByRole('alertdialog', {
    name: 'Unsaved drop',
    exact: true
  });
  const card = (kind: string) => list.getByRole('group', { name: kind });
  const discard = (kind: string) =>
    card(kind).getByRole('button', { name: 'Discard' });
  await page.setViewportSize({ width: 320, height: 568 });
  await holdFixes(page);
  await injectStorageFaults(page);
  await page.clock.install({ time: MORNING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, MADE_UP_SEA);
  await positionReady(page);

  await failStorage(page, 'writes');
  const potTapAt = await page.evaluate(() => Date.now());
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(recovery).toContainText('1 unsaved');
  await page.clock.fastForward(60_000);
  await deliverFix(page, { latitude: -47.2, longitude: -128.7 });
  await positionReady(page);
  await page.getByRole('radio', { name: 'Net' }).click();
  await page.getByRole('button', { name: 'Drop net' }).click();
  await expect(recovery).toContainText('2 unsaved');
  await failStorage(page, null);
  await page.reload();

  await review.click();
  await expect(card('Pot')).toContainText('47.12346° S, 128.65432° W ±16 ft');
  await expect(card('Net')).toContainText('47.20000° S, 128.70000° W');
  expect(
    await list.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)
  ).toBe(true);
  await discard('Net').click();
  await expect(
    ask.getByRole('button', { name: 'Keep for retry' })
  ).toBeFocused();
  await expect(ask).toContainText('47.20000° S, 128.70000° W');
  await page.keyboard.press('Escape');
  await expect(discard('Net')).toBeFocused();
  await discard('Net').click();
  await ask.getByRole('button', { name: 'Discard drop' }).click();
  await expect(card('Net')).toHaveCount(0);
  await expect(discard('Pot')).toBeFocused();
  await expect(recovery).toContainText('1 unsaved');

  await card('Pot').getByRole('button', { name: 'Retry' }).click();
  await expect(list).toBeHidden();
  await expect(recovery).toBeHidden();
  await expect(page.getByRole('button', { name: 'Drop net' })).toBeFocused();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');

  await page.reload();
  await expect(page.getByRole('button', { name: 'Drop net' })).toBeVisible();
  await expect(recovery).toBeHidden();
  expect(await keptUnsavedDrops(page)).toBe(0);
  const [saved, ...others] = await storedPlacements(page);
  expect(others).toEqual([]);
  expect(saved).toMatchObject({ kind: 'pot', lat: MADE_UP_SEA.latitude });
  expect(saved.placedAt).toBeGreaterThanOrEqual(potTapAt);
  expect(saved.placedAt).toBeLessThan(potTapAt + 30_000);
});

test('a stalled write asks the user to keep Krab open and finishes exactly once when storage resumes', async ({
  page
}) => {
  await startWithLocation(page);
  const drop = page.getByRole('button', { name: 'Drop pot' });
  await holdStorage(page);
  await drop.click();
  await page.clock.fastForward(1000);
  await expect(
    page.getByRole('heading', { name: 'Saving drop' })
  ).toBeVisible();
  await page.clock.fastForward(10_000);
  await expect(page.getByText(/keep Krab open/i)).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Cancel|Retry|Drop pot/ })
  ).toHaveCount(0);
  await expect(toastOf(page)).toBeHidden();
  await releaseStorage(page);
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(drop).toBeEnabled();
  expect(await storedDrops(page)).toBe(1);
});

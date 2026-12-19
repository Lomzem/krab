import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import {
  expect,
  holdStorage,
  positionReady,
  releaseStorage,
  seedTrips,
  test,
  toastOf
} from './fixtures';
import { MADE_UP_SEA } from '../playwright.config';
import { expectAccessibleInBothThemes } from './accessibility';
import { chooseDays } from './day-choices';
import { deliverFix, holdFixes, letFixAge } from './held-geolocation';
import { failStorage, injectStorageFaults } from './storage-faults';

const MORNING = new Date('2031-06-10T07:30:00-04:00');
const LATE_EVENING = new Date('2031-06-10T23:40:00-04:00');
const TRIP_DATE = 'Tuesday, June 10, 2031';
const TWO_DAYS = 'Tuesday, June 10 to Wednesday, June 11, 2031';

test.use({ timezoneId: 'America/New_York' });

const tab = (page: Page, name: string) =>
  page.getByRole('tab', { name, exact: true });

const dropOf = async (page: Page, kind: 'Pot' | 'Net', name: string) => {
  await page
    .getByRole('radiogroup', { name: 'Gear to drop' })
    .getByText(kind, { exact: true })
    .click();
  await page
    .getByRole('button', { name: `Drop ${kind.toLowerCase()}` })
    .click();
  await expect(toastOf(page)).toContainText(`${name} dropped`);
};

const dropPotAt = async (page: Page, north: number, name: string) => {
  await deliverFix(page, {
    latitude: MADE_UP_SEA.latitude + north,
    longitude: MADE_UP_SEA.longitude
  });
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText(`${name} dropped`);
};

const endTheTrip = async (page: Page, outcome: string) => {
  const ask = page.getByRole('alertdialog');
  await tab(page, 'Gear').click();
  await page.getByRole('button', { name: 'End trip' }).click();
  await expect(ask.getByRole('heading', { name: 'End trip?' })).toBeVisible();
  await expect(ask).toContainText(outcome);
  await ask.getByRole('button', { name: 'End trip' }).click();
  await expect(ask).toBeHidden();
  await expect(toastOf(page)).toContainText('Trip ended');
};

const startMixedTrip = async (page: Page, afterAllow?: () => Promise<void>) => {
  const sheet = page.getByRole('dialog');
  const main = page.getByRole('main');
  await page.clock.install({ time: MORNING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await afterAllow?.();
  await positionReady(page);
  await dropOf(page, 'Pot', 'Pot 1');
  await dropOf(page, 'Net', 'Net 1');

  await tab(page, 'Gear').click();
  await main.getByRole('button').filter({ hasText: 'Pot 1' }).click();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(sheet).toBeHidden();

  await tab(page, 'Map').click();
};

const hasSelectedRing = (pin: Locator) =>
  pin.evaluate((button) =>
    [...button.querySelectorAll('span')].some((element) =>
      getComputedStyle(element).boxShadow.includes(
        'rgb(163, 37, 111) 0px 0px 0px 5px'
      )
    )
  );

const leaveOutCoordinates = async (ask: Locator) => {
  const leaveOut = ask.getByRole('checkbox', {
    name: 'Leave out coordinates',
    exact: true
  });
  const controls = [
    leaveOut,
    ask.getByRole('button', { name: 'Cancel' }),
    ask.getByRole('button', { name: 'Download CSV', exact: true })
  ];
  const boxes = () =>
    Promise.all(controls.map((control) => control.boundingBox()));
  await expect(leaveOut).not.toBeChecked();
  const before = await boxes();
  await leaveOut.click();
  await expect(leaveOut).toBeChecked();
  expect(await boxes(), 'toggling coordinates moves no controls').toEqual(
    before
  );
  await expect(ask).toHaveAccessibleDescription(
    'GPS columns omitted Notes and other text remain Text can reveal locations Leave out coordinates'
  );
};

test('Export CSV downloads active and ended trips offline only after confirming the locations, and remembers leaving out coordinates', async ({
  page,
  context
}) => {
  const open = page.getByRole('button', { name: 'Export CSV' });
  const ask = page.getByRole('alertdialog', { name: 'Download all trips' });
  await page.setViewportSize({ width: 320, height: 640 });
  await holdFixes(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, { ...MADE_UP_SEA, accuracy: 8 });
  await positionReady(page);
  await dropOf(page, 'Pot', 'Pot 1');
  await tab(page, 'Past trips').click();
  await expect(open).toBeVisible();
  await endTheTrip(page, '1 uncollected');
  await tab(page, 'Map').click();
  await page.getByRole('button', { name: 'Next drop', exact: true }).click();
  const setup = page.getByRole('dialog');
  await setup.getByRole('button', { name: 'Add notes' }).click();
  await setup.getByLabel('Notes', { exact: true }).fill('Fictional Cove');
  await setup.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(setup).toBeHidden();
  await dropOf(page, 'Net', 'Net 1');
  await tab(page, 'Past trips').click();
  await context.setOffline(true);

  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith('http')) requests.push(request.url());
  });
  let downloads = 0;
  page.on('download', () => {
    downloads++;
  });
  await open.click();
  await expect(ask).toHaveAccessibleDescription(
    'GPS columns included Notes and other text remain Text can reveal locations Leave out coordinates'
  );
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(open).toBeFocused();
  await open.click();
  await expect(ask).toBeVisible();
  expect(downloads).toBe(0);

  const pending = page.waitForEvent('download');
  await ask.getByRole('button', { name: 'Download CSV' }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe('krab-trips.csv');
  const csv = await readFile(await file.path(), 'utf8');
  const lines = csv.trim().split('\r\n');
  expect(lines).toHaveLength(3);
  expect(lines[0]).toMatch(/^trip_id,/);
  expect(lines).toContainEqual(
    expect.stringMatching(/,pot,1,.*,uncollected,-47\.123456,-128\.654321,8,/)
  );
  expect(lines).toContainEqual(
    expect.stringMatching(/,net,1,.*,active,-47\.123456,-128\.654321,8,/)
  );
  await expect(open).toBeFocused();
  expect(downloads).toBe(1);

  await open.click();
  await leaveOutCoordinates(ask);
  const bare = page.waitForEvent('download');
  await ask.getByRole('button', { name: 'Download CSV' }).click();
  const bareFile = await bare;
  expect(bareFile.suggestedFilename()).toBe('krab-trips-no-coordinates.csv');
  const bareLines = (await readFile(await bareFile.path(), 'utf8'))
    .trim()
    .split('\r\n');
  expect(bareLines).toHaveLength(3);
  expect(bareLines[0]).toContain(',status,no_position,bait,');
  expect(bareLines.join()).toContain('Fictional Cove');
  expect(bareLines.join()).not.toMatch(/47\.12|128\.65|accuracy|latitude/);
  await open.click();
  await expect(ask.getByRole('checkbox')).toBeChecked();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  expect(requests).toEqual([]);

  await context.setOffline(false);
  await page.reload();
  await tab(page, 'Past trips').click();
  await open.click();
  await expect(ask.getByRole('checkbox')).toBeChecked();
});

test('a trip moved overnight keeps its first date, counts only recorded catches as recorded, and downloads alone from its page, with or without coordinates', async ({
  page,
  context
}) => {
  const sheet = page.getByRole('dialog');
  const main = page.getByRole('main');
  const ask = page.getByRole('alertdialog', { name: 'Download this trip' });
  const open = main.getByRole('button', { name: 'Export CSV' });
  const gear = (name: string) =>
    main.getByRole('button').filter({ hasText: name });
  const collect = async (name: string) => {
    await gear(name).click();
    await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
    await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeVisible();
  };
  const csvOf = async () => {
    const pending = page.waitForEvent('download');
    await ask.getByRole('button', { name: 'Download CSV' }).click();
    const file = await pending;
    const lines = (await readFile(await file.path(), 'utf8'))
      .trim()
      .split('\r\n');
    return { name: file.suggestedFilename(), lines };
  };

  await holdFixes(page);
  await page.clock.install({ time: LATE_EVENING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await dropPotAt(page, 0, 'Pot 1');
  await page.clock.fastForward('30:00');
  await dropPotAt(page, 0.001, 'Pot 2');
  await dropPotAt(page, 0.001, 'Pot 3');
  await tab(page, 'Gear').click();
  await gear('Pot 1').click();
  await sheet.getByRole('button', { name: 'Move here' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 moved');
  await collect('Pot 2');
  await sheet.getByRole('button', { name: 'Nothing caught' }).click();
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(sheet).toBeHidden();
  await collect('Pot 3');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await endTheTrip(page, '1 uncollected');
  await tab(page, 'Map').click();
  await dropOf(page, 'Net', 'Net 1');
  await context.setOffline(true);

  await tab(page, 'Past trips').click();
  await main
    .getByRole('button', {
      name: `${TWO_DAYS} 3 drops, 1 uncollected 1/2 recorded`,
      exact: true
    })
    .click();
  await expect(
    main.getByRole('radiogroup', { name: 'Days on this trip' })
  ).toHaveCount(0);
  await open.click();
  await expect(ask).toHaveAccessibleDescription(
    'GPS columns included Notes and other text remain Text can reveal locations Leave out coordinates'
  );
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(open).toBeFocused();

  await open.click();
  const full = await csvOf();
  expect(full.name).toBe('krab-trip-2031-06-10.csv');
  expect(full.lines).toHaveLength(5);
  expect(full.lines[0]).toContain(',latitude,longitude,accuracy_m,');
  expect(full.lines.join()).not.toContain(',net,');
  expect(full.lines.slice(1)).toEqual([
    expect.stringMatching(/,pot,2,.*,collected,-47\.1224.*,0,0,0,0,,$/),
    expect.stringMatching(/,pot,3,.*,collected,-47\.1224.*,,,,,,$/),
    expect.stringMatching(
      /,pot,1,.*,1,,2031-06-11T03:4.*,2031-06-11T04:1.*,relocated,-47\.123456,/
    ),
    expect.stringMatching(
      /,pot,1,.*,2,,2031-06-11T04:1.*,uncollected,-47\.1224/
    )
  ]);
  await expect(open).toBeFocused();

  await open.click();
  await leaveOutCoordinates(ask);
  await expectAccessibleInBothThemes(page);
  const bare = await csvOf();
  expect(bare.name).toBe('krab-trip-2031-06-10-no-coordinates.csv');
  expect(bare.lines).toHaveLength(5);
  expect(bare.lines.join()).not.toMatch(/47\.12|128\.65|latitude/);
});

test('a past trip lists its collected and uncollected gear, saves an edited catch, and identifies Show on map with restored focus', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const main = page.getByRole('main');
  await holdFixes(page);
  await startMixedTrip(page, () => deliverFix(page, MADE_UP_SEA));
  await letFixAge(page);
  await page.clock.fastForward('00:06');
  await page.getByRole('button', { name: 'Drop net' }).click();
  await page.clock.runFor(500);
  await page.getByRole('button', { name: 'Save without position' }).click();
  await expect(toastOf(page)).toContainText('Net 2 dropped');
  await endTheTrip(page, '2 uncollected');
  await tab(page, 'Past trips').click();
  const pastTrip = main.getByRole('button', { name: new RegExp(TRIP_DATE) });
  await expect(pastTrip).toHaveAccessibleName(
    `${TRIP_DATE} 3 drops, 2 uncollected 2 Dungeness kept`
  );
  const totals = main.getByRole('group', { name: 'Past trip totals' });
  await expect(totals).toHaveText('1 trip 3 drops 1 collected', {
    useInnerText: true
  });
  await expectAccessibleInBothThemes(page);
  await pastTrip.click();

  const detail = page.getByRole('region', { name: TRIP_DATE });
  await expect(
    detail.getByRole('heading', { level: 1, name: TRIP_DATE })
  ).toBeFocused();
  await expect(
    detail.getByRole('button', { name: 'Centre on my position' })
  ).toHaveCount(0);
  const pot1 = detail.getByRole('button', {
    name: 'Pot 1 2 Dungeness kept',
    exact: true
  });
  const net1 = detail.getByRole('button', {
    name: 'Net 1 Uncollected',
    exact: true
  });
  const net2 = detail.getByRole('button', {
    name: 'Net 2 Uncollected No position',
    exact: true
  });
  await expect(pot1).toBeVisible();
  await expect(net1).toBeVisible();
  await expect(net2).toBeVisible();
  const detailGroup = detail.getByRole('button', {
    name: 'Pot 1 +1 more here; 1 of 2 uncollected',
    exact: true
  });
  await expect(detailGroup).toBeVisible();
  await detailGroup.click();
  await expect(
    sheet.getByRole('button', {
      name: 'Pot 1, 2 Dungeness kept',
      exact: true
    })
  ).toBeVisible();
  await expect(
    sheet.getByRole('button', { name: 'Net 1, Uncollected', exact: true })
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detailGroup).toBeFocused();
  await expectAccessibleInBothThemes(page);

  await net1.click();
  await expect(sheet).toContainText('Uncollected');
  await expect(
    sheet.getByRole('button', { name: 'Collect', exact: true })
  ).toHaveCount(0);
  await expect(sheet.getByRole('heading', { name: 'Catch' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(net1).toBeFocused();

  await pot1.click();
  await expect(
    sheet.getByRole('group', { name: 'Dungeness kept' }).getByRole('status')
  ).toContainText('Dungeness kept: 2');
  await expect(sheet.getByRole('button', { name: /again here/ })).toHaveCount(
    0
  );
  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  const savedPot1 = detail.getByRole('button', {
    name: 'Pot 1 3 Dungeness kept',
    exact: true
  });
  await expect(savedPot1).toBeVisible();
  await expect(pot1).toHaveCount(0);

  await savedPot1.click();
  await sheet.getByRole('button', { name: 'Show on map' }).click();
  await expect(sheet).toBeHidden();
  await expect(detailGroup).toBeFocused();
  await detail.getByRole('button', { name: 'All past trips' }).focus();
  await expect(detailGroup).toHaveAttribute('aria-current', 'true');
  expect(await hasSelectedRing(detailGroup)).toBe(true);
  await detailGroup.click();
  await expect(
    sheet.getByRole('button', {
      name: 'Pot 1, 3 Dungeness kept',
      exact: true
    })
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detailGroup).toBeFocused();

  await detail.getByRole('button', { name: 'All past trips' }).click();
  await expect(pastTrip).toBeFocused();
});

test('a past trip over two days opens on All, and Last day and Earlier days narrow its rows and pins together, without shifting the day choices; deleting its only remaining drop removes the trip until Undo brings it back, and Delete trip asks first, stays open while removing, and then removes it for good', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const ask = page.getByRole('alertdialog');
  const main = page.getByRole('main');
  const listHeading = main.getByRole('heading', {
    level: 1,
    name: 'Past trips'
  });
  const detail = page.getByRole('region', { name: TWO_DAYS });
  const days = detail.getByRole('radiogroup', { name: 'Days on this trip' });
  const named = (name: string) =>
    detail.getByRole('button', { name, exact: true });
  const pot1 = [named('Pot 1 Uncollected'), named('Pot 1, Day 1, Uncollected')];
  const pot2 = [named('Pot 2 Uncollected'), named('Pot 2, Day 2, Uncollected')];
  const expectShown = async (shown: Locator[], hidden: Locator[]) => {
    for (const target of shown) await expect(target).toBeVisible();
    for (const target of hidden) await expect(target).toHaveCount(0);
  };

  await holdFixes(page);
  await page.clock.install({ time: LATE_EVENING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await dropPotAt(page, 0, 'Pot 1');
  await page.clock.fastForward('30:00');
  await dropPotAt(page, 0.0005, 'Pot 2');
  await endTheTrip(page, '2 uncollected');

  await tab(page, 'Past trips').click();
  await main
    .getByRole('button', {
      name: `${TWO_DAYS} 2 drops, 2 uncollected`,
      exact: true
    })
    .click();
  await expect(days.getByRole('radio', { name: 'All' })).toBeChecked();
  await expectShown([...pot1, ...pot2], []);
  await expect(pot1[1]).toHaveAttribute('aria-haspopup', 'dialog');
  await chooseDays(days, 'Last day');
  await expectShown(pot2, pot1);
  await chooseDays(days, 'Earlier days');
  await expectShown(pot1, pot2);
  await chooseDays(days, 'All');
  await expectShown([...pot1, ...pot2], []);

  await named('Pot 2 Uncollected').click();
  await sheet.getByRole('button', { name: 'Show on map' }).click();
  await expect(sheet).toBeHidden();
  await expect(pot2[1]).toBeFocused();
  await detail.getByRole('button', { name: 'All past trips' }).focus();
  await expect(pot2[1]).toHaveAttribute('aria-current', 'true');
  expect(await hasSelectedRing(pot2[1])).toBe(true);
  await pot2[1].click();
  await sheet.getByRole('button', { name: 'Delete drop' }).click();
  await expect(sheet).toBeHidden();
  await expect(toastOf(page)).toContainText('Pot 2 deleted');
  const pastTrip = main.getByRole('button', { name: new RegExp(TRIP_DATE) });
  await expect(
    main.getByRole('heading', { level: 1, name: TRIP_DATE })
  ).toBeVisible();
  await main
    .getByRole('button', { name: 'Pot 1 Uncollected', exact: true })
    .click();
  await sheet.getByRole('button', { name: 'Delete drop' }).click();
  await expect(sheet).toBeHidden();
  await expect(toastOf(page)).toContainText('Pot 1 deleted');
  await expect(main).toContainText('No past trips');
  await expect(listHeading).toBeFocused();

  await toastOf(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 restored');
  await expect(pastTrip).toHaveAccessibleName(
    `${TRIP_DATE} 1 drop, 1 uncollected`
  );
  await expect(listHeading).toBeFocused();

  await pastTrip.click();
  const deleteTrip = main.getByRole('button', { name: 'Delete trip' });
  await deleteTrip.click();
  await expect(
    ask.getByRole('heading', { name: 'Delete trip?' })
  ).toBeVisible();
  await expect(ask).toHaveAccessibleDescription(
    `${TRIP_DATE}, 1 drop Can't be undone`
  );
  await expect(ask.getByRole('button', { name: 'Keep trip' })).toBeFocused();
  await expect(
    ask.getByRole('button', { name: /^(Keep trip|Delete trip)$/ })
  ).toHaveText(['Keep trip', 'Delete trip']);
  await ask.getByRole('button', { name: 'Keep trip' }).click();
  await expect(ask).toBeHidden();
  await expect(deleteTrip).toBeFocused();

  await deleteTrip.click();
  await expect(ask).toBeVisible();
  await page.touchscreen.tap(160, 12);
  await expect(ask).toBeHidden();
  await expect(deleteTrip).toBeFocused();

  await deleteTrip.click();
  await holdStorage(page);
  await ask.getByRole('button', { name: 'Delete trip' }).click();
  for (const leave of [
    () => page.touchscreen.tap(160, 12),
    () => ask.getByRole('button', { name: 'Keep trip' }).click({ force: true }),
    () => page.keyboard.press('Escape')
  ]) {
    await leave();
    await expect(
      ask.getByRole('heading', { name: 'Delete trip?' })
    ).toBeVisible();
  }
  const deleted = page.getByText('Trip deleted', { exact: true });
  expect(await deleted.count()).toBe(0);

  await releaseStorage(page);
  await expect(ask).toBeHidden();
  await expect(toastOf(page)).toContainText('Trip deleted');
  await expect(main).toContainText('No past trips');
  await expect(listHeading).toBeFocused();

  await page.reload();
  await tab(page, 'Past trips').click();
  await expect(main).toContainText('No past trips');
});

test('past trips show what was just written even while storage reads fail, and history that fails to load offers Retry instead of reading as empty', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const main = page.getByRole('main');
  const pastTrip = main.getByRole('button', {
    name: `${TRIP_DATE} 1 drop, 1 uncollected`,
    exact: true
  });

  await injectStorageFaults(page);
  await page.clock.install({ time: MORNING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await dropOf(page, 'Pot', 'Pot 1');

  await failStorage(page, 'reads');
  await endTheTrip(page, '1 uncollected');
  await tab(page, 'Past trips').click();
  await expect(pastTrip).toBeVisible();
  await pastTrip.click();
  await main
    .getByRole('button', { name: 'Pot 1 Uncollected', exact: true })
    .click();
  await sheet.getByRole('button', { name: 'Delete drop' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 deleted');
  await expect(main).toContainText('No past trips');
  await toastOf(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 restored');
  await expect(pastTrip).toBeVisible();

  await page.reload();
  await tab(page, 'Past trips').click();
  await expect(main).toContainText("Couldn't load past trips");
  await expect(main).not.toContainText('No past trips');
  await expect(pastTrip).toHaveCount(0);

  await failStorage(page, null);
  await main.getByRole('button', { name: 'Retry' }).click();
  await expect(pastTrip).toBeVisible();
  await expect(main).not.toContainText("Couldn't load past trips");
});

test('ending a trip with gear in the water says it is kept in Past trips and View ended trip opens that trip', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const ask = page.getByRole('alertdialog');
  const main = page.getByRole('main');
  const viewEnded = main.getByRole('button', { name: 'View ended trip' });

  await startMixedTrip(page);
  await tab(page, 'Gear').click();
  await main.getByRole('button', { name: 'End trip' }).click();
  await expect(ask).toHaveAccessibleDescription(
    '1 uncollected Show names No collection in Past trips'
  );
  await expect(
    ask.getByRole('button', { name: 'Keep trip going' })
  ).toBeFocused();
  const names = ask.getByRole('button', { name: /1 uncollected/ });
  await expect(names).toHaveAttribute('aria-expanded', 'false');
  await expect(ask.getByRole('listitem')).toHaveCount(0);
  await names.click();
  await expect(names).toHaveAttribute('aria-expanded', 'true');
  await expect(ask.getByRole('listitem')).toHaveText(['Net 1']);
  await names.click();
  await expect(ask.getByRole('listitem')).toHaveCount(0);
  await ask.getByRole('button', { name: 'End trip' }).click();
  await expect(ask).toBeHidden();
  await expect(main).toContainText('1 uncollected');
  await expect(main).not.toContainText('Nothing in the water');
  await expect(viewEnded).toBeVisible();
  await expectAccessibleInBothThemes(page);

  await viewEnded.click();
  const detail = page.getByRole('region', { name: TRIP_DATE });
  await expect(
    detail.getByRole('heading', { level: 1, name: TRIP_DATE })
  ).toBeFocused();
  await expect(
    detail.getByRole('button', { name: 'Net 1 Uncollected', exact: true })
  ).toBeVisible();

  await detail.getByRole('button', { name: 'Delete trip' }).click();
  await ask.getByRole('button', { name: 'Delete trip' }).click();
  await expect(ask).toBeHidden();
  await tab(page, 'Gear').click();
  await expect(viewEnded).toHaveCount(0);

  await tab(page, 'Map').click();
  await dropOf(page, 'Pot', 'Pot 1');
  await tab(page, 'Gear').click();
  await main.getByRole('button').filter({ hasText: 'Pot 1' }).click();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await main.getByRole('button', { name: 'End trip' }).click();
  await expect(ask).toHaveAccessibleDescription('Kept in Past trips');
  await ask.getByRole('button', { name: 'End trip' }).click();
  await expect(ask).toBeHidden();
  await expect(viewEnded).toBeVisible();

  await tab(page, 'Map').click();
  await dropOf(page, 'Pot', 'Pot 1');
  await toastOf(page).getByRole('button', { name: 'Undo' }).click();
  await tab(page, 'Gear').click();
  await expect(viewEnded).toHaveCount(0);
});

test('Undo right after End trip resumes the trip with its gear still in the water, so that gear can be collected', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const main = page.getByRole('main');
  const viewEnded = main.getByRole('button', { name: 'View ended trip' });
  const net = main
    .getByRole('button')
    .filter({ hasText: 'Net 1' })
    .filter({ hasText: 'in the water' });

  await startMixedTrip(page);
  await endTheTrip(page, '1 uncollected');
  await expect(viewEnded).toBeVisible();
  await toastOf(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toastOf(page)).toContainText('Trip resumed');
  await expect(viewEnded).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'End trip' })).toBeVisible();

  await page.reload();
  await tab(page, 'Past trips').click();
  await expect(main).toContainText('No past trips');
  await tab(page, 'Gear').click();
  await net.click();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await expect(toastOf(page)).toContainText('Net 1 collected');
});

test('two past trips on the same day show their start times, and Delete trip names the trip it removes', async ({
  page
}) => {
  const ask = page.getByRole('alertdialog');
  const main = page.getByRole('main');
  await holdFixes(page);
  await page.clock.install({ time: MORNING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, { ...MADE_UP_SEA, accuracy: 8 });
  await positionReady(page);
  await dropOf(page, 'Pot', 'Pot 1');
  await dropOf(page, 'Net', 'Net 1');
  await endTheTrip(page, '2 uncollected');

  await page.clock.fastForward('05:45:00');
  await tab(page, 'Map').click();
  await dropOf(page, 'Pot', 'Pot 1');
  await endTheTrip(page, '1 uncollected');

  await tab(page, 'Past trips').click();
  const afternoon = main.getByRole('button', {
    name: `${TRIP_DATE}, 1:15 PM 1 drop, 1 uncollected`,
    exact: true
  });
  const morning = main.getByRole('button', {
    name: `${TRIP_DATE}, 7:30 AM 2 drops, 2 uncollected`,
    exact: true
  });
  await expect(afternoon).toBeVisible();
  await expect(afternoon).toContainText('Jun 10, 2031 · 1:15 PM');
  await expect(morning).toBeVisible();
  await expect(morning).toContainText('Jun 10, 2031 · 7:30 AM');
  const totals = main.getByRole('group', { name: 'Past trip totals' });
  await expect(totals).toHaveText('2 trips 3 drops 0 collected', {
    useInnerText: true
  });
  await expectAccessibleInBothThemes(page);

  await morning.click();
  const morningDetail = page.getByRole('region', {
    name: `${TRIP_DATE}, 7:30 AM`
  });
  await expect(
    morningDetail.getByRole('heading', {
      level: 1,
      name: `${TRIP_DATE}, 7:30 AM`
    })
  ).toContainText('Jun 10, 2031 · 7:30 AM');
  await morningDetail.getByRole('button', { name: 'Delete trip' }).click();
  await expect(
    ask.getByRole('heading', { name: 'Delete trip?' })
  ).toBeVisible();
  await expect(ask).toContainText('Jun 10, 2031 · 7:30 AM · 2 drops');
  await expect(ask).toContainText("Can't be undone");
  await expect(ask).toHaveAccessibleDescription(
    `${TRIP_DATE}, 7:30 AM, 2 drops Can't be undone`
  );
  await expect(ask.getByRole('button', { name: 'Keep trip' })).toBeFocused();
  await ask.getByRole('button', { name: 'Delete trip' }).click();
  await expect(ask).toBeHidden();
  await expect(toastOf(page)).toContainText('Trip deleted');

  const remaining = main.getByRole('button', {
    name: `${TRIP_DATE} 1 drop, 1 uncollected`,
    exact: true
  });
  await expect(remaining).toBeVisible();
  await expect(totals).toHaveText('1 trip 1 drop 0 collected', {
    useInnerText: true
  });
  await expect(remaining).not.toContainText('1:15 PM');
  await remaining.click();
  const remainingDetail = page.getByRole('region', { name: TRIP_DATE });
  await remainingDetail.getByRole('button', { name: 'Delete trip' }).click();
  await expect(ask).toContainText('Jun 10, 2031 · 1 drop');
  await expect(ask).not.toContainText('1:15 PM');
  await expect(ask).toHaveAccessibleDescription(
    `${TRIP_DATE}, 1 drop Can't be undone`
  );
  await ask.getByRole('button', { name: 'Keep trip' }).click();
  await expect(ask).toBeHidden();
});

test('on a 640 by 320 screen with doubled text, the End trip ask fits the screen and scrolls to its title and both actions', async ({
  page
}) => {
  const ask = page.getByRole('alertdialog');

  await page.setViewportSize({ width: 640, height: 320 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await dropOf(page, 'Pot', 'Pot 1');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await tab(page, 'Gear').click();
  await page.getByRole('button', { name: 'End trip' }).click();
  await expect(ask).toBeVisible();

  const box = await ask.boundingBox();
  expect(box && box.y >= 0 && box.y + box.height <= 320).toBe(true);
  for (const part of [
    ask.getByRole('heading', { name: 'End trip?' }),
    ask.getByRole('button', { name: 'Keep trip going' }),
    ask.getByRole('button', { name: 'End trip' })
  ]) {
    await part.scrollIntoViewIfNeeded();
    await expect(part).toBeInViewport({ ratio: 1 });
  }
  await ask.getByRole('button', { name: 'End trip' }).click();
  await expect(ask).toBeHidden();
  await expect(toastOf(page)).toContainText('Trip ended');
});

test('a long trip history lists 25 past trips first, and Show more lists the rest from the first new trip', async ({
  page
}) => {
  const day = 24 * 60 * 60 * 1000;
  const startedAt = Date.parse('2031-05-01T08:00:00-04:00');
  await page.goto('/');
  await seedTrips(
    page,
    Array.from({ length: 27 }, (_, index) => ({
      id: `past-${String(index + 1)}`,
      startedAt: startedAt + index * day,
      endedAt: startedAt + index * day + 4 * 60 * 60 * 1000,
      pots: 2,
      collected: 1
    }))
  );
  await tab(page, 'Past trips').click();
  const trips = page.getByRole('main').getByRole('listitem');
  await expect(trips).toHaveCount(25);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(trips).toHaveCount(27);
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await expect(trips.nth(25).getByRole('button')).toBeFocused();
});

test('a long trip history jumps to one month, so the oldest of 300 trips opens without Show more', async ({
  page
}) => {
  const day = 24 * 60 * 60 * 1000;
  const newest = Date.parse('2031-06-09T08:00:00-04:00');
  const main = page.getByRole('main');
  const month = main.getByRole('combobox', { name: 'Month' });
  const trips = main.getByRole('listitem');
  await page.goto('/');
  await seedTrips(
    page,
    Array.from({ length: 300 }, (_, index) => ({
      id: `past-${String(index + 1)}`,
      startedAt: newest - index * day,
      endedAt: newest - index * day + 4 * 60 * 60 * 1000,
      pots: 1,
      collected: 1
    }))
  );
  await tab(page, 'Past trips').click();
  await expect(trips).toHaveCount(25);
  await month.click();
  await expect(page.getByRole('option')).toHaveText([
    'All months',
    'June 2031',
    'May 2031',
    'April 2031',
    'March 2031',
    'February 2031',
    'January 2031',
    'December 2030',
    'November 2030',
    'October 2030',
    'September 2030',
    'August 2030'
  ]);
  await page.getByRole('option', { name: 'August 2030' }).click();
  await expect(trips).toHaveCount(18);
  await expect(main.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await trips.last().getByRole('button').click();
  await expect(
    main.getByRole('heading', {
      level: 1,
      name: /^Wednesday, August 14, 2030/
    })
  ).toBeFocused();

  await main.getByRole('button', { name: 'All past trips' }).click();
  await expect(month).toHaveText('August 2030');
  await month.click();
  await page.getByRole('option', { name: 'All months' }).click();
  await expect(trips).toHaveCount(25);
});

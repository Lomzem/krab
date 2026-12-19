#!/usr/bin/env bun
import type { Page } from '@playwright/test';
import { expect, test } from './recipe';
import { positionReady, toastOf } from '../../e2e/fixtures';
import { readTrips, recorder } from './evidence';
import { MADE_UP_SEA } from '../../playwright.config';

const MORNING = new Date('2031-06-10T07:30:00-04:00');
const TRIP_DATE = 'Tuesday, June 10, 2031';
const STILL_IN = '1 uncollected';

test.use({ timezoneId: 'America/New_York' });

const tab = (page: Page, name: string) =>
  page.getByRole('tab', { name, exact: true });

const fishOneMorning = async (page: Page) => {
  const sheet = page.getByRole('dialog');
  await page.clock.install({ time: MORNING });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot', exact: true }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page
    .getByRole('radiogroup', { name: 'Gear to drop' })
    .getByText('Net', { exact: true })
    .click();
  await page.getByRole('button', { name: 'Drop net', exact: true }).click();
  await expect(toastOf(page)).toContainText('Net 1 dropped');

  await tab(page, 'Gear').click();
  await page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' })
    .click();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await sheet.getByRole('button', { name: 'Save catch', exact: true }).click();
  await expect(sheet).toBeHidden();
};

const confirmEnd = async (page: Page) => {
  const ask = page.getByRole('alertdialog');
  await ask.getByRole('button', { name: 'End trip' }).click();
  await expect(ask).toBeHidden();
  await expect(toastOf(page)).toContainText('Trip ended');
};

test('ending a trip asks first, keeps Net 1 as uncollected, and leaves the trip on the map as a past layer', async ({
  page,
  context
}, info) => {
  const { log, capture, keep } = recorder(page, info, 'ending-trip', 'Gear');
  const sheet = page.getByRole('dialog');
  const mapArea = page.getByRole('region', { name: 'Map', exact: true });
  const endButton = page
    .getByRole('main')
    .getByRole('button', { name: 'End trip' });

  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ ...MADE_UP_SEA, accuracy: 8 });
  await fishOneMorning(page);
  log(
    'made-up mid-ocean fix at a fixed June morning; drop Pot 1 and Net 1; collect Pot 1 with 2 Dungeness kept and Save'
  );

  await tab(page, 'Map').click();
  await tab(page, 'Gear').click();
  await expect(page.getByRole('main')).toContainText('1 in the water');
  await endButton.scrollIntoViewIfNeeded();
  await expect(endButton).toBeInViewport();
  const running = await readTrips(page);
  keep('indexeddb-before.json', running);
  log('Gear ends with End trip under the running trip');
  await capture('01-trip-running');

  await endButton.click();
  const ask = page.getByRole('alertdialog');
  await expect(ask.getByRole('heading', { name: 'End trip?' })).toBeVisible();
  await expect(ask).toHaveAccessibleDescription(
    '1 uncollected Show names No collection in Past trips'
  );
  await expect(
    ask.getByRole('button', { name: 'Keep trip going' })
  ).toBeFocused();
  await expect(
    ask.getByRole('button', { name: /^(Keep trip going|End trip)$/ })
  ).toHaveText(['Keep trip going', 'End trip']);
  await ask.getByRole('button', { name: '1 uncollected Show names' }).click();
  await expect(ask.getByRole('listitem')).toHaveText(['Net 1']);
  await capture('02-confirm');
  await page.mouse.click(8, 8);
  await expect(ask).toBeHidden();
  await expect(endButton).toBeFocused();
  expect(await readTrips(page)).toStrictEqual(running);

  await endButton.click();
  await expect(ask).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask).toBeHidden();
  await expect(endButton).toBeFocused();
  expect(await readTrips(page)).toStrictEqual(running);
  log(
    'Keep trip going takes focus first. Both an outside click and Escape return focus to End trip and leave the stored trip unchanged.'
  );

  await endButton.click();
  await ask.getByRole('button', { name: 'Keep trip going' }).click();
  await expect(ask).toBeHidden();
  await expect(endButton).toBeFocused();
  expect(await readTrips(page)).toStrictEqual(running);
  log(
    'End trip opens End trip? naming the drop still in; Keep trip going closes it, refocuses End trip, and the stored trip equals indexeddb-before.json'
  );

  await endButton.click();
  await expect(ask).toContainText(STILL_IN);
  await confirmEnd(page);
  await expect(
    page.getByRole('heading', { name: 'Gear', level: 1 })
  ).toBeFocused();
  await expect(endButton).toHaveCount(0);
  await expect(page.getByRole('main')).toContainText('1 uncollected');
  await expect(page.getByRole('main')).not.toContainText(
    'Nothing in the water'
  );
  await expect(
    page.getByRole('main').getByRole('button', { name: 'View ended trip' })
  ).toBeVisible();
  const ended = await readTrips(page);
  expect(ended).toHaveLength(1);
  expect(ended[0]?.endedAt).toEqual(expect.any(Number));
  expect(ended[0]?.drops.map((drop) => drop.collectedAt === null)).toEqual([
    false,
    true
  ]);
  keep('indexeddb-ended.json', ended);
  log(
    'End trip in the confirmation; toast Trip ended; focus on the Gear heading; Gear shows 1 uncollected and offers View ended trip; stored endedAt set, Net 1 still uncollected'
  );
  await capture('03-ended');
  await tab(page, 'Map').click();

  const pastLayer = sheet
    .getByRole('group', { name: 'Also show' })
    .getByRole('checkbox', { name: 'Past trips' });
  const pastGroup = mapArea.getByRole('button', {
    name: 'Pot 1 +1 more here; 1 of 2 uncollected',
    exact: true
  });
  const showPastLayer = async (on: boolean) => {
    await mapArea.getByRole('button', { name: /^Filter/ }).click();
    await pastLayer.setChecked(on);
    await sheet.getByRole('button', { name: 'Done' }).click();
    await expect(sheet).toBeHidden();
    await expect(pastGroup).toHaveCount(on ? 1 : 0);
  };
  await expect(
    mapArea.getByRole('img', { name: /^Current position/ })
  ).toBeVisible();
  await expect(pastGroup).toHaveCount(0);
  await mapArea.getByRole('button', { name: /^Filter/ }).click();
  await expect(pastLayer).not.toBeChecked();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();
  await showPastLayer(true);
  await showPastLayer(false);
  await showPastLayer(true);
  await expect(pastGroup).toBeVisible();
  await expect(pastGroup.getByText('+1', { exact: true })).toHaveCSS(
    'border-top-style',
    'dotted'
  );
  await pastGroup.click();
  await expect(
    sheet.getByRole('heading', { name: '2 gear here' })
  ).toBeVisible();
  await expect(
    sheet.getByRole('button', { name: /^(Pot|Net) 1, / })
  ).toHaveText([/Net\s+1\s+past\s+trip\b/, /Pot\s+1\s+past\s+trip\b/], {
    useInnerText: true
  });
  for (const name of [
    `Net 1, past trip, ${TRIP_DATE}, Uncollected`,
    `Pot 1, past trip, ${TRIP_DATE}, 2 Dungeness kept`
  ]) {
    await expect(
      sheet.getByRole('button', { name, exact: true })
    ).toBeVisible();
  }
  await capture('04-past-group-list');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(pastGroup).toBeFocused();
  keep('indexeddb-after.json', await readTrips(page));
  log(
    'with no trip running and own position drawn, the past pins are absent and Past trips is unticked; ticking it shows one dotted group of 2 at their shared position, unticking hides it, ticking again shows it; its list names Net 1 and Pot 1 for the past trip and Escape returns focus to the group'
  );
  await capture('04-past-layer');
});

test('past trips list an ended trip, open its gear and map, survive reload, and delete it after asking', async ({
  page,
  context
}, info) => {
  const { log, capture, keep } = recorder(
    page,
    info,
    'past-trips',
    'Past trips'
  );
  const sheet = page.getByRole('dialog');
  const main = page.getByRole('main');
  const pastTrip = main.getByRole('button', { name: new RegExp(TRIP_DATE) });
  const detail = page.getByRole('region', { name: TRIP_DATE });
  const pot1 = detail.getByRole('button', {
    name: 'Pot 1 2 Dungeness kept',
    exact: true
  });
  const net1 = detail.getByRole('button', {
    name: 'Net 1 Uncollected',
    exact: true
  });

  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ ...MADE_UP_SEA, accuracy: 8 });
  await fishOneMorning(page);
  await tab(page, 'Gear').click();
  await page
    .getByRole('main')
    .getByRole('button', { name: 'End trip' })
    .click();
  await expect(page.getByRole('alertdialog')).toContainText(STILL_IN);
  await confirmEnd(page);
  log(
    'made-up fix; drop Pot 1 and Net 1, collect Pot 1 with 2 Dungeness kept, End trip from Gear and confirm'
  );

  await tab(page, 'Past trips').click();
  await expect(pastTrip).toHaveAccessibleName(
    `${TRIP_DATE} 2 drops, 1 uncollected 2 Dungeness kept`
  );
  keep('indexeddb-before.json', await readTrips(page));
  log(
    'Past trips lists the trip by date with 2 drops, 1 uncollected and its catch total 2 Dungeness kept'
  );
  await capture('01-list');

  await pastTrip.click();
  await expect(
    detail.getByRole('heading', { level: 1, name: TRIP_DATE })
  ).toBeFocused();
  await expect(pot1).toBeVisible();
  await expect(net1).toBeVisible();
  const detailGroup = detail.getByRole('button', {
    name: 'Pot 1 +1 more here; 1 of 2 uncollected',
    exact: true
  });
  await expect(detailGroup).toBeVisible();
  log(
    'open the trip; its date heading takes focus; rows Pot 1 2 Dungeness kept and Net 1 Uncollected; one group of 2 for Net 1 and Pot 1 on the trip map, since they share a position'
  );
  await capture('02-detail');

  await net1.click();
  await expect(sheet).toContainText('Uncollected');
  await expect(
    sheet.getByRole('button', { name: 'Collect', exact: true })
  ).toHaveCount(0);
  await capture('03-uncollected-sheet');
  await page.keyboard.press('Escape');
  await expect(net1).toBeFocused();
  await pot1.click();
  await expect(
    sheet.getByRole('group', { name: 'Dungeness kept' }).getByRole('status')
  ).toContainText('Dungeness kept: 2');
  await expect(sheet.getByRole('button', { name: /again here/ })).toHaveCount(
    0
  );
  await sheet.getByRole('button', { name: 'Show on map' }).click();
  await expect(sheet).toBeHidden();
  await expect(detailGroup).toBeFocused();
  log(
    'Net 1 sheet says Uncollected with no Collect; Escape refocuses its row; Pot 1 sheet shows Dungeness kept: 2 and no drop again; Show on map focuses the group holding it'
  );
  await capture('04-show-on-map');

  await pot1.click();
  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(
    detail.getByRole('button', {
      name: 'Pot 1 3 Dungeness kept',
      exact: true
    })
  ).toBeVisible();
  await expect(pot1).toHaveCount(0);
  const edited = await readTrips(page);
  expect(edited).toMatchObject([
    {
      drops: [
        {
          catch: {
            dungeness: { kept: 3, released: 0 },
            rock: { kept: 0, released: 0 }
          }
        },
        { catch: null }
      ]
    }
  ]);
  keep('indexeddb-catch-edited.json', edited);
  log(
    'edit the past Pot 1 catch to 3 Dungeness kept and Save; the trip list shows Pot 1 3 Dungeness kept once the sheet closes, and the store holds it'
  );
  await capture('05-catch-edited');

  const before = await readTrips(page);
  await page.reload();
  await tab(page, 'Past trips').click();
  await expect(pastTrip).toHaveAccessibleName(
    `${TRIP_DATE} 2 drops, 1 uncollected 3 Dungeness kept`
  );
  expect(await readTrips(page)).toEqual(before);
  log(
    'reload; the past trip, its catch total 3 Dungeness kept and read-only IndexedDB are unchanged'
  );

  await pastTrip.click();
  const deleteTrip = main.getByRole('button', { name: 'Delete trip' });
  await deleteTrip.click();
  const ask = page.getByRole('alertdialog');
  await expect(
    ask.getByRole('heading', { name: 'Delete trip?' })
  ).toBeVisible();
  await capture('06-delete-confirm');
  await ask.getByRole('button', { name: 'Keep trip' }).click();
  await expect(deleteTrip).toBeFocused();
  expect(await readTrips(page)).toStrictEqual(before);
  await deleteTrip.click();
  await ask.getByRole('button', { name: 'Delete trip' }).click();
  await expect(ask).toBeHidden();
  await expect(toastOf(page)).toContainText('Trip deleted');
  await expect(main).toContainText('No past trips');
  await expect(
    main.getByRole('heading', { level: 1, name: 'Past trips' })
  ).toBeFocused();
  const after = await readTrips(page);
  expect(after).toEqual([]);
  keep('indexeddb-after.json', after);
  log(
    'Delete trip asks first; Keep trip refocuses the button and leaves the stored trip equal to its pre-delete read; confirming deletes it, toast Trip deleted, empty list with its heading focused, store empty'
  );
  await capture('07-deleted');
});

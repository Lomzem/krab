import type { Locator, Page } from '@playwright/test';
import {
  expect,
  holdStorage,
  positionReady,
  releaseStorage,
  storedPlacements,
  test,
  toastOf
} from './fixtures';
import { expectAccessibleInBothThemes } from './accessibility';
import {
  deliverFix,
  denyLocation,
  holdFixes,
  letFixAge,
  loseSignal
} from './held-geolocation';

const MIN_TARGET_PX = 44;

const expectTouchTarget = async (target: Locator) => {
  const box = await target.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(MIN_TARGET_PX);
  expect(box?.height).toBeGreaterThanOrEqual(MIN_TARGET_PX);
};

type AskingWindow = { asks?: number };

function countAsks() {
  const asking = window as AskingWindow;
  asking.asks = 0;
  const geolocation = navigator.geolocation;
  const watch = geolocation.watchPosition.bind(geolocation);
  geolocation.watchPosition = (success, error, options) => {
    asking.asks = (asking.asks ?? 0) + 1;
    return watch(success, error, options);
  };
}

const asks = (page: Page) => page.evaluate(() => (window as AskingWindow).asks);

test.describe('with location denied', () => {
  test.use({ permissions: [] });

  test('Settings steps on Map and Gear return focus without asking again, and Drop saves without position', async ({
    page
  }) => {
    await page.addInitScript(countAsks);
    await page.goto('/');
    await page.getByRole('button', { name: 'Turn on location' }).click();

    const guidance = page.getByRole('region', { name: 'Location is off' });
    const show = guidance.getByRole('button', { name: 'Show steps' });
    const steps = page.getByRole('dialog', { name: 'Turn on location' });
    await expect(show).toBeVisible();
    const askedAtStart = await asks(page);

    await show.click();
    await expect(steps).toContainText(
      'Settings › Privacy & Security › Location Services'
    );
    await expectAccessibleInBothThemes(page);
    await steps.getByRole('button', { name: 'Close' }).click();
    await expect(steps).toBeHidden();
    await expect(show).toBeFocused();
    await expectAccessibleInBothThemes(page);

    for (const screen of ['Map', 'Gear', 'Map'] as const) {
      await page.getByRole('tab', { name: screen, exact: true }).click();
      await show.click();
      await expect(steps).toContainText('Safari Websites › While Using');
      await page.keyboard.press('Escape');
      await expect(steps, `steps closed on ${screen}`).toBeHidden();
      await expect(show).toBeFocused();
    }
    await page
      .getByRole('button', { name: 'Drop pot without position' })
      .click();
    await expect(toastOf(page)).toContainText('Pot 1 dropped, no position');
    expect(await asks(page), 'location asked for again').toBe(askedAtStart);
    await expectAccessibleInBothThemes(page);

    await page.getByRole('tab', { name: 'Gear', exact: true }).click();
    await expect(
      page.getByRole('main').getByRole('listitem').filter({ hasText: 'Pot 1' })
    ).toContainText('No position');
  });

  test('after location is allowed in Settings, Try again in the steps finds a position', async ({
    page,
    context
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Turn on location' }).click();
    const guidance = page.getByRole('region', { name: 'Location is off' });
    const steps = page.getByRole('dialog', { name: 'Turn on location' });
    await guidance.getByRole('button', { name: 'Show steps' }).click();
    await expect(steps).toContainText('Location Services on');

    await context.grantPermissions(['geolocation']);
    await steps.getByRole('button', { name: 'Try again' }).click();
    await expect(steps).toBeHidden();
    await expect(guidance).toBeHidden();
    await positionReady(page);
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText('Pot 1 dropped');
    await expect(toastOf(page)).not.toContainText('no position');
  });

  test('Drop again while location is off says it saves without position', async ({
    page
  }) => {
    const sheet = page.getByRole('dialog');

    await page.goto('/');
    await page.getByRole('button', { name: 'Turn on location' }).click();
    await page
      .getByRole('button', { name: 'Drop pot without position' })
      .click();
    await expect(toastOf(page)).toContainText('Pot 1 dropped, no position');

    await page.getByRole('tab', { name: 'Gear', exact: true }).click();
    await page
      .getByRole('main')
      .getByRole('button')
      .filter({ hasText: 'Pot 1' })
      .click();
    await sheet.getByRole('button', { name: 'Collect', exact: true }).click();

    const dropAgain = sheet.getByRole('button', {
      name: 'Drop pot again without position'
    });
    await expect(dropAgain).toBeVisible();
    await expect(
      sheet.getByRole('button', { name: 'Drop pot again here' })
    ).toHaveCount(0);
    await dropAgain.click();
    await expect(sheet).toBeHidden();
    await expect(toastOf(page)).toContainText('Pot 1 dropped, no position');
  });
});

test('while getting a position, Cancel and Save without position are reachable 44 px targets, no passive Finding position appears, and the map keeps its size', async ({
  page
}) => {
  await page.addInitScript(() => {
    navigator.geolocation.watchPosition = () => 1;
    navigator.geolocation.clearWatch = () => undefined;
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(
    page.getByRole('button', { name: 'Centre on my position' })
  ).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText('Finding position')).toHaveCount(0);
  const view = page.getByRole('region', { name: 'Map view' });
  const viewBox = await view.boundingBox();

  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(
    page.getByRole('heading', { name: 'Waiting for position' })
  ).toBeFocused();
  await expect(page.getByText('Finding position')).toHaveCount(0);
  expect(await view.boundingBox()).toEqual(viewBox);
  const cancel = page.getByRole('button', { name: 'Cancel' });
  const save = page.getByRole('button', { name: 'Save without position' });
  await expectTouchTarget(cancel);
  await expectTouchTarget(save);
  await expectAccessibleInBothThemes(page);

  await save.click();
  await expect(toastOf(page)).toContainText('dropped, no position');
  await expect(page.getByRole('button', { name: /^Drop / })).toBeFocused();
});

const START = new Date('2031-03-04T05:00:00Z');
const PAUSED = new Date('2031-03-04T06:00:00Z');
const MADE_UP_SEA = { latitude: -47.1, longitude: -128.6, accuracy: 5 };

test('a stationary boat keeps direction and saves the next drop at the tap after a silent watch', async ({
  page
}) => {
  await holdFixes(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);
  await deliverFix(page, MADE_UP_SEA);
  const drop = page.getByRole('button', { name: 'Drop pot' });
  await drop.click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  const away = { ...MADE_UP_SEA, latitude: -47.1009 };
  await page.clock.runFor(1000);
  await deliverFix(page, away);
  await page.clock.runFor(12000);
  await expect(
    page.getByRole('button', { name: /^Nearest gear: / })
  ).toBeVisible();
  await page.getByRole('button', { name: /^Nearest gear: / }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('330 ft');
  await page.keyboard.press('Escape');
  await drop.click();
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  expect(await storedPlacements(page)).toEqual([
    { kind: 'pot', placedAt: PAUSED.getTime(), lat: MADE_UP_SEA.latitude },
    { kind: 'pot', placedAt: PAUSED.getTime() + 13000, lat: away.latitude }
  ]);
});

const reportPrompt = (page: Page) =>
  page.addInitScript(() => {
    navigator.permissions.query = () =>
      Promise.resolve({ state: 'prompt' } as PermissionStatus);
  });

test('a prompt permission query lets the fix expire and the next watch reading place one waiting drop', async ({
  page
}) => {
  await holdFixes(page);
  await reportPrompt(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);
  await deliverFix(page, MADE_UP_SEA);
  await page.clock.runFor(5000);
  await positionReady(page);
  await page.clock.runFor(1);
  await expect(
    page.getByRole('button', { name: 'Centre on my position' })
  ).toHaveAttribute('aria-disabled', 'true');

  const drop = page.getByRole('button', { name: 'Drop pot', exact: true });
  await drop.click();
  await page.clock.runFor(500);
  await expect(
    page.getByRole('heading', { name: 'Waiting for position' })
  ).toBeFocused();
  await page.clock.runFor(4499);
  const away = { ...MADE_UP_SEA, latitude: -47.1009 };
  await deliverFix(page, away, new Date(PAUSED.getTime() + 12000));
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(drop).toBeFocused();
  await page.clock.runFor(1);
  expect(await storedPlacements(page)).toEqual([
    { kind: 'pot', placedAt: PAUSED.getTime() + 5001, lat: away.latitude }
  ]);
});

test('a brief wait for GPS keeps keyboard focus and stores one drop at the tap', async ({
  page
}) => {
  await holdFixes(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);
  const drop = page.getByRole('button', { name: 'Drop pot' });
  await drop.focus();
  await page.keyboard.press('Enter');
  await expect(drop).toBeFocused();
  await expect(drop).toHaveAttribute('aria-busy', 'true');
  await expect(drop.getByText('Getting position')).toBeVisible();
  await page.clock.runFor(499);
  await expect(
    page.getByRole('button', { name: 'Save without position' })
  ).toHaveCount(0);
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  await gear.focus();
  await deliverFix(page, MADE_UP_SEA);
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.clock.runFor(5000);
  await expect(gear).toBeFocused();
  expect(await storedPlacements(page)).toEqual([
    { kind: 'pot', placedAt: PAUSED.getTime(), lat: MADE_UP_SEA.latitude }
  ]);
});

const resume = () => {
  document.dispatchEvent(new Event('visibilitychange'));
};

type KeptWindow = { kept?: boolean };

const answerSettles = (page: Page) =>
  page.evaluate(async () => {
    await navigator.permissions.query({ name: 'geolocation' });
    await new Promise((settled) => {
      setTimeout(settled, 100);
    });
  });

test('when Settings already allow location, a denied Try again keeps the page while a gear edit is unsaved, and starts a fresh page once nothing is unsaved', async ({
  page
}) => {
  const sheet = page.getByRole('dialog', { name: 'Pot 1' });
  const steps = page.getByRole('dialog', { name: 'Turn on location' });
  const guidance = page.getByRole('region', { name: 'Location is off' });
  const label = sheet.getByLabel('Label');
  let loads = 0;
  await holdFixes(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, MADE_UP_SEA);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await denyLocation(page);
  await page.evaluate(() => {
    (window as KeptWindow).kept = true;
  });
  page.on('load', () => {
    loads += 1;
  });

  await guidance.getByRole('button', { name: 'Show steps' }).click();
  await steps.getByRole('button', { name: 'Try again' }).click();
  await expect(steps).toBeHidden();
  await page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' })
    .click();
  await label.fill('red float');
  await denyLocation(page);
  await answerSettles(page);

  await expect(label).toHaveValue('red float');
  expect(await page.evaluate(() => (window as KeptWindow).kept)).toBe(true);
  expect(loads).toBe(0);

  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog', { name: 'Unsaved changes' })
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
  await guidance.getByRole('button', { name: 'Show steps' }).click();
  const reloaded = page.waitForEvent('load');
  await steps.getByRole('button', { name: 'Try again' }).click();
  await denyLocation(page);
  await reloaded;
  expect(loads).toBe(1);
  expect(await page.evaluate(() => (window as KeptWindow).kept)).toBe(
    undefined
  );
});

const waitingForPositionShown = async (page: Page) => {
  await page.clock.runFor(0);
  return page.getByRole('heading', { name: 'Waiting for position' }).count();
};

test('a fix goes stale just after 5 seconds or on resume without passive Finding position, and a drop waits', async ({
  page
}) => {
  const centre = page.getByRole('button', { name: 'Centre on my position' });
  await holdFixes(page);
  await letFixAge(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(centre).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText('Finding position')).toHaveCount(0);
  await page.clock.pauseAt(PAUSED);

  await deliverFix(page, MADE_UP_SEA, PAUSED);
  await expect(centre).not.toHaveAttribute('aria-disabled', 'true');

  await page.clock.runFor(5000);
  await page.evaluate(resume);
  await expect(centre).not.toHaveAttribute('aria-disabled', 'true');

  await page.clock.runFor(1);
  await expect(centre).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText('Finding position')).toHaveCount(0);

  await deliverFix(page, MADE_UP_SEA, new Date('2031-03-04T06:00:05.001Z'));
  await expect(centre).not.toHaveAttribute('aria-disabled', 'true');

  await page.clock.setSystemTime(new Date('2031-03-04T06:01:00Z'));
  await page.evaluate(resume);
  await expect(centre).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText('Finding position')).toHaveCount(0);

  await page.getByRole('button', { name: 'Drop pot' }).click();
  await page.clock.runFor(500);
  await expect.poll(() => waitingForPositionShown(page)).toBe(1);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeFocused();
  await deliverFix(page, MADE_UP_SEA);
  await page.clock.runFor(5000);
  expect(await storedPlacements(page)).toEqual([]);
});

test('a stale fix shows as Last position with no distances, and Centre on my position waits for a fresh fix', async ({
  page
}) => {
  const map = page.getByRole('region', { name: 'Map' });
  const current = map.getByRole('img', { name: /^Current position/ });
  const last = map.getByRole('img', { name: 'Last position' });
  const nearest = page.getByRole('button', { name: /^Nearest gear: / });
  const centre = map.getByRole('button', { name: 'Centre on my position' });
  const away = { ...MADE_UP_SEA, latitude: MADE_UP_SEA.latitude + 0.001 };
  await holdFixes(page);
  await letFixAge(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);
  await expect(centre).toHaveAttribute('aria-disabled', 'true');

  await deliverFix(page, MADE_UP_SEA, new Date(PAUSED.getTime() - 5001));
  await expect(last).toBeVisible();
  await expect(page.getByText('Finding position')).toHaveCount(0);
  await expect(centre).toHaveAttribute('aria-disabled', 'true');

  await deliverFix(page, MADE_UP_SEA, PAUSED);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.clock.runFor(8001);
  await expect(toastOf(page)).toBeHidden();
  const later = new Date(PAUSED.getTime() + 8001);
  await deliverFix(page, away, later);
  await expect(current).toBeVisible();
  await expect(nearest).toBeVisible();
  await expect(centre).not.toHaveAttribute('aria-disabled');
  const view = map.getByRole('region', { name: 'Map view' });
  const viewBox = await view.boundingBox();

  await page.clock.runFor(5001);
  await expect(last).toBeVisible();
  expect(await view.boundingBox()).toEqual(viewBox);
  await expect(current).toHaveCount(0);
  await expect(nearest).toHaveCount(0);
  await expect(centre).toHaveAttribute('aria-disabled', 'true');
  await expect(centre).toBeVisible();

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const row = page
    .getByRole('main')
    .getByRole('listitem')
    .filter({ hasText: 'Pot 1' });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('ft');
  await expect(row).not.toContainText('Waiting for location');

  await deliverFix(page, away, new Date(later.getTime() + 5001));
  await expect(row).toContainText('ft');
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await expect(current).toBeVisible();
  await expect(last).toHaveCount(0);
  await expect(centre).not.toHaveAttribute('aria-disabled');
});

test('Drop again from a sheet on Gear shows Waiting for position with Cancel and Save without position on Gear', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const gearTab = page.getByRole('tab', { name: 'Gear', exact: true });

  await holdFixes(page);
  await letFixAge(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);
  await deliverFix(page, MADE_UP_SEA, PAUSED);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');

  await gearTab.click();
  await page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' })
    .click();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await page.clock.runFor(5001);
  await sheet.getByRole('button', { name: 'Drop pot again here' }).click();

  await expect(sheet).toBeHidden();
  await expect(gearTab).toHaveAttribute('aria-selected', 'true');
  await page.clock.runFor(500);
  await expect(
    page.getByRole('heading', { name: 'Waiting for position' })
  ).toBeFocused();
  const cancel = page.getByRole('button', { name: 'Cancel' });
  const save = page.getByRole('button', { name: 'Save without position' });
  await expectTouchTarget(cancel);
  await expectTouchTarget(save);

  await save.click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped, no position');
  await expect(
    page.getByRole('heading', { name: 'Gear', level: 1 })
  ).toBeFocused();
  await expect(
    page
      .getByRole('main')
      .getByRole('button')
      .filter({ hasText: 'Pot 1' })
      .filter({ hasText: 'in the water' })
  ).toContainText('No position');
});

test('a stale fix stays quiet on Gear, says Direction unavailable in an open sheet, and restores distances with a fresh fix', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const away = { ...MADE_UP_SEA, latitude: MADE_UP_SEA.latitude + 0.001 };

  await holdFixes(page);
  await letFixAge(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);
  await deliverFix(page, MADE_UP_SEA, PAUSED);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.clock.runFor(8001);
  await expect(toastOf(page)).toBeHidden();

  const later = new Date(PAUSED.getTime() + 8001);
  await deliverFix(page, away, later);
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const row = page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' });
  await expect(page.getByText('Finding position')).toHaveCount(0);
  await expect(row).toContainText('ft');

  await row.click();
  const statusRow = sheet
    .locator('form > div > div')
    .filter({ hasText: 'in the water' });
  await expect(statusRow).toContainText('ft');
  const readyHeight = (await statusRow.boundingBox())?.height;

  await page.clock.runFor(5001);
  await expect(statusRow.getByText('Direction unavailable')).toBeVisible();
  await expect(statusRow).not.toContainText('ft');
  expect((await statusRow.boundingBox())?.height).toBe(readyHeight);

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page.getByText('Finding position')).toHaveCount(0);
  await expect(row).not.toContainText('ft');
  await expect(
    page.getByRole('button', { name: /^Nearest gear: / })
  ).toHaveCount(0);

  await deliverFix(page, away, new Date(later.getTime() + 5001));
  await expect(row).toContainText('ft');

  await row.click();
  await expect(sheet).toContainText('ft');
  await expect(sheet.getByText('Direction unavailable')).toHaveCount(0);

  await denyLocation(page);
  await expect(sheet.getByText('Location is off')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await page.getByRole('button', { name: 'Drop pot without position' }).click();
  await expect(toastOf(page)).toContainText('Pot 2 dropped, no position');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 2' })
    .click();
  await expect(sheet.getByText('No position')).toBeVisible();
});

for (const width of [320, 393]) {
  test(`at ${String(width)} px wide, location turned off after a fix hides my position, and Drop says it saves without one in the same 64 px box`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await holdFixes(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Turn on location' }).click();
    await deliverFix(page, MADE_UP_SEA);
    const map = page.getByRole('region', { name: 'Map' });
    await expect(
      map.getByRole('img', { name: /^Current position/ })
    ).toBeVisible();
    const ready = page.getByRole('button', { name: 'Drop pot', exact: true });
    const readyBox = await ready.boundingBox();
    expect(readyBox?.height).toBe(64);

    await denyLocation(page);
    const denied = page.getByRole('button', {
      name: 'Drop pot without position'
    });
    await expect(denied).toBeVisible();
    await expect(ready).toHaveCount(0);
    expect(await denied.boundingBox()).toEqual(readyBox);
    await expect(map.getByRole('img', { name: /position/ })).toHaveCount(0);
    await expect(
      map.getByRole('button', { name: 'Centre on my position' })
    ).toHaveAttribute('aria-disabled', 'true');

    await denied.click();
    await expect(toastOf(page)).toContainText('Pot 1 dropped, no position');
  });
}

test("a fix that goes stale under a drop's Undo toast keeps Drop pot steady in the same 64 px box without passive Finding position", async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await holdFixes(page);
  await letFixAge(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);
  await deliverFix(page, MADE_UP_SEA, PAUSED);

  const ready = page.getByRole('button', { name: 'Drop pot', exact: true });
  const centre = page.getByRole('button', { name: 'Centre on my position' });
  const readyBox = await ready.boundingBox();
  expect(readyBox?.height).toBe(64);

  await ready.click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.mouse.move(0, 0);

  await page.clock.runFor(4999);
  await expect(ready).toBeVisible();
  await expect(centre).not.toHaveAttribute('aria-disabled', 'true');

  await page.clock.runFor(2);
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(ready).toBeVisible();
  expect(await ready.boundingBox()).toEqual(readyBox);
  await expect(centre).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText('Finding position')).toHaveCount(0);

  await page.clock.runFor(3000);
  await expect(toastOf(page)).toBeHidden();
  await expect(ready).toBeVisible();
  await expect(page.getByText('Finding position')).toHaveCount(0);
});

test('a touch on the nearest gear opens that gear even when a new fix makes other gear nearest before release', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const sheet = page.getByRole('dialog');
  const nearest = page.getByRole('button', { name: /^Nearest gear: / });
  const pot2Pos = { ...MADE_UP_SEA, latitude: MADE_UP_SEA.latitude + 0.002 };
  const nearPot1 = { ...MADE_UP_SEA, latitude: MADE_UP_SEA.latitude + 0.0002 };
  const nearPot2 = { ...MADE_UP_SEA, latitude: MADE_UP_SEA.latitude + 0.0019 };

  await holdFixes(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);

  await deliverFix(page, MADE_UP_SEA, PAUSED);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');

  await page.clock.runFor(1);
  await deliverFix(page, pot2Pos);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  await page.mouse.move(0, 0);
  await page.clock.runFor(8001);
  await expect(toastOf(page)).toBeHidden();

  await deliverFix(page, nearPot1);
  await expect(nearest).toContainText('Pot 1');
  await expect(nearest.getByText(/^Nearest(?: ·)?$/)).toBeInViewport({
    ratio: 1
  });

  const box = await nearest.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(
    (box?.x ?? 0) + (box?.width ?? 0) / 2,
    (box?.y ?? 0) + (box?.height ?? 0) / 2
  );
  await page.mouse.down();
  await page.clock.runFor(500);
  await deliverFix(page, nearPot2);
  await expect(nearest).toContainText('Pot 2');
  await page.mouse.up();

  await expect(sheet.getByRole('heading', { name: 'Pot 1' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await nearest.focus();
  await page.keyboard.press('Enter');
  await expect(sheet.getByRole('heading', { name: 'Pot 2' })).toBeVisible();
});

test('a drop with no fix within 5 seconds saves without a position by itself, a later fix never moves it, and a fix just inside 5 seconds after the tap places the drop', async ({
  page
}) => {
  await holdFixes(page);
  await letFixAge(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(
    page.getByRole('button', { name: 'Centre on my position' })
  ).toHaveAttribute('aria-disabled', 'true');
  await page.clock.pauseAt(PAUSED);
  const dropPot = page.getByRole('button', { name: 'Drop pot' });
  const waiting = page.getByRole('heading', { name: 'Waiting for position' });

  await dropPot.click();
  await page.clock.runFor(500);
  await expect(waiting).toBeFocused();
  await expect(waiting).toHaveAccessibleDescription(
    'Saves without position soon'
  );
  await expect(page.getByText('Saves without position in 5s')).toBeVisible();
  await page.clock.runFor(1500);
  await expect(page.getByText('Saves without position in 3s')).toBeVisible();
  await page.clock.runFor(2999);
  await expect(page.getByText('Saves without position in 1s')).toBeVisible();
  await expect(waiting).toBeVisible();
  await expect(toastOf(page)).toBeHidden();

  await page.clock.runFor(1);
  await expect(toastOf(page)).toContainText('Pot 1 dropped, no position');
  await expect(waiting).toHaveCount(0);
  await expect(dropPot).toBeFocused();

  await page.clock.runFor(500);
  await deliverFix(page, MADE_UP_SEA);
  await positionReady(page);
  await dropPot.click();
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  await expect(toastOf(page)).not.toContainText('no position');

  await page.clock.runFor(5501);
  await dropPot.click();
  await page.clock.runFor(500);
  await expect(waiting).toBeFocused();
  await page.clock.runFor(4499);
  await deliverFix(page, MADE_UP_SEA);
  await expect(toastOf(page)).toContainText('Pot 3 dropped');
  await expect(toastOf(page)).not.toContainText('no position');

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const row = (name: string) =>
    page.getByRole('main').getByRole('listitem').filter({ hasText: name });
  await expect(row('Pot 1')).toContainText('No position');
  await expect(row('Pot 2')).not.toContainText('No position');
  await expect(row('Pot 3')).not.toContainText('No position');
});

test('once a fix arrives, Cancel and Save without position give way to saving feedback at once, until the drop is saved', async ({
  page
}) => {
  await holdFixes(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(
    page.getByRole('button', { name: 'Centre on my position' })
  ).toHaveAttribute('aria-disabled', 'true');
  await page.clock.pauseAt(PAUSED);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await page.clock.runFor(500);
  await expect(
    page.getByRole('heading', { name: 'Waiting for position' })
  ).toBeFocused();

  await holdStorage(page);
  await deliverFix(page, MADE_UP_SEA);

  await expect(
    page.getByRole('heading', { name: 'Saving drop' })
  ).toBeFocused();
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Save without position' })
  ).toHaveCount(0);
  await expect(toastOf(page)).toBeHidden();

  await releaseStorage(page);
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeFocused();
});

test('a drop with a fresh fix shows saving feedback immediately and moves focus after half a second, a quick save leaves focus where it is, the map stays in place, and End trip on Gear waits while it saves', async ({
  page
}) => {
  await holdFixes(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(
    page.getByRole('button', { name: 'Centre on my position' })
  ).toHaveAttribute('aria-disabled', 'true');
  await page.clock.pauseAt(PAUSED);
  await deliverFix(page, MADE_UP_SEA, PAUSED);
  await positionReady(page);
  const dropPot = page.getByRole('button', { name: 'Drop pot' });
  const saving = page.getByRole('heading', { name: 'Saving drop' });

  await holdStorage(page);
  await dropPot.focus();
  await page.keyboard.press('Enter');
  await expect(dropPot).toHaveAttribute('aria-disabled', 'true');
  await expect(dropPot).toHaveAttribute('aria-busy', 'true');
  await expect(dropPot.getByText('Saving drop')).toBeVisible();
  await expect(toastOf(page)).toBeHidden();
  await page.clock.runFor(499);
  await expect(saving).toHaveCount(0);
  await expect(dropPot).toHaveAttribute('aria-disabled', 'true');
  await releaseStorage(page);
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(dropPot).not.toHaveAttribute('aria-disabled', 'true');
  await expect(dropPot).not.toHaveAttribute('aria-busy');
  await page.clock.runFor(1000);
  await expect(saving).toHaveCount(0);
  await expect(dropPot).toBeFocused();

  const gearTab = page.getByRole('tab', { name: 'Gear', exact: true });
  await holdStorage(page);
  await page.keyboard.press('Enter');
  await gearTab.focus();
  await releaseStorage(page);
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  await page.clock.runFor(1000);
  await expect(gearTab).toBeFocused();

  const endTrip = page.getByRole('button', { name: 'End trip' });
  const mapView = page.getByRole('region', { name: 'Map view' });
  const placed = () => mapView.boundingBox();
  const before = await placed();
  expect(before).not.toBeNull();
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await dropPot.focus();
  await holdStorage(page);
  await page.keyboard.press('Enter');
  await page.clock.runFor(499);
  await expect(saving).toHaveCount(0);
  await expect(dropPot).toBeFocused();
  expect(await placed()).toEqual(before);
  await page.clock.runFor(1);
  await expect(saving).toBeFocused();
  await expect(dropPot).toHaveCount(0);
  await expect(toastOf(page)).not.toContainText('Pot 3');
  expect(await placed()).toEqual(before);
  await releaseStorage(page);
  await expect(toastOf(page)).toContainText('Pot 3 dropped');
  await expect(dropPot).toBeFocused();
  expect(await placed()).toEqual(before);

  await holdStorage(page);
  await dropPot.click();
  await gearTab.click();
  await expect(endTrip).toHaveAttribute('aria-disabled', 'true');
  await endTrip.click({ force: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await releaseStorage(page);
  await expect(toastOf(page)).toContainText('Pot 4 dropped');
  await expect(endTrip).not.toHaveAttribute('aria-disabled', 'true');
  await expect(
    page.getByRole('main').getByRole('listitem').filter({ hasText: 'Pot' })
  ).toHaveCount(4);
});

type Watching = { hidden: boolean; active: number[]; most: number };
type WatchingWindow = { watching?: Watching };

const countWatches = () => {
  const watching: Watching = { hidden: false, active: [], most: 0 };
  (window as WatchingWindow).watching = watching;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (watching.hidden ? 'hidden' : 'visible')
  });
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => watching.hidden
  });
  const geolocation = navigator.geolocation;
  const watch = geolocation.watchPosition.bind(geolocation);
  const clear = geolocation.clearWatch.bind(geolocation);
  geolocation.watchPosition = (success, error, options) => {
    const id = watch(success, error, options);
    watching.active = [...watching.active, id];
    watching.most = Math.max(watching.most, watching.active.length);
    return id;
  };
  geolocation.clearWatch = (id) => {
    watching.active = watching.active.filter((other) => other !== id);
    clear(id);
  };
};

const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((next) => {
    const { watching } = window as WatchingWindow;
    if (watching) watching.hidden = next;
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

const watches = (page: Page) =>
  page.evaluate(() => {
    const { watching } = window as WatchingWindow;
    return { active: watching?.active.length, most: watching?.most };
  });

test('the position watch stops while Krab is hidden and resumes as one watch when it is shown again', async ({
  page
}) => {
  await page.addInitScript(countWatches);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  expect(await watches(page)).toEqual({ active: 1, most: 1 });

  await setHidden(page, true);
  expect(await watches(page)).toEqual({ active: 0, most: 1 });
  await setHidden(page, true);
  expect(await watches(page)).toEqual({ active: 0, most: 1 });

  await setHidden(page, false);
  expect(await watches(page)).toEqual({ active: 1, most: 1 });
  await setHidden(page, false);
  expect(await watches(page)).toEqual({ active: 1, most: 1 });
  await positionReady(page);
});

test.describe('with location denied on Android', () => {
  test.use({
    permissions: [],
    userAgent:
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
  });

  test('the steps name the Android and Chrome settings', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Turn on location' }).click();
    await page
      .getByRole('region', { name: 'Location is off' })
      .getByRole('button', { name: 'Show steps' })
      .click();
    const steps = page.getByRole('dialog', { name: 'Turn on location' });
    await expect(steps).toContainText('Chrome › Site settings › Location');
    await expect(steps).not.toContainText('Safari');
  });
});

test('the first page shows Loading until the app starts', async ({ page }) => {
  const { promise: held, resolve: release } = Promise.withResolvers<null>();
  await page.route('**/_app/immutable/entry/start.*.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  const loading = page.getByRole('status').filter({ hasText: 'Loading' });

  await expect(loading)
    .toBeVisible()
    .finally(() => {
      release(null);
    });
  await expect(
    page.getByRole('button', { name: 'Turn on location' })
  ).toBeVisible();
  await expect(loading).toHaveCount(0);
});

test('Enter on Turn on location moves focus to Drop', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).focus();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeFocused();
});

for (const code of [2, 3] as const) {
  test(`with no GPS signal (error ${String(code)}), Retry asks again and Drop saves without position at once until a fix arrives`, async ({
    page
  }) => {
    await holdFixes(page);
    await page.addInitScript(countAsks);
    await page.clock.install({ time: START });
    await page.goto('/');
    await page.getByRole('button', { name: 'Turn on location' }).click();
    await page.clock.pauseAt(PAUSED);
    await loseSignal(page, code);

    const signal = page.getByRole('region', {
      name: code === 2 ? 'Position unavailable' : 'Location timed out'
    });
    await expect(signal).toBeVisible();
    const asked = await asks(page);
    await signal.getByRole('button', { name: 'Retry' }).click();
    expect(await asks(page)).toBe((asked ?? 0) + 1);
    await expect(signal).toBeHidden();
    await expect(page.getByRole('button', { name: 'Drop pot' })).toBeFocused();

    await loseSignal(page, code);
    await page
      .getByRole('button', { name: 'Drop pot without position' })
      .click();
    await expect(toastOf(page)).toContainText('Pot 1 dropped, no position');
    await expect(
      page.getByRole('heading', { name: 'Waiting for position' })
    ).toHaveCount(0);

    await deliverFix(page, MADE_UP_SEA, PAUSED);
    await positionReady(page);
  });
}

test('a GPS error while the fix is fresh keeps Drop positioned until the fix goes stale', async ({
  page
}) => {
  await holdFixes(page);
  await letFixAge(page);
  await page.clock.install({ time: START });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await page.clock.pauseAt(PAUSED);
  await deliverFix(page, MADE_UP_SEA, PAUSED);
  await positionReady(page);

  await loseSignal(page, 2);
  const signal = page.getByRole('region', { name: 'Position unavailable' });
  await expect(
    page.getByRole('button', { name: 'Drop pot', exact: true })
  ).toBeVisible();
  await expect(signal).toHaveCount(0);

  await page.clock.runFor(6000);
  await expect(signal).toBeVisible();
});

test('a dismissed location prompt offers Turn on, which asks again in one tap', async ({
  page
}) => {
  await holdFixes(page);
  await page.addInitScript(countAsks);
  await reportPrompt(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await denyLocation(page);

  const off = page.getByRole('region', { name: 'Location is off' });
  await expect(off.getByRole('button', { name: 'Turn on' })).toBeVisible();
  await expect(off.getByRole('button', { name: 'Show steps' })).toHaveCount(0);
  const asked = await asks(page);

  await off.getByRole('button', { name: 'Turn on' }).click();
  expect(await asks(page)).toBe((asked ?? 0) + 1);
  await deliverFix(page, MADE_UP_SEA);
  await expect(off).toBeHidden();
  await positionReady(page);
});

test('without a Geolocation API, Krab skips Turn on location and Drop saves without position', async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      value: undefined,
      configurable: true
    });
  });
  await page.goto('/');

  await expect(
    page.getByRole('region', { name: 'Location unavailable' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Turn on location' })
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Drop pot without position' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped, no position');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await expect(
    page.getByRole('main').getByRole('listitem').filter({ hasText: 'Pot 1' })
  ).toContainText('No position');
});

test('the first drop can skip location until the user turns it on', async ({
  page
}) => {
  await holdFixes(page);
  await page.addInitScript(countAsks);
  await page.clock.install({ time: START });
  await page.goto('/');
  const drop = page.getByRole('button', { name: 'Drop pot without position' });
  await expect(drop).toBeVisible();
  await page.clock.pauseAt(PAUSED);
  await drop.click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped, no position');
  await expect(drop).toBeFocused();
  expect(await asks(page)).toBe(0);

  await page.clock.resume();
  await page.reload();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await expect(
    page.getByRole('main').getByRole('listitem').filter({ hasText: 'Pot 1' })
  ).toContainText('No position');
  expect(await asks(page)).toBe(0);
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await deliverFix(page, MADE_UP_SEA);
  await positionReady(page);
  expect(await asks(page)).toBe(1);
});

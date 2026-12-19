import { MADE_UP_SEA } from '../playwright.config';
import {
  expect,
  inNaturalOrder,
  positionReady,
  storedBaits,
  storedPlacements,
  test,
  toastOf
} from './fixtures';
import {
  deliverFix,
  denyLocation,
  holdFixes,
  letFixAge
} from './held-geolocation';

test('the drop dock shows the full selected name, bait and depth before release', async ({
  page
}) => {
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  const sheet = page.getByRole('dialog');
  const dock = page.getByRole('region', { name: 'Drop gear' });
  const red = 'Northern scallop buoy near the old lighthouse red';
  const blue = 'Northern scallop buoy near the old lighthouse blue';
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await gear.click();
  const board = page.getByRole('list', { name: 'My gear' });
  await page.getByRole('button', { name: 'Add gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add several' }).click();
  const names = page.getByRole('textbox', { name: 'Gear names', exact: true });
  const pots = [
    'Orca',
    'Minnow',
    'Pine',
    'Star',
    'Breeze',
    'Frost',
    'Dark rock',
    'Drift',
    'Seagull',
    'Ice',
    'Harbour',
    'Moss',
    red
  ];
  await names.fill(pots.join('\n'));
  await page.getByRole('button', { name: 'Add 13 pots', exact: true }).click();
  await expect(names).toBeHidden();
  const rows = board.getByRole('listitem');
  await expect(rows).toHaveCount(13);
  await expect(rows).toContainText(inNaturalOrder(pots));
  await page.getByRole('button', { name: 'Add gear', exact: true }).click();
  const field = page.getByRole('textbox', { name: 'Gear name', exact: true });
  await expect(field).toHaveValue('');
  await page.getByRole('radio', { name: 'Net', exact: true }).click();
  await field.fill(blue);
  await page.getByRole('button', { name: 'Add net', exact: true }).click();
  await expect(field).toBeHidden();
  await expect(rows).toHaveCount(14);
  await expect(rows).toContainText(inNaturalOrder([...pots, blue]));
  const prepare = async (name: string, bait: string, depth: string) => {
    await board
      .getByRole('button', { name: `${name} Available Prepare`, exact: true })
      .click();
    await sheet.getByRole('combobox', { name: 'Bait' }).fill(bait);
    await sheet.getByLabel('Depth').fill(depth);
    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(sheet).toBeHidden();
  };
  await prepare(blue, 'Herring', '140');
  await prepare(red, 'Squid', '70');
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await expect(dock.getByRole('radio')).toHaveCount(14);
  await expect(
    dock.getByRole('button', { name: 'Drop ' + blue, exact: true })
  ).toBeVisible();
  await expect(dock.getByText('Herring · 140 ft')).toBeVisible();
  const choice = dock.getByRole('radio', { name: red + ', ready' });
  await choice.click();
  const drop = dock.getByRole('button', { name: 'Drop ' + red, exact: true });
  await expect(
    dock.getByRole('button', { name: 'Next drop ready', exact: true })
  ).toBeVisible();
  await expect(dock.getByText('Herring · 140 ft')).toBeHidden();
  for (const [width, height, zoom] of [
    [320, 640, 1],
    [393, 852, 1],
    [640, 320, 1],
    [320, 640, 2]
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate((scale) => {
      document.documentElement.style.zoom = String(scale);
    }, zoom);
    if (zoom === 2) await drop.scrollIntoViewIfNeeded();
    await expect(choice).toBeInViewport({ ratio: 0.98 });
    await expect(drop).toBeInViewport({ ratio: 0.99 });
    await expect(drop).toHaveAccessibleDescription('Squid · 70 ft');
    await expect(dock.getByText('Squid · 70 ft')).toBeInViewport({
      ratio: 0.99
    });
    expect(
      await drop.evaluate((button) => {
        const range = document.createRange();
        range.selectNodeContents(button);
        const text = range.getBoundingClientRect();
        const box = button.getBoundingClientRect();
        return (
          text.top >= box.top &&
          text.bottom <= box.bottom &&
          text.left >= box.left &&
          text.right <= box.right
        );
      })
    ).toBe(true);
  }
  await drop.tap();
  await expect.poll(() => storedBaits(page)).toEqual(['Squid']);
  await expect(dock.getByText('Squid · 70 ft')).toBeHidden();
});

test('Show on map follows the selected gear past nearer gear until cleared or collected', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.clock.install();
  await holdFixes(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(
    page.getByRole('button', { name: 'Centre on my position' })
  ).toHaveAttribute('aria-disabled', 'true');
  const drop = page.getByRole('button', { name: 'Drop pot' });
  const sheet = page.getByRole('dialog');
  const nearest = page.getByRole('button', {
    name: /^Nearest gear: Pot 2.*Within accuracy/
  });
  const selected = page.getByRole('button', { name: /^Selected gear: Pot 1/ });
  const clear = page.getByRole('button', { name: 'Back to nearest' });
  const show = async () => {
    await page.getByRole('tab', { name: 'Gear', exact: true }).click();
    await page
      .getByRole('main')
      .getByRole('button', { name: /^Pot 1 / })
      .click();
    await sheet.getByRole('button', { name: 'Show on map' }).click();
    await expect(sheet).toBeHidden();
    await expect(selected).toBeVisible();
  };
  const north = { ...MADE_UP_SEA, latitude: MADE_UP_SEA.latitude + 0.0072 };
  await deliverFix(page, north);
  await drop.click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.clock.fastForward('24:00:00');
  await deliverFix(page, MADE_UP_SEA);
  await drop.click();
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  await page.setViewportSize({ width: 640, height: 320 });
  await show();
  await expect(selected).toHaveAccessibleName(/0\.5 miles north/);
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  await expect(
    toastOf(page).getByRole('button', { name: 'Undo' })
  ).toBeInViewport({ ratio: 1 });
  await clear.click();
  await expect(nearest).toBeFocused();
  await expect(toastOf(page)).toContainText('Pot 2 dropped');
  await page.clock.fastForward(8500);
  await expect(toastOf(page)).toBeHidden();
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(nearest).toBeVisible();
  const before = await storedPlacements(page);
  await deliverFix(page, north);
  await show();
  await expect(selected).toContainText('Within accuracy');
  await deliverFix(page, MADE_UP_SEA);
  await expect(selected).toHaveAccessibleName(/0\.5 miles north/);
  const pin = page.getByRole('button', { name: /^Pot 1,/ });
  const start = await pin.boundingBox();
  await page.getByRole('region', { name: 'Map view' }).press('ArrowRight');
  await expect
    .poll(async () => (await pin.boundingBox())?.x)
    .toBeLessThan((start?.x ?? 0) - 40);
  await expect(selected).toHaveAccessibleName(/0\.5 miles north/);
  await expect(selected.getByText('Selected', { exact: true })).toBeVisible();
  await expect(pin).toHaveAttribute('aria-current', 'true');
  await selected.tap();
  await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Pot 1');
  await page.keyboard.press('Escape');
  const box = await clear.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await clear.tap();
  await expect(nearest).toBeFocused();
  await expect(nearest).toBeVisible();
  await expect(page.locator('[aria-current="true"]')).toHaveCount(0);
  expect(await storedPlacements(page)).toEqual(before);
  await show();
  await page.getByRole('button', { name: /^Filter/ }).click();
  await sheet.getByRole('radio', { name: 'Today' }).check();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(nearest).toBeVisible();
  await show();
  await letFixAge(page);
  await page.clock.fastForward(6000);
  await expect(selected.getByText('Selected', { exact: true })).toBeVisible();
  await expect(selected).not.toHaveAccessibleName(/miles|ft/);
  await expect(selected.getByText('Finding position')).toHaveCount(0);
  await selected.tap();
  await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Pot 1');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await denyLocation(page);
  const off = page.getByRole('region', { name: 'Location is off' });
  await expect(off.getByRole('button', { name: 'Show steps' })).toBeVisible();
  await expect(selected).toBeVisible();
  await expect(clear).toBeVisible();
  await selected.tap();
  await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Pot 1');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await off.getByRole('button', { name: 'Show steps' }).click();
  await sheet.getByRole('button', { name: 'Try again' }).click();
  await deliverFix(page, MADE_UP_SEA);
  await expect(off).toBeHidden();
  await expect(selected).toHaveAccessibleName(/0\.5 miles north/);
  await selected.tap();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(toastOf(page)).toContainText('Undo');
  await page.clock.fastForward(8500);
  await deliverFix(page, MADE_UP_SEA);
  await expect(nearest).toBeVisible();
  await expect(clear).toBeHidden();
  await expect(page.locator('[aria-current="true"]')).toHaveCount(0);
});

test('gear chosen with Show on map before location is on stays openable from the dock and clears back', async ({
  page
}) => {
  const sheet = page.getByRole('dialog');
  const selected = page.getByRole('button', { name: /^Selected gear: Pot 1/ });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await page.evaluate(() => {
    localStorage.removeItem('krab.location-explained');
  });
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Turn on location' })
  ).toBeVisible();

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Pot 1 / })
    .click();
  await sheet.getByRole('button', { name: 'Show on map' }).click();
  await expect(sheet).toBeHidden();
  await selected.click();
  await expect(sheet.getByRole('heading', { name: 'Pot 1' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: 'Back to nearest' }).click();
  await expect(selected).toHaveCount(0);
});

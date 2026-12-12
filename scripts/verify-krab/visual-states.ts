#!/usr/bin/env bun
import { strict as assert } from 'node:assert';
import AxeBuilder from '@axe-core/playwright';
import type { Locator } from '@playwright/test';
import { toastOf } from '../../e2e/fixtures';
import { testWithFixtureProviders as test, expect } from './recipe';
import { holdFixes, deliverFix } from '../../e2e/held-geolocation';
import { MADE_UP_SEA } from '../../playwright.config';
import { readTrips, recorder } from './evidence';

const EVENING = new Date('2031-06-10T23:40:00-04:00');

const catchGeometry = (sheet: Locator) =>
  sheet.evaluate((dialog, selector) => {
    const elements = [...dialog.querySelectorAll(selector)];
    const [first = dialog] = elements;
    const origin = first.getBoundingClientRect();
    return {
      scale: window.visualViewport?.scale ?? null,
      boxes: elements.map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return {
          tag: element.tagName,
          x: x - origin.x,
          y: y - origin.y,
          width,
          height
        };
      })
    };
  }, 'section[aria-labelledby$="-catch-title"], section[aria-labelledby$="-catch-title"] > *, [role="group"] > *');

test('visual inventory through a dense overnight trip', async ({
  page
}, info) => {
  test.setTimeout(90000);
  const { capture, keep, log } = recorder(page, info, 'visual-inventory', 'UI');
  // Playwright's clock moves performance.now ahead of the animation timeline, so a sheet spring timed from it can stall.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await holdFixes(page);
  await page.clock.install({ time: EVENING });
  await page.clock.pauseAt(EVENING);
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Mark and find gear' })
  ).toBeVisible();
  await capture('01-location-explanation');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(page.getByText('Finding position')).toBeVisible();
  await capture('02-finding-position');
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const sheet = page.getByRole('dialog');
  const checkFocus = async (name: string) => {
    const observations = [];
    for (const key of ['Tab', 'Shift+Tab']) {
      for (let step = 0; step < 16; step += 1) {
        await page.keyboard.press(key);
        const inside = await page
          .getByRole('dialog')
          .or(page.getByRole('alertdialog'))
          .evaluate((element) => element.contains(document.activeElement));
        observations.push({ key, step, inside });
        keep(`focus-${name}.json`, observations);
        expect(inside).toBe(true);
      }
    }
  };
  const gear = page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: /\bPot 1\b/ });
  await tab('Gear').click();
  await capture('03-empty-gear');
  await tab('Past trips').click();
  await expect(page.getByText('No past trips')).toBeVisible();
  await capture('04-empty-past-trips');
  await tab('Map').click();
  await capture('05-empty-map');
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(
    page.getByRole('heading', { name: 'Finding drop position' })
  ).toBeVisible();
  await capture('05b-getting-position');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Finding drop position' })
  ).toBeHidden();
  log(
    'first-launch explanation, finding position, empty Gear, Past trips and Map'
  );

  for (let number = 1; number <= 8; number += 1) {
    if (number === 5) await page.clock.fastForward('30:00');
    await deliverFix(page, {
      latitude: MADE_UP_SEA.latitude + number * 0.001,
      longitude: MADE_UP_SEA.longitude
    });
    await expect(page.getByText('Finding position')).toBeHidden();
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText(`Pot ${String(number)} dropped`);
    if (number === 1) await capture('06-drop-toast');
  }
  log(
    'eight real UI drops with made-up fixes; four each side of local midnight'
  );
  await page.clock.runFor(8001);
  await deliverFix(page, {
    latitude: MADE_UP_SEA.latitude + 0.008,
    longitude: MADE_UP_SEA.longitude
  });
  await page.clock.runFor(1500);
  await capture('07-dense-map');
  const mapRegion = page.getByRole('region', { name: 'Map', exact: true });
  const mixed = mapRegion.getByRole('button', {
    name: / \+\d+ more in this area on Day 1 and Day 2$/
  });
  for (let outs = 0; outs < 8 && !(await mixed.isVisible()); outs += 1) {
    await mapRegion
      .getByRole('button', { name: 'Zoom out', exact: true })
      .click();
    await page.clock.runFor(1000);
  }
  await expect(mixed).toBeVisible();
  await capture('07b-mixed-day-group');
  await mixed.click();
  await expect(
    sheet.getByRole('button', { name: /Day 1/ }).first()
  ).toBeVisible();
  await expect(
    sheet.getByRole('button', { name: /Day 2/ }).first()
  ).toBeVisible();
  await capture('07c-mixed-day-group-list');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(mixed).toBeFocused();
  await mapRegion
    .getByRole('button', { name: 'Show all gear', exact: true })
    .click();
  await page.clock.runFor(1500);
  log(
    'zoomed out to a group holding Day 1 and Day 2 gear: its chip shows no single day, its name lists both days and its list shows each gear with its own day'
  );
  await tab('Gear').click();
  await expect(page.getByRole('region', { name: 'Day 2' })).toBeVisible();
  await capture('08-dense-gear-top');
  await gear.click();
  await expect(sheet.getByRole('heading', { name: 'Pot 1' })).toBeVisible();
  await capture('09-gear-sheet');
  await checkFocus('gear');
  await sheet
    .getByLabel('Label')
    .fill('Red float beside the northern channel marker');
  const depth = sheet.getByLabel('Depth');
  await depth.fill('-3');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(depth).toHaveAttribute('aria-invalid', 'true');
  await expect(depth).toBeFocused();
  const field = page.locator('[id$="-depth-field"]');
  const body = sheet.locator(':scope > div').filter({ has: field });
  const fieldBox = await field.boundingBox();
  const bodyBox = await body.boundingBox();
  assert.ok(fieldBox && bodyBox);
  expect(fieldBox.y).toBeGreaterThanOrEqual(bodyBox.y);
  expect(fieldBox.y + fieldBox.height).toBeLessThanOrEqual(
    bodyBox.y + bodyBox.height
  );
  keep('validation-geometry.json', { fieldBox, bodyBox });
  await capture('10-invalid-depth');
  await depth.fill('125.5');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await gear.click();
  await sheet.getByRole('button', { name: 'Collect', exact: true }).click();
  await expect(
    sheet.getByRole('heading', { name: 'Catch', exact: true })
  ).toBeVisible();
  await page.clock.runFor(8001);
  await capture('11a-catch-not-recorded');
  await sheet.getByRole('button', { name: 'One more Dungeness kept' }).click();
  await sheet
    .getByRole('button', { name: 'One more Dungeness released' })
    .click();
  await capture('11-catch-sheet');
  const kept = sheet.getByRole('textbox', { name: 'Dungeness kept' });
  const released = sheet.getByRole('textbox', { name: 'Dungeness released' });
  const beforeTaps = await catchGeometry(sheet);
  for (let tap = 0; tap < 12; tap += 1) {
    await sheet.getByRole('button', { name: 'One more Dungeness kept' }).tap();
  }
  await expect(kept).toHaveValue('13');
  await released.fill('1400');
  const afterTaps = await catchGeometry(sheet);
  keep('catch-geometry.json', { beforeTaps, afterTaps });
  expect(afterTaps).toEqual(beforeTaps);
  await capture('11b-catch-multi-digit');
  await released.fill('');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(released).toBeFocused();
  await expect(released).toHaveAttribute('aria-invalid', 'true');
  await capture('11c-catch-invalid');
  await sheet.getByRole('button', { name: 'Nothing caught' }).click();
  await capture('11d-catch-nothing-caught');
  await kept.fill('1');
  await released.fill('1');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await gear.scrollIntoViewIfNeeded();
  await capture('12-collected-and-long-label');
  log(
    'details validation, long saved label, collected catch (not recorded, stepped, 12 rapid taps plus a typed 1400, a refused blank count, Nothing caught) and dense list bottom'
  );

  await tab('Map').click();
  const map = page.getByRole('region', { name: 'Map', exact: true });
  await map.getByRole('button', { name: /^Filter/ }).click();
  await expect(
    sheet.getByRole('radiogroup', { name: 'Days on this trip' })
  ).toBeVisible();
  await capture('13-map-filter');
  await checkFocus('filter');
  await sheet.getByRole('button', { name: 'Done' }).click();
  await tab('Gear').click();
  await page
    .getByRole('main')
    .getByRole('button', { name: 'End trip' })
    .click();
  const ask = page.getByRole('alertdialog');
  await expect(ask.getByRole('heading', { name: 'End trip?' })).toBeVisible();
  await capture('14-end-confirmation');
  await checkFocus('end');
  await ask.getByRole('button', { name: 'End trip', exact: true }).click();
  await expect(ask).toBeHidden();
  await page.clock.runFor(8001);
  await tab('Past trips').click();
  const past = page.getByRole('main').getByRole('listitem').getByRole('button');
  await expect(past).toHaveCount(1);
  await capture('15-past-trips');
  await past.click();
  await expect(
    page.getByRole('button', { name: 'Delete trip', exact: true })
  ).toBeVisible();
  await capture('16-past-trip-detail');
  await page.getByRole('button', { name: 'Delete trip', exact: true }).click();
  await expect(
    ask.getByRole('heading', { name: 'Delete trip?' })
  ).toBeVisible();
  await capture('17-delete-confirmation');
  await checkFocus('delete');
  await ask.getByRole('button', { name: 'Keep trip' }).click();
  keep('indexeddb-after.json', await readTrips(page));
  log(
    'Map filter, end confirmation, past-trip list and detail, delete confirmation; keep trip'
  );
});

test('visual inventory with location denied', async ({
  page,
  context
}, info) => {
  const { capture, keep, log } = recorder(
    page,
    info,
    'visual-inventory',
    'Denied'
  );
  await context.clearPermissions();
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(
    page.getByRole('region', { name: 'Location is off' })
  ).toBeVisible();
  await capture('01-location-denied');
  await page
    .getByRole('button', { name: 'Drop pot without position', exact: true })
    .click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped, no position');
  await capture('02-no-position-toast');
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await expect(page.getByRole('main')).toContainText('No position');
  await capture('03-no-position-gear');
  await page.getByRole('button', { name: 'Show steps' }).click();
  const steps = page.getByRole('dialog', { name: 'Turn on location' });
  await expect(steps).toContainText(
    'Settings › Privacy & Security › Location Services'
  );
  await capture('04-location-steps');
  await steps.getByRole('button', { name: 'Close' }).click();
  await expect(steps).toBeHidden();
  await page.mouse.move(0, 0);
  await page.clock.fastForward(8000);
  await expect(toastOf(page)).toBeHidden();
  const list = page.getByRole('main').getByRole('list');
  const row = list.getByRole('button').filter({ hasText: 'Pot 1' });
  // WebKit rounds a fully visible 91.375 px row to 91 px inside overflow-hidden.
  await expect(list).toBeInViewport({ ratio: 1 });
  await expect(row).toBeVisible();
  const margins = await row.evaluate((button) => {
    const parent = button.closest('ul');
    if (!parent) return null;
    const box = button.getBoundingClientRect();
    const bounds = parent.getBoundingClientRect();
    const style = getComputedStyle(parent);
    return {
      top: box.top - bounds.top - parseFloat(style.borderTopWidth),
      right: bounds.right - box.right - parseFloat(style.borderRightWidth),
      bottom: bounds.bottom - box.bottom - parseFloat(style.borderBottomWidth),
      left: box.left - bounds.left - parseFloat(style.borderLeftWidth)
    };
  });
  assert.ok(margins);
  expect(Math.min(...Object.values(margins))).toBeGreaterThanOrEqual(0);
  await capture('05-no-position-gear-toast-expired');
  const axe = await new AxeBuilder({ page }).analyze();
  keep('axe-denied-gear.json', axe);
  expect(axe.violations).toEqual([]);
  await row.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  const focusObservations = [];
  for (let step = 0; step < 16; step += 1) {
    await page.keyboard.press('Tab');
    focusObservations.push(
      await page.getByRole('dialog').evaluate((element) => ({
        inside: element.contains(document.activeElement),
        tag: document.activeElement?.tagName
      }))
    );
  }
  keep('modal-tab-observations.json', focusObservations);
  expect(focusObservations.every((entry) => entry.inside)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await capture('06-no-position-focus-restored');
  keep('indexeddb-after.json', await readTrips(page));
  log('location denied, drop without position, Gear guidance');
});

test('visual inventory for bait picker', async ({ page }, info) => {
  const { capture, keep, log } = recorder(
    page,
    info,
    'visual-inventory',
    'Bait'
  );
  // Playwright's clock moves performance.now ahead of the animation timeline, so a sheet spring timed from it can stall.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await holdFixes(page);
  await page.clock.install({ time: EVENING });
  await page.clock.pauseAt(EVENING);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  for (let number = 1; number <= 5; number += 1) {
    if (number > 1) await page.clock.fastForward('01:00');
    await deliverFix(page, {
      latitude: MADE_UP_SEA.latitude + number * 0.001,
      longitude: MADE_UP_SEA.longitude
    });
    await expect(page.getByText('Finding position')).toBeHidden();
    await page.getByRole('button', { name: 'Drop pot', exact: true }).click();
    await expect(toastOf(page)).toContainText(`Pot ${String(number)} dropped`);
  }
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  const sheet = page.getByRole('dialog');
  const gearRow = (name: string) =>
    page
      .getByRole('main')
      .getByRole('button')
      .filter({ hasText: new RegExp(`\\b${name}\\b`) });
  const baitGroup = sheet.getByRole('group', { name: 'Bait' });
  const search = sheet.getByLabel('Find or add bait');
  const saveBait = async (pot: string, bait: string) => {
    await gearRow(pot).click();
    await sheet.getByRole('button', { name: /^(Add|Other) bait$/ }).click();
    await search.fill(bait);
    await sheet.getByRole('option', { name: `Add ${bait}` }).click();
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet).toBeHidden();
  };

  await gearRow('Pot 1').click();
  await baitGroup.scrollIntoViewIfNeeded();
  await capture('01-bait-blank');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await saveBait('Pot 1', 'Herring');
  await saveBait('Pot 2', 'Squid');
  await saveBait('Pot 3', 'Chicken');
  await saveBait('Pot 4', 'Mackerel');

  await gearRow('Pot 5').click();
  await expect(baitGroup.getByRole('radio')).toHaveCount(3);
  await baitGroup.scrollIntoViewIfNeeded();
  await capture('02-bait-three-chips');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await gearRow('Pot 1').click();
  await expect(baitGroup.getByRole('radio')).toHaveCount(4);
  await expect(sheet.getByRole('radio', { name: 'Herring' })).toBeChecked();
  await baitGroup.scrollIntoViewIfNeeded();
  await capture('03-bait-fourth-chip');

  await sheet.getByRole('button', { name: 'Other bait' }).click();
  await search.scrollIntoViewIfNeeded();
  await capture('04-bait-open-list');

  await search.fill('Salmon heads');
  await search.scrollIntoViewIfNeeded();
  await capture('05-bait-unmatched-query');
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(sheet).toBeHidden();
  keep('indexeddb-after.json', await readTrips(page));
  log(
    'bait picker blank, three chips, fourth current chip, open list, and unmatched query'
  );
});

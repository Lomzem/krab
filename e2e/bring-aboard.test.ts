import {
  expect,
  positionReady,
  storedBaits,
  storedCollections,
  storedPlacements,
  tapsDuring,
  test,
  toastOf
} from './fixtures';
import { failStorage, injectStorageFaults } from './storage-faults';

test('bring a pot aboard offline, undo, then lift and drop it again after reload and count only the final collection', async ({
  page,
  context,
  providers
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await injectStorageFaults(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).tap();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).tap();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  const placements = await storedPlacements(page);
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  const wet = page
    .getByRole('main')
    .getByRole('button', { name: /^Pot 1 .*in the water/i });
  const aboard = page
    .getByRole('region', { name: 'Aboard' })
    .getByRole('button', { name: /Pot 1/ });
  const sheet = page.getByRole('dialog');
  const button = (name: string) =>
    sheet.getByRole('button', { name, exact: true });
  const lift = button('Bring aboard');
  await gear.tap();
  await wet.tap();
  await expect(lift).toHaveAccessibleDescription('Stops the soak');
  await expect(lift).toBeInViewport({ ratio: 1 });
  await failStorage(page, 'writes');
  await lift.tap();
  await expect(sheet).toContainText("Couldn't bring aboard, try again");
  await expect(button('Collect')).toBeVisible();
  await failStorage(page, null);
  providers.cutOff();
  await context.setOffline(true);
  await lift.tap();
  await expect(sheet).toBeHidden();
  await expect(aboard).toBeFocused();
  await expect(toastOf(page)).toContainText('Pot 1 aboard');
  await toastOf(page).getByRole('button', { name: 'Undo' }).tap();
  await expect(wet).toBeVisible();
  await expect(aboard).toHaveCount(0);
  expect(await storedPlacements(page)).toEqual(placements);
  const taps = await tapsDuring(page, async () => {
    await wet.tap();
    await lift.tap();
    await expect(aboard).toBeFocused();
  });
  expect(taps).toBe(2);
  await expect(wet).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Collected' })).toHaveCount(0);
  expect(await storedCollections(page)).toEqual([
    { collected: false, catch: null }
  ]);

  providers.serve();
  await context.setOffline(false);
  await page.reload();
  await gear.tap();
  await aboard.tap();
  await expect(button('Undo')).toHaveAccessibleDescription(
    'Mark as back in water'
  );
  await expect(sheet.getByRole('heading', { name: 'Catch' })).toHaveCount(0);
  await expect(button('Show on map')).toHaveCount(0);
  await button('Drop pot again here').tap();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await expect(wet).toBeVisible();
  await expect(aboard).toHaveCount(0);
  expect(await storedCollections(page)).toEqual([
    { collected: false, catch: null },
    { collected: false, catch: null }
  ]);

  await wet.click();
  await button('Collect').click();
  await expect(sheet.getByRole('heading', { name: 'Catch' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: 'End trip' }).click();
  await page
    .getByRole('alertdialog', { name: 'End trip?' })
    .getByRole('button', { name: 'End trip' })
    .click();
  await expect(toastOf(page)).toContainText('Trip ended');
  await page.getByRole('tab', { name: 'Past trips', exact: true }).click();
  await expect(
    page.getByRole('group', { name: 'Past trip totals' })
  ).toHaveText('1 trip 2 drops 1 collected', { useInnerText: true });
});

test('dropping named gear from Aboard uses a new preparation once', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  const row = page
    .getByRole('list', { name: 'My gear' })
    .getByRole('button', { name: /^B7 / });
  const aboard = page
    .getByRole('region', { name: 'Aboard' })
    .getByRole('button', { name: /^B7 / });
  const sheet = page.getByRole('dialog');
  const prepare = async (depth: string, bait: string) => {
    await expect(row).toContainText('Available');
    await row.tap();
    await sheet.getByLabel('Depth').fill(depth);
    await sheet.getByRole('combobox', { name: 'Bait' }).fill(bait);
    await sheet.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(row).toContainText(`${bait} · ${depth} ft`);
  };
  const lift = async () => {
    await row.tap();
    await sheet.getByRole('button', { name: 'Bring aboard' }).tap();
    await expect(aboard).toBeVisible();
  };

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).tap();
  await positionReady(page);
  await gear.tap();
  await page.getByRole('button', { name: 'Add gear', exact: true }).tap();
  await page.getByLabel('Gear name', { exact: true }).fill('B7');
  await page.getByRole('button', { name: 'Add pot', exact: true }).tap();
  await prepare('52', 'Squid');
  await page.getByRole('tab', { name: 'Map', exact: true }).tap();
  await page.getByRole('button', { name: 'Drop B7' }).tap();
  await expect(toastOf(page)).toContainText('B7 dropped');
  await gear.tap();
  await lift();
  await expect(aboard).toContainText('Squid · 52 ft');
  await prepare('83.5', 'Herring');
  await expect(aboard).toContainText('Herring · 83.5 ft');
  await expect(aboard).not.toContainText('Squid');
  await aboard.tap();
  const again = sheet.getByRole('button', { name: 'Drop B7 again here' });
  await expect(again).toHaveAccessibleDescription('Herring · 83.5 ft');
  await expect(sheet.getByRole('button', { name: /Last soak/ })).toContainText(
    'Squid · 52 ft'
  );
  await again.tap();
  await expect(aboard).toHaveCount(0);
  await expect(row).toContainText('in the water');
  await expect(row).toContainText('Herring · 83.5 ft');
  expect(await storedBaits(page)).toEqual(['Squid', 'Herring']);
  await lift();
  await expect(row).toContainText('Available');
  await aboard.tap();
  await expect(again).toHaveAccessibleDescription('Herring · 83.5 ft');
  await expect(again.getByText('Herring · 83.5 ft')).toBeVisible();
});

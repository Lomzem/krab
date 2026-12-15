import type { Page } from '@playwright/test';
import { expect, test, toastOf } from './fixtures';

const names = [
  'Cedar',
  'North channel by the old ferry landing red',
  'North channel by the old ferry landing blue',
  'Salty Dog',
  'Beacon 8',
  'Driftwood',
  'Moon jelly',
  'Harbor bell',
  'Sparrow',
  'Green stripe',
  'Rusty',
  'Reef 27',
  'Skiff',
  'Juniper'
] as const;

const addGear = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).tap();
  await expect(page.getByText('Finding position')).toBeHidden();
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'Add several' }).tap();
  await page
    .getByRole('textbox', { name: 'Gear names' })
    .fill(names.join('\n'));
  await page.getByRole('button', { name: 'Add 14 pots' }).tap();
};

const refuseWrite = (page: Page) =>
  page.evaluate(() => {
    const storage = Storage.prototype;
    const write = Reflect.get(storage, 'setItem');
    Reflect.set(storage, 'setItem', () => {
      Reflect.set(storage, 'setItem', write);
      AbortSignal.abort(
        new DOMException('Full', 'QuotaExceededError')
      ).throwIfAborted();
    });
  });

test('only a saved offline batch updates Repeat setup and the selected gear stays ready on reload', async ({
  page,
  context,
  providers
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await addGear(page);
  const gear = page.getByRole('tab', { name: 'Gear', exact: true });
  const map = page.getByRole('tab', { name: 'Map', exact: true });
  const sheet = page.getByRole('dialog');
  const button = (name: string) =>
    sheet.getByRole('button', { name, exact: true });
  const bait = sheet.getByRole('combobox', { name: 'Bait' });
  const depth = sheet.getByLabel('Depth');
  const roster = page.getByRole('list', { name: 'My gear' });
  const row = (name: string) => roster.locator(`[data-roster-code="${name}"]`);
  const next = button('Save and next');
  const expectAlignedActions = async () => {
    const bounds = (element: Element) => {
      const { y, height, left, right } = element.getBoundingClientRect();
      return { y, height, left, right };
    };
    const saveBox = await button('Save').evaluate(bounds);
    const nextBox = await next.evaluate(bounds);
    expect(Math.abs(saveBox.height - nextBox.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(saveBox.y - nextBox.y)).toBeLessThanOrEqual(1);
    expect(saveBox.height).toBeGreaterThanOrEqual(44);
    expect(nextBox.height).toBeLessThanOrEqual(56);
    expect(nextBox.left - saveBox.right).toBeGreaterThanOrEqual(8);
    expect(nextBox.right).toBeLessThanOrEqual(320);
  };

  await row('Cedar').click();
  await depth.fill('70');
  await bait.fill('Squid');
  await expect(next).toHaveAccessibleDescription(names[1]);
  await expect(sheet.getByText(names[1], { exact: true })).toBeVisible();
  await expectAlignedActions();
  await next.tap();
  await expect(sheet.getByRole('heading', { name: names[1] })).toBeVisible();
  await depth.fill('140');
  await bait.fill('Herring');
  await button('Add notes').tap();
  await sheet.getByLabel('Notes').fill('Extra line');
  await button('Save').tap();
  await expect(sheet).toBeHidden();
  await map.click();
  await page.getByRole('button', { name: 'Drop Cedar' }).tap();
  await expect(toastOf(page)).toContainText('Cedar dropped');
  await gear.click();

  providers.cutOff();
  await context.setOffline(true);
  const prepareSeveral = page.getByRole('button', { name: 'Prepare several' });
  await prepareSeveral.tap();
  await expect(button('Cedar')).toHaveCount(0);
  await expect(button(names[1])).toHaveCount(0);
  await expect(bait).toHaveValue('');
  await expect(depth).toHaveValue('');
  await expect(sheet.getByRole('button', { name: /^\d.* ft$/ })).toHaveText([
    '140 ft',
    '70 ft'
  ]);
  await button('Repeat setup Squid · 70 ft').tap();
  await expect(bait).toHaveValue('Squid');
  await bait.fill('Mackerel');
  await button('Select all available').tap();
  await expect(button('Prepare 12')).toBeEnabled();
  await button(names[2]).tap();
  await button('Juniper').tap();
  await expect(button(names[2])).toHaveAttribute('aria-pressed', 'false');
  await expect(button('Skiff')).toHaveAttribute('aria-pressed', 'true');
  await refuseWrite(page);
  await button('Prepare 10').tap();
  await expect(sheet.getByRole('alert')).toContainText("Couldn't save");
  await expect(button('Repeat setup Squid · 70 ft')).toBeVisible();
  await expect(bait).toHaveValue('Mackerel');
  await expect(depth).toHaveValue('70');
  await button('Prepare 10').tap();
  await expect(sheet).toBeHidden();

  const repeat = button('Repeat setup Mackerel · 70 ft');
  await prepareSeveral.tap();
  await expect(repeat).toBeVisible();
  await bait.fill('Discarded');
  await button('Close').tap();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes' })
    .tap();
  await expect(sheet).toBeHidden();
  await row('Juniper').click();
  await expect(sheet.getByRole('option')).toHaveText([
    'Mackerel',
    'Herring',
    'Squid'
  ]);
  await repeat.tap();
  await expect(bait).toHaveValue('Mackerel');
  await expect(depth).toHaveValue('70');

  providers.serve();
  await context.setOffline(false);
  await page.reload();
  await expect(
    page.getByRole('button', { name: `Drop ${names[1]}` })
  ).toBeVisible();
  await gear.click();
  await expect(roster.getByRole('button', { name: /^Cedar/ })).toContainText(
    'in the water'
  );
  for (const name of names.slice(3, 13)) {
    await expect(row(name)).toContainText('Mackerel · 70 ft');
  }
  await expect(row(names[2])).toContainText('Available');
  await expect(row('Juniper')).toContainText('Available');
  await expect(row(names[1])).toContainText('Herring · 140 ft');
  await row(names[1]).click();
  await expect(sheet.getByLabel('Notes')).toHaveValue('Extra line');
  await expectAlignedActions();
  await expect(next).toHaveAccessibleDescription(names[2]);
});

test('selecting individual names prepares the first in gear order for the next drop', async ({
  page
}) => {
  await addGear(page);
  await page.getByRole('button', { name: 'Prepare several' }).tap();
  const sheet = page.getByRole('dialog');
  const button = (name: string) =>
    sheet.getByRole('button', { name, exact: true });
  await button('Juniper').tap();
  await button('Skiff').tap();
  const depth = sheet.getByLabel('Depth');
  await depth.fill('-2');
  await button('Prepare 2').tap();
  await expect(depth).toBeFocused();
  await depth.fill('140');
  await button('Prepare 2').tap();
  await expect(sheet).toBeHidden();
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Drop Skiff' })
  ).toHaveAccessibleDescription('140 ft');
});

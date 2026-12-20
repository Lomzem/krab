import { expect, positionReady, test, toastOf } from './fixtures';

test('pickup edits survive a look at the map and clear on the next trip', async ({
  page
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const sheet = page.getByRole('dialog', { name: 'Pickup planner' });
  const settings = button('Trip settings');
  const open = async () => {
    await button('Map tools').click();
    await button('Pickup planner').click();
  };
  const drop = async (name: string) => {
    await button('Drop pot').click();
    await expect(toastOf(page)).toContainText(name + ' dropped');
  };
  await page.goto('/');
  await button('Turn on location').click();
  await positionReady(page);
  await drop('Pot 1');
  await drop('Pot 2');
  await open();
  await expect(page.getByLabel('Speed')).toBeHidden();
  await expect(button('Edit Pot 2')).toBeInViewport();
  await settings.click();
  await page.getByLabel('Speed').fill('8');
  await page.getByLabel('Return by').fill('2030-06-07T12:20');
  await settings.click();
  await expect(page.getByLabel('Return by')).toBeHidden();
  await button('Edit Pot 1').click();
  await page.getByLabel('Move to stop').fill('2');
  await button('Move').click();
  await page.getByLabel('Extra travel').fill('7');
  await button('Fix stop 2').click();
  await button('Close').click();

  await open();
  const second = sheet.getByRole('listitem').nth(1);
  await expect(second).toContainText('Pot 1');
  await expect(second).toContainText('Fixed stop');
  await expect(second).toContainText('Extra travel 7 min');
  await settings.click();
  await expect(page.getByLabel('Speed')).toHaveValue('8');
  await expect(page.getByLabel('Return by')).toHaveValue('2030-06-07T12:20');
  await button('Close').click();

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await button('End trip').click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'End trip' })
    .click();
  await expect(toastOf(page)).toContainText('Trip ended');
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await drop('Pot 1');
  await open();
  await settings.click();
  await expect(page.getByLabel('Speed')).toHaveValue('6');
  await expect(page.getByLabel('Return by')).toHaveValue('');
});

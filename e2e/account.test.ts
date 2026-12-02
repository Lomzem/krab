import type { Locator, Page } from '@playwright/test';
import { expectAccessibleInBothThemes } from './accessibility';
import { expect, test } from './fixtures';

const CLOUD = /clerk|convex/i;

const CHROME_RING = {
  light: 'rgb(29, 78, 216)',
  dark: 'rgb(127, 176, 255)'
} as const;

const SHELL_RING = {
  light: 'rgb(255, 255, 255)',
  dark: 'rgb(240, 239, 234)'
} as const;

const accountButton = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: /^Account/ });

const keyboardRing = async (page: Page, control: Locator) => {
  await control.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(control).toBeFocused();
  return control.evaluate((focused) => {
    const style = getComputedStyle(focused);
    return {
      width: style.outlineWidth,
      offset: style.outlineOffset,
      color: style.outlineColor
    };
  });
};

const boxOf = async (control: Locator) => {
  const box = await control.boundingBox();
  expect(box).not.toBeNull();
  return box ?? { x: 0, y: 0, width: 0, height: 0 };
};

test('a phone nobody signed in on makes no Clerk or Convex request through a drop, a reload and the Account sheet', async ({
  page
}) => {
  const cloudRequests: string[] = [];
  page.on('request', (request) => {
    if (CLOUD.test(new URL(request.url()).hostname)) {
      cloudRequests.push(request.url());
    }
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(page.getByText('Finding position')).toBeHidden();
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(
    page.getByRole('region', { name: 'Messages' }).getByText('Pot 1 dropped')
  ).toBeVisible();
  await page.reload();

  await accountButton(page).click();
  const sheet = page.getByRole('dialog', { name: 'Account' });
  await expect(sheet.getByText('Cloud sync unavailable')).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();

  await expect(sheet).toBeHidden();
  await expect(accountButton(page)).toBeFocused();
  expect(cloudRequests).toEqual([]);
});

test('the Account button sits in the tab row without changing its height, and its sheet has 44 px targets and one focus ring in both themes', async ({
  page
}) => {
  await page.goto('/');
  const tabs = page.getByRole('tablist', { name: 'Screens' });
  const header = page.getByRole('banner');
  const account = accountButton(page);
  const headerBox = await boxOf(header);
  const tabBox = await boxOf(page.getByRole('tab', { name: 'Map' }));
  const accountBox = await boxOf(account);
  const tabsBox = await boxOf(tabs);
  const mapTop = await page
    .getByRole('main')
    .evaluate((main) => main.getBoundingClientRect().top);

  expect(accountBox.height).toBe(tabBox.height);
  expect(accountBox.y).toBe(tabBox.y);
  expect(accountBox.width).toBeGreaterThanOrEqual(44);
  expect(accountBox.height).toBeGreaterThanOrEqual(44);
  expect(tabsBox.x + tabsBox.width).toBeLessThanOrEqual(accountBox.x);
  expect(headerBox.height - tabBox.height).toBeLessThanOrEqual(1);
  expect(mapTop).toBe(headerBox.y + headerBox.height);

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await keyboardRing(page, account)).toEqual({
      width: '3px',
      offset: '-6px',
      color: SHELL_RING[colorScheme]
    });
  }

  await account.click();
  const sheet = page.getByRole('dialog', { name: 'Account' });
  const close = sheet.getByRole('button', { name: 'Close' });
  await expect(sheet).toBeVisible();
  const closeBox = await boxOf(close);
  expect(closeBox.width).toBeGreaterThanOrEqual(44);
  expect(closeBox.height).toBeGreaterThanOrEqual(44);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await keyboardRing(page, close)).toEqual({
      width: '3px',
      offset: '3px',
      color: CHROME_RING[colorScheme]
    });
  }
  await expectAccessibleInBothThemes(page);
});

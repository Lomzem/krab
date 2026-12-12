import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import type { Manifest } from 'vite';
import { expectAccessibleInBothThemes } from './accessibility';
import { expect, test } from './fixtures';

const CLOUD = /clerk|convex/i;

const CHROME_RING = {
  light: 'rgb(29, 78, 216)',
  dark: 'rgb(127, 176, 255)'
} as const;

const accountButton = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: /^Account/ });

const luminance = (color: string) => {
  expect(color).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  const [r = 0, g = 0, b = 0] = (color.match(/\d+/g) ?? []).map((channel) => {
    const value = Number(channel) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const expectKeyboardRing = async (
  page: Page,
  control: Locator,
  offset: string
) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await control.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(control).toBeFocused();
    const { background, ...ring } = await control.evaluate((focused) => {
      const style = getComputedStyle(focused);
      let surface =
        parseFloat(style.outlineOffset) < 0 ? focused : focused.parentElement;
      while (
        surface &&
        getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)'
      )
        surface = surface.parentElement;
      return {
        background: surface ? getComputedStyle(surface).backgroundColor : '',
        width: style.outlineWidth,
        offset: style.outlineOffset,
        color: style.outlineColor,
        style: style.outlineStyle,
        shadow: style.boxShadow
      };
    });
    expect(ring).toEqual({
      width: '3px',
      offset,
      color: CHROME_RING[colorScheme],
      style: 'solid',
      shadow: 'none'
    });
    const ink = luminance(ring.color);
    const fill = luminance(background);
    expect(
      (Math.max(ink, fill) + 0.05) / (Math.min(ink, fill) + 0.05)
    ).toBeGreaterThanOrEqual(3);
  }
};

const boxOf = async (control: Locator) => {
  const box = await control.boundingBox();
  expect(box).not.toBeNull();
  return box ?? { x: 0, y: 0, width: 0, height: 0 };
};

test('a phone nobody signed in on makes no Clerk or Convex request and loads no Clerk JS through a drop, a reload and the Account sheet', async ({
  context,
  page
}) => {
  const manifest = JSON.parse(
    readFileSync('.svelte-kit/output/client/.vite/manifest.json', 'utf8')
  ) as Manifest;
  const clerkFiles = Object.values(manifest)
    .filter(({ src }) => src?.includes('@clerk/clerk-js/'))
    .map(({ file }) => `/${file}`);
  expect(clerkFiles).not.toHaveLength(0);
  const cloudRequests: string[] = [];
  await context.route(
    (url) => CLOUD.test(url.hostname) || clerkFiles.includes(url.pathname),
    (route) => {
      cloudRequests.push(route.request().url());
      return route.abort();
    }
  );
  await context.routeWebSocket(CLOUD, (socket) => {
    cloudRequests.push(socket.url());
    return socket.close();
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
  const configured =
    process.env.PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.PUBLIC_CONVEX_URL;
  await expect(
    configured
      ? sheet.getByRole('button', { name: 'Send code' })
      : sheet.getByText('Cloud sync unavailable')
  ).toBeVisible();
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

  await expectKeyboardRing(page, account, '-6px');

  await account.click();
  const sheet = page.getByRole('dialog', { name: 'Account' });
  const close = sheet.getByRole('button', { name: 'Close' });
  await expect(sheet).toBeVisible();
  const closeBox = await boxOf(close);
  expect(closeBox.width).toBeGreaterThanOrEqual(44);
  expect(closeBox.height).toBeGreaterThanOrEqual(44);
  await expectKeyboardRing(page, close, '3px');
  await expectAccessibleInBothThemes(page);
});

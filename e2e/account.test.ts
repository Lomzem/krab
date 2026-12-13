import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import type { Manifest } from 'vite';
import { contrastRatio, expectAccessibleInBothThemes } from './accessibility';
import { expect, test } from './fixtures';

const CLOUD = /clerk|convex/i;

const CHROME_RING = {
  light: 'rgb(29, 78, 216)',
  dark: 'rgb(127, 176, 255)'
} as const;

const accountButton = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: /^Account/ });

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
    expect(contrastRatio(ring.color, background)).toBeGreaterThanOrEqual(3);
  }
};

const boxOf = async (control: Locator) => {
  const box = await control.boundingBox();
  expect(box).not.toBeNull();
  return box ?? { x: 0, y: 0, width: 0, height: 0 };
};

const expectSignIn = async (sheet: Locator) => {
  for (const [provider, enabled] of [
    ['Google', process.env.PUBLIC_GOOGLE_SIGN_IN],
    ['Facebook', process.env.PUBLIC_FACEBOOK_SIGN_IN]
  ] as const) {
    const button = sheet.getByRole('button', {
      name: `Continue with ${provider}`
    });
    if (enabled !== 'true') {
      await expect(button).toHaveCount(0);
      continue;
    }
    await expect(button).toBeVisible();
    expect((await boxOf(button)).height).toBeGreaterThanOrEqual(44);
    await expect
      .poll(() =>
        button.evaluate((element) => {
          const mark = element.querySelector('img');
          return (
            mark &&
            new URL(mark.src).origin === location.origin &&
            mark.naturalWidth > 0
          );
        })
      )
      .toBe(true);
  }

  const email = sheet.getByRole('textbox', { name: 'Email', exact: true });
  const send = sheet.getByRole('button', { name: 'Send code' });
  await expect(send).toBeVisible();
  await expect(sheet).not.toContainText(
    /Cloud backup after sign-in|On this phone only/
  );
  expect(
    await email.evaluate((field) =>
      parseFloat(getComputedStyle(field).fontSize)
    )
  ).toBeGreaterThanOrEqual(17);
  const fill = () =>
    send.evaluate((button) => getComputedStyle(button).backgroundColor);
  const idle = await fill();
  await email.fill('crew@example.com');
  await expect.poll(fill).not.toBe(idle);
  await email.clear();
  await expect.poll(fill).toBe(idle);
  await send.click();
  await expect(sheet.getByRole('alert')).toBeVisible();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await email.fill('crew');
  await expect(sheet.getByRole('alert')).toBeHidden();
  await email.press('Enter');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(sheet.getByRole('alert')).toBeVisible();
  await email.fill('crew@example.com');
  await expect(email).not.toHaveAttribute('aria-invalid', 'true');
  await expect(
    sheet.getByRole('button', { name: 'Check existing session' })
  ).toBeVisible();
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
  if (configured) await expectSignIn(sheet);
  else await expect(sheet.getByText('Cloud sync unavailable')).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click({ scroll: 'none' });

  await expect(sheet).toBeHidden();
  await expect(accountButton(page)).toBeFocused();
  expect(cloudRequests).toEqual([]);
});

test('the Account button sits in the bottom tab row below the dock without changing its height, and its sheet has 44 px targets and one focus ring in both themes', async ({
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
  const dockBox = await boxOf(page.getByRole('contentinfo'));
  const mainBox = await boxOf(page.getByRole('main'));
  const viewport = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    height: document.documentElement.clientHeight,
    overflowX:
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
  }));

  expect(viewport.overflowX).toBe(false);
  expect(accountBox.height).toBe(tabBox.height);
  expect(accountBox.y).toBe(tabBox.y);
  expect(accountBox.width).toBeGreaterThanOrEqual(44);
  expect(accountBox.height).toBeGreaterThanOrEqual(44);
  expect(tabsBox.x + tabsBox.width).toBeLessThanOrEqual(accountBox.x);
  expect(headerBox.height - tabBox.height).toBeLessThanOrEqual(1);
  expect(mainBox.y).toBe(0);
  expect(mainBox.y + mainBox.height).toBe(dockBox.y);
  expect(dockBox.y + dockBox.height).toBe(headerBox.y);
  expect(headerBox.y + headerBox.height).toBe(viewport.height);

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

test('navigation switches to a left side rail on wide and short landscape viewports without clipping or shrinking the map', async ({
  page
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(page.getByText('Finding position')).toBeHidden();

  const tabs = page.getByRole('tablist', { name: 'Screens' });
  const nav = page.getByRole('banner');
  const account = accountButton(page);
  const mapTab = page.getByRole('tab', { name: 'Map', exact: true });
  const gearTab = page.getByRole('tab', { name: 'Gear', exact: true });
  const tripsTab = page.getByRole('tab', { name: 'Past trips', exact: true });

  for (const [width, height] of [
    [1024, 768],
    [852, 300]
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(tabs).toHaveAttribute('aria-orientation', 'vertical');

    const navBox = await boxOf(nav);
    const mainBox = await boxOf(page.getByRole('main'));
    const dockBox = await boxOf(page.getByRole('contentinfo'));
    const mapBox = await boxOf(page.getByRole('region', { name: 'Map view' }));

    expect(navBox.x).toBe(0);
    expect(navBox.y).toBe(0);
    expect(navBox.height).toBe(height);
    expect(mainBox.x).toBe(navBox.x + navBox.width);
    expect(dockBox.x).toBe(navBox.x + navBox.width);
    expect(dockBox.y + dockBox.height).toBe(height);
    expect(mapBox.height).toBeGreaterThanOrEqual(120);

    const items = await Promise.all(
      [mapTab, gearTab, tripsTab, account].map(boxOf)
    );
    for (const [index, item] of items.entries()) {
      expect(item.width).toBeGreaterThanOrEqual(44);
      expect(item.height).toBeGreaterThanOrEqual(44);
      expect(item.y + item.height).toBeLessThanOrEqual(height);
      if (index > 0)
        expect(item.y).toBeGreaterThanOrEqual(
          items[index - 1].y + items[index - 1].height
        );
    }
    const overflow = await page.evaluate(() => ({
      x:
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
      y:
        document.documentElement.scrollHeight >
        document.documentElement.clientHeight
    }));
    expect(overflow).toEqual({ x: false, y: false });
    await expectAccessibleInBothThemes(page);
  }
});

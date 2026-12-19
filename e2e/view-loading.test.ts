import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { Manifest } from 'vite';
import { expect, test } from './fixtures';

const holdViews = async (page: Page) => {
  const manifest = JSON.parse(
    readFileSync('.svelte-kit/output/client/.vite/manifest.json', 'utf8')
  ) as Manifest;
  const views = Object.values(manifest).find((chunk) => chunk.name === 'views');
  assert.ok(views, 'Missing views bundle');
  const gate = Promise.withResolvers<boolean>();
  const requested = Promise.withResolvers<undefined>();
  const url = `**/${views.file}`;
  await page.route(url, async (route) => {
    requested.resolve(undefined);
    if (!(await gate.promise)) return route.abort('internetdisconnected');
    await route.continue();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  return {
    requested: requested.promise,
    fail: () => {
      gate.resolve(false);
    },
    restore: () => page.unroute(url),
    release: async () => {
      const response = page.waitForResponse(url);
      gate.resolve(true);
      await (await response).finished();
      await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      });
    }
  };
};

test('a late Gear download leaves Map selected and focused after a return to Map', async ({
  page
}) => {
  const views = await holdViews(page);
  const map = page.getByRole('tab', { name: 'Map', exact: true });
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await views.requested;
  await map.click();
  await map.focus();
  await views.release();
  await expect(map).toHaveAttribute('aria-selected', 'true');
  await expect(map).toBeFocused();
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeEnabled();
});

test('Past trips explains a pending download until the list is ready', async ({
  page
}) => {
  const views = await holdViews(page);
  await page.getByRole('tab', { name: 'Past trips' }).click();
  await views.requested;
  const main = page.getByRole('main');
  await expect(main.getByRole('status')).toContainText(/Loading past trips/i);
  await views.release();
  await expect(main.getByText('No past trips')).toBeVisible();
});

test('a dismissed Account load cannot reopen or move focus on completion', async ({
  page
}) => {
  const views = await holdViews(page);
  const account = page.getByRole('button', { name: 'Account' });
  await account.click();
  const dialog = page.getByRole('dialog', { name: 'Account' });
  await expect(dialog.getByRole('status')).toContainText(/Loading/);
  await page.keyboard.press('Escape');
  await expect(account).toBeFocused();
  await views.release();
  await expect(dialog).toBeHidden();
  await expect(account).toBeFocused();
});

test('Account explains a failed download and Retry opens it when delivery resumes', async ({
  page,
  context,
  providers
}) => {
  const views = await holdViews(page);
  const account = page.getByRole('button', { name: 'Account' });
  await account.click();
  await views.requested;
  providers.cutOff();
  await context.setOffline(true);
  views.fail();
  const dialog = page.getByRole('dialog', { name: 'Account' });
  await expect(dialog.getByRole('alert')).toContainText(/couldn't load/i);
  await context.setOffline(false);
  providers.serve();
  await views.restore();
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog).toContainText(/Cloud sync unavailable|Send code/);
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(account).toBeFocused();
});

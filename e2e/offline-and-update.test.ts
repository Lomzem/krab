import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import {
  controlled,
  expect,
  positionReady,
  test,
  toastOf,
  workerReady
} from './fixtures';
import { CURRENT_BUILD, PREVIOUS_BUILD } from './builds';
import { siteAt, type Site } from './static-host';

test.use({ serviceWorkers: 'allow' });

const sites: Site[] = [];

const openSite = (port: number) => {
  const site = siteAt(port);
  sites.push(site);
  return site;
};

test.afterEach(async () => {
  await Promise.all(sites.splice(0).map((site) => site.takeDown()));
});

const versionOf = (build: string) =>
  String(
    (
      JSON.parse(readFileSync(join(build, '_app', 'version.json'), 'utf8')) as {
        version: unknown;
      }
    ).version
  );

const servesVersion = async (page: Page, version: string) =>
  (await page.content()).includes(`"${version}"`);

const dropPot = async (page: Page) => {
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
};

const expectStoredPot = async (page: Page) => {
  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await expect(
    page.getByRole('main').getByRole('listitem').filter({ hasText: 'Pot 1' })
  ).toBeVisible();
};

const waitingWorker = (page: Page) =>
  page.evaluate(() =>
    navigator.serviceWorker
      .getRegistration()
      .then((registration) => registration?.waiting?.state ?? null)
  );

const watchInstall = (page: Page) =>
  page.evaluate(() =>
    navigator.serviceWorker.getRegistration().then((registration) => {
      if (!registration) return;
      registration.onupdatefound = () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.onstatechange = () => {
          document.documentElement.dataset.install = worker.state;
        };
      };
    })
  );

const installOutcome = (page: Page) =>
  page.evaluate(() => document.documentElement.dataset.install ?? null);

const storedBuilds = (page: Page) =>
  page.evaluate(() => caches.keys().then((keys) => keys.length));

const buildNames = (page: Page) =>
  page.evaluate(() => caches.keys().then((keys) => keys.join(' ')));

const fetchFrom = (page: Page, url: string) =>
  page.evaluate(
    (target) =>
      fetch(target, { mode: 'no-cors' }).then(
        () => 'fetched',
        () => 'failed'
      ),
    url
  );

const goOffline = async (context: BrowserContext, site: Site) => {
  await site.takeDown();
  await context.setOffline(true);
};

const launch = async (context: BrowserContext, site: Site) => {
  const page = await context.newPage();
  await page.goto(site.origin);
  return page;
};

const relaunchUntil = async (
  context: BrowserContext,
  site: Site,
  ready: (page: Page) => Promise<boolean>
) => {
  const relaunched = await launch(context, site);
  const done = await ready(relaunched);
  if (!done) await relaunched.close();
  return done;
};

const relaunchUntilServing = (
  context: BrowserContext,
  site: Site,
  version: string
) => relaunchUntil(context, site, (page) => servesVersion(page, version));

const relaunchUntilStored = (
  context: BrowserContext,
  site: Site,
  names: string
) =>
  relaunchUntil(
    context,
    site,
    async (page) => (await buildNames(page)) === names
  );

test('after one online load Krab opens offline and shows the stored trip on the map and in Gear', async ({
  context,
  page
}) => {
  const site = openSite(4174);
  await site.deploy(CURRENT_BUILD);
  await page.goto(site.origin);
  await dropPot(page);
  await workerReady(page);

  await goOffline(context, site);
  const offline = await launch(context, site);

  await offline.getByRole('tab', { name: 'Map', exact: true }).click();
  const map = offline.getByRole('region', { name: 'Map', exact: true });
  await expect(map.getByRole('region', { name: 'Map view' })).toBeVisible();
  await expect(map.getByRole('button', { name: /^Pot 1,/ })).toBeVisible();
  await expectStoredPot(offline);
});

test('a first visit without a position caches the map for its first use offline', async ({
  context,
  page,
  providers
}) => {
  const site = openSite(4183);
  await site.deploy(CURRENT_BUILD);
  await page.goto(site.origin);
  await expect(page.getByRole('button', { name: 'Browse map' })).toBeVisible();
  await workerReady(page);

  providers.cutOff();
  await goOffline(context, site);
  const offline = await launch(context, site);
  await dropPot(offline);

  await expect(offline.getByRole('button', { name: /^Pot 1,/ })).toBeVisible();
});

test('when a provider mark is unavailable during the first load, Krab still opens offline with the stored trip', async ({
  context,
  page
}) => {
  const site = openSite(4182);
  await site.deploy(CURRENT_BUILD, { '/icons/facebook.svg': '/missing' });
  await page.goto(site.origin);
  await dropPot(page);
  await workerReady(page);

  await goOffline(context, site);
  const offline = await launch(context, site);

  await expectStoredPot(offline);
});

test('a stalled icon body cannot block the first offline launch', async ({
  context,
  page
}) => {
  const site = openSite(4184);
  const icon = '/icons/facebook.svg';
  await site.deploy(CURRENT_BUILD, {}, icon);
  await page.goto(site.origin);
  await expect.poll(() => site.served()).toContain(icon);
  await expect.poll(() => controlled(page)).toBe(true);

  await goOffline(context, site);
  const offline = await launch(context, site);
  await expect(
    offline.getByRole('button', { name: 'Browse map' })
  ).toBeVisible();
});

const openAccount = async (page: Page) => {
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Account/ })
    .click();
  return page.getByRole('dialog', { name: 'Account' });
};

test('Account stays quiet during first install and retries a failed download without losing the trip', async ({
  context,
  page
}) => {
  const site = openSite(4185);
  await site.deploy(CURRENT_BUILD, {}, '/terms.txt');
  await page.goto(site.origin);
  await expect.poll(() => site.served()).toContain('/terms.txt');
  const account = await openAccount(page);
  const access = account.getByRole('status', { name: 'Offline access' });
  await expect(
    account.getByText(/Check existing session|Cloud sync unavailable/)
  ).toBeVisible();
  await expect(access).toHaveCount(0);
  const close = account.getByRole('button', { name: 'Close' });
  await close.click();
  await site.deploy(CURRENT_BUILD);
  await expect(toastOf(page)).toContainText('Retry in Account');
  await dropPot(page);
  await openAccount(page);
  await expect(access).toHaveText("Can't reopen offline");
  const retry = account.getByRole('button', { name: 'Retry', exact: true });
  await site.deploy(CURRENT_BUILD, {}, '/terms.txt');
  await retry.press('Enter');
  await expect.poll(() => site.served()).toContain('/terms.txt');
  await expect(access).toHaveText('Preparing offline access');
  await expect(retry).toBeDisabled();
  await site.deploy(CURRENT_BUILD);
  await expect(access).toHaveText("Can't reopen offline");
  await expect(retry).toBeFocused();
  await retry.press('Enter');
  await expect(access).toHaveText('Offline ready');
  await expect(access).toBeFocused();
  await close.click({ scroll: 'none' });
  await expect(account).toBeHidden();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');

  await goOffline(context, site);
  const offline = await launch(context, site);
  await expectStoredPot(offline);
});

test('a first install failure leaves Undo available for a recent drop', async ({
  page
}) => {
  const site = openSite(4187);
  await site.deploy(CURRENT_BUILD, {}, '/terms.txt');
  await page.goto(site.origin);
  await expect.poll(() => site.served()).toContain('/terms.txt');
  await dropPot(page);
  await site.deploy(CURRENT_BUILD);
  const account = await openAccount(page);
  await expect(account.getByText("Can't reopen offline")).toBeVisible();
  await account.getByRole('button', { name: 'Close' }).click();
  await toastOf(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 removed');
});

test('Account checks the controlling worker again even when another cache has a copy of the shell', async ({
  context,
  page
}) => {
  const site = openSite(4186);
  await site.deploy(CURRENT_BUILD);
  await page.goto(site.origin);
  await workerReady(page);
  await expect.poll(() => controlled(page)).toBe(true);
  const account = await openAccount(page);
  const access = account.getByRole('status', { name: 'Offline access' });
  await expect(
    account.getByText(/Check existing session|Cloud sync unavailable/)
  ).toBeVisible();
  await expect(access).toHaveCount(0);
  await account.getByRole('button', { name: 'Close' }).click();
  const removed = await page.evaluate(async () => {
    const [active] = await caches.keys();
    const other = await caches.open('krab-shell-stale');
    await other.add('/');
    return caches.delete(active);
  });
  expect(removed).toBe(true);
  await openAccount(page);
  await expect(access).toHaveText("Can't reopen offline");
  await account.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(access).toHaveText('Offline ready');
  await account
    .getByRole('button', { name: 'Close' })
    .click({ scroll: 'none' });
  await expect(account).toBeHidden();
  await openAccount(page);
  await expect(account).toBeVisible();
  await expect(access).toHaveCount(0);
  await goOffline(context, site);
  const offline = await launch(context, site);
  await expect(
    offline.getByRole('button', { name: 'Browse map' })
  ).toBeVisible();
});

const hashedFiles = (build: string) =>
  new Set(
    readdirSync(join(build, '_app', 'immutable'), { recursive: true })
      .map(String)
      .filter((path) => /\.[a-z0-9]+$/.test(path))
      .map((path) => `/_app/immutable/${path}`)
  );

const onlineOnly = () => {
  const manifest = JSON.parse(
    readFileSync('.svelte-kit/output/client/.vite/manifest.json', 'utf8')
  ) as Record<string, { file: string; name?: string }>;
  return new Set(
    Object.values(manifest)
      .filter(({ name }) => name === 'cloud-clerk' || name === 'cloud-convex')
      .map(({ file }) => `/${file}`)
  );
};

const withWorkerVersion = (build: string, version: string) => {
  const copy = mkdtempSync(join(tmpdir(), 'krab-next-'));
  cpSync(build, copy, { recursive: true });
  const worker = join(copy, 'service-worker.js');
  writeFileSync(
    worker,
    readFileSync(worker, 'utf8').replaceAll(versionOf(build), version)
  );
  return copy;
};

const installNext = async (page: Page, site: Site, build: string) => {
  await watchInstall(page);
  site.served();
  await site.deploy(build);
  await page.evaluate(() =>
    navigator.serviceWorker
      .getRegistration()
      .then((registration) => registration?.update())
  );
  await expect.poll(() => installOutcome(page)).toBe('installed');
  return site.served();
};

test('updates download only hashed files that changed, refresh the shell and static files, skip account services and keep one stored build', async ({
  context,
  page
}) => {
  const next = versionOf(CURRENT_BUILD);
  const site = openSite(4180);
  await site.deploy(PREVIOUS_BUILD);
  await page.goto(site.origin);
  await dropPot(page);
  await workerReady(page);

  const cloud = onlineOnly();
  expect(cloud.size).toBe(2);
  const before = hashedFiles(PREVIOUS_BUILD);
  const changed = [...hashedFiles(CURRENT_BUILD)].filter(
    (path) => !before.has(path) && !cloud.has(path)
  );
  const fromAToB = await installNext(page, site, CURRENT_BUILD);
  const hashedFromAToB = fromAToB.filter((path) =>
    path.startsWith('/_app/immutable/')
  );
  expect(hashedFromAToB.sort()).toEqual(changed.sort());
  expect(fromAToB).toContain('/');
  expect(fromAToB).toContain('/manifest.webmanifest');

  await page.close();
  await expect
    .poll(() => relaunchUntilStored(context, site, `krab-shell-${next}`), {
      timeout: 15_000
    })
    .toBe(true);
  const [second] = context.pages();
  expect(await servesVersion(second, next)).toBe(true);

  const third = withWorkerVersion(CURRENT_BUILD, 'next-worker');
  const fromBToC = await installNext(second, site, third);
  expect(
    fromBToC.filter((path) => path.startsWith('/_app/immutable/'))
  ).toEqual([]);
  expect(fromBToC).toContain('/');
  expect(fromBToC.some((path) => cloud.has(path))).toBe(false);

  await second.close();
  await expect
    .poll(() => relaunchUntilStored(context, site, 'krab-shell-next-worker'), {
      timeout: 15_000
    })
    .toBe(true);
  const [relaunched] = context.pages();
  await expectStoredPot(relaunched);
});

test('after one online load every screen and sheet opens offline', async ({
  context,
  page
}) => {
  const site = openSite(4181);
  await site.deploy(CURRENT_BUILD);
  await page.goto(site.origin);
  await dropPot(page);
  await workerReady(page);
  await expect.poll(() => controlled(page)).toBe(true);

  await goOffline(context, site);
  const offline = await launch(context, site);
  const dialog = offline.getByRole('dialog');
  const close = async () => {
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
  };

  const map = offline.getByRole('region', { name: 'Map', exact: true });
  await expect(map.getByRole('region', { name: 'Map view' })).toBeVisible();
  await map.getByRole('button', { name: /^Filter/ }).click();
  await expect(
    dialog.getByRole('heading', { name: 'Map filter' })
  ).toBeVisible();
  await close();
  await offline
    .getByRole('region', { name: 'Drop gear' })
    .getByRole('button', { name: /^Next drop/ })
    .click();
  await expect(dialog).toBeVisible();
  await close();

  await expectStoredPot(offline);
  await offline
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' })
    .first()
    .click();
  await expect(offline.getByRole('dialog', { name: /^Pot 1/ })).toBeVisible();
  await close();
  await offline.getByRole('button', { name: 'End trip' }).click();
  const ask = offline.getByRole('alertdialog');
  await expect(ask.getByRole('heading', { name: 'End trip?' })).toBeVisible();
  await ask.getByRole('button', { name: 'Keep trip going' }).click();
  await expect(ask).toBeHidden();

  await offline.getByRole('tab', { name: 'Past trips', exact: true }).click();
  await expect(
    offline.getByRole('heading', { name: 'Past trips', level: 1 })
  ).toBeVisible();
  await offline
    .getByRole('banner')
    .getByRole('button', { name: /^Account/ })
    .click();
  await expect(offline.getByRole('dialog', { name: 'Account' })).toBeVisible();
});

test('Krab leaves third-party requests to the network', async ({
  context,
  page
}) => {
  const site = openSite(4176);
  const thirdParty = openSite(4177);
  await site.deploy(CURRENT_BUILD);
  await thirdParty.deploy(CURRENT_BUILD);
  const tile = `${thirdParty.origin.replace('127.0.0.1', 'localhost')}icons/icon-192.png`;
  await page.goto(site.origin);
  await workerReady(page);
  await expect.poll(() => controlled(page)).toBe(true);
  expect(await fetchFrom(page, tile)).toBe('fetched');

  await thirdParty.takeDown();
  await goOffline(context, site);
  const offline = await launch(context, site);

  expect(await fetchFrom(offline, tile)).toBe('failed');
});

test('the test host answers a malformed path with 400 and keeps serving the app', async ({
  request
}) => {
  const site = openSite(4178);
  await site.deploy(CURRENT_BUILD);

  const malformed = await request.get(`${site.origin}%E0%A4%A`);
  expect(malformed.status()).toBe(400);
  const shell = await request.get(site.origin);
  expect(shell.status()).toBe(200);
});

test('a new build waits while Krab is open and takes over on the next launch', async ({
  context,
  page
}) => {
  const previous = versionOf(PREVIOUS_BUILD);
  const next = versionOf(CURRENT_BUILD);
  expect(next).not.toBe(previous);
  const site = openSite(4175);
  await site.deploy(PREVIOUS_BUILD);
  await page.goto(site.origin);
  await dropPot(page);
  await workerReady(page);

  await site.deploy(CURRENT_BUILD);
  await page.reload();
  await expect.poll(() => waitingWorker(page)).toBe('installed');
  expect(await servesVersion(page, previous)).toBe(true);
  const secondTab = await launch(context, site);
  expect(await servesVersion(secondTab, previous)).toBe(true);
  await expectStoredPot(page);

  await secondTab.close();
  await page.close();
  await expect.poll(() => relaunchUntilServing(context, site, next)).toBe(true);
  expect(context.pages()).toHaveLength(1);
  const [updated] = context.pages();
  await expectStoredPot(updated);
  expect(await storedBuilds(updated)).toBe(1);

  await goOffline(context, site);
  const offline = await launch(context, site);
  expect(await servesVersion(offline, next)).toBe(true);
  await expectStoredPot(offline);
});

test('an update whose shell redirects never installs, and the previous app still opens offline', async ({
  context,
  page
}) => {
  const previous = versionOf(PREVIOUS_BUILD);
  const site = openSite(4179);
  await site.deploy(PREVIOUS_BUILD);
  await page.goto(site.origin);
  await dropPot(page);
  await workerReady(page);
  await watchInstall(page);

  await site.deploy(CURRENT_BUILD, { '/': '/maintenance' });
  const secondTab = await launch(context, site);
  await expect
    .poll(() => installOutcome(page))
    .toMatch(/^(installed|redundant)$/);
  expect(await installOutcome(page)).toBe('redundant');

  await secondTab.close();
  await page.close();
  await goOffline(context, site);
  const offline = await launch(context, site);
  expect(await servesVersion(offline, previous)).toBe(true);
  await expectStoredPot(offline);
});

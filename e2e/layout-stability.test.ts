import { readFileSync } from 'node:fs';
import type { Page, Route } from '@playwright/test';
import { expect, holdStorage, releaseStorage, test, toastOf } from './fixtures';
import {
  layoutReport,
  observeLayout,
  permitLayout,
  resetLayout,
  revokeLayout,
  settleLayout,
  type LayoutReport
} from './layout-observer';

const VIEWPORTS = [
  { width: 393, height: 852 },
  { width: 320, height: 640 },
  { width: 852, height: 300 }
] as const;

const FONT = '**/_app/immutable/assets/inter-*.woff2';
const CONTROL = 'http://127.0.0.1:4173/layout-control';
const CONTROL_FONT = readFileSync(
  'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'
);
const TOAST = '[aria-label="Messages"]';

const pause = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const labels = (report: LayoutReport) =>
  report.shifts.map(({ label }) => label);

const steady = (report: LayoutReport, step: string) => {
  expect(report.shifts, step).toEqual([]);
  expect(report.unexpectedShiftPx, step).toBe(0);
  expect(report.focusLosses, step).toEqual([]);
  if (report.nativeCLS !== 'unsupported')
    expect(report.nativeCLS, `${step} ${report.clsSources.join(' | ')}`).toBe(
      0
    );
};

const boot = async (page: Page) => {
  await observeLayout(page);
  await page.addInitScript(() => {
    localStorage.setItem('krab.location-explained', 'yes');
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await expect(page.getByText('Finding position')).toBeHidden();
};

const control = async (page: Page, body: string) => {
  await page.route(CONTROL, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head><style>body{margin:0;font:16px sans-serif}p{margin:0}</style></head><body>${body}</body></html>`
    })
  );
  await observeLayout(page);
  await page.goto(CONTROL);
  await page.waitForFunction(() => performance.now() > 1000);
  await settleLayout(page);
};

const insertSpacer = () => {
  const spacer = document.createElement('div');
  spacer.style.height = '1px';
  document.getElementById('target')?.before(spacer);
};

const insertBanner = () => {
  const banner = document.createElement('p');
  banner.textContent = 'Banner';
  banner.style.height = '48px';
  document.querySelector('main')?.prepend(banner);
};

const growStatus = () => {
  const grow = document.getElementById('grow');
  if (grow) grow.textContent = 'A much longer status';
};

const addControlFont = () => {
  const style = document.createElement('style');
  style.textContent =
    '@font-face{font-family:Control;font-display:swap;src:url(/layout-control.woff2) format("woff2")}';
  document.head.append(style);
};

const fontsLoaded = () =>
  document.fonts.load('24px Control').then(() => undefined);

const withPermit = async (page: Page, act: () => Promise<void>) => {
  await permitLayout(page, 'toast', TOAST);
  await act();
  const report = await layoutReport(page);
  await revokeLayout(page, 'toast');
  return report;
};

test('the observer catches a 1 px spacer inserted above a tracked line', async ({
  page
}) => {
  await control(page, '<p>Header</p><p id="target">Target line</p>');
  await page.evaluate(insertSpacer);
  const report = await layoutReport(page);
  expect(report.unexpectedShiftPx).toBeCloseTo(1, 4);
  expect(labels(report)).toContain('p "Target line"');
});

test('the observer catches a banner inserted above a tracked line', async ({
  page
}) => {
  await control(page, '<main><p>Target line</p></main>');
  await page.evaluate(insertBanner);
  const report = await layoutReport(page);
  expect(report.unexpectedShiftPx).toBeCloseTo(48, 4);
  expect(labels(report)).toContain('p "Target line"');
  if (report.nativeCLS !== 'unsupported')
    expect(report.nativeCLS).toBeGreaterThan(0);
});

test('the observer catches a text-width jump that moves its neighbour', async ({
  page
}) => {
  await control(
    page,
    '<p style="text-align:center"><span id="grow">Ok</span> <button>Neighbour</button></p>'
  );
  await page.evaluate(growStatus);
  const report = await layoutReport(page);
  expect(report.unexpectedShiftPx).toBeGreaterThan(0);
  expect(labels(report)).toContain('button "Neighbour"');
  expect(labels(report)).not.toContain('span#text "A much longer status"');
});

test('the observer catches a late font swap without optional display', async ({
  page
}) => {
  const { promise: held, resolve: release } =
    Promise.withResolvers<undefined>();
  await page.route('**/layout-control.woff2', async (route) => {
    await held;
    await route.fulfill({ contentType: 'font/woff2', body: CONTROL_FONT });
  });
  await control(
    page,
    '<p style="font-family:Control,monospace;font-size:24px"><span>Wide fallback text</span> <button>Neighbour</button></p>'
  );
  await page.evaluate(addControlFont);
  await settleLayout(page);
  release(undefined);
  await page.evaluate(fontsLoaded);
  const report = await layoutReport(page);
  expect(report.unexpectedShiftPx).toBeGreaterThan(0);
  expect(labels(report)).toContain('button "Neighbour"');
  if (report.nativeCLS !== 'unsupported')
    expect(report.nativeCLS).toBeGreaterThan(0);
});

for (const viewport of VIEWPORTS) {
  const size = `${String(viewport.width)}x${String(viewport.height)}`;

  test(`at ${size} a cold boot paints Inter without shifting`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    await boot(page);
    const report = await layoutReport(page);
    expect(report.interLoaded).toBe(true);
    expect(report.interRendered).toBe(true);
    await expect(page.getByRole('button', { name: 'Drop pot' })).toHaveCSS(
      'font-family',
      /^"?Inter Variable Web"?,/
    );
    steady(report, 'cold boot');
  });

  for (const [name, delay] of [
    ['a 1,200 ms font', 1200],
    ['a blocked font', null]
  ] as const)
    test(`at ${size} a cold boot with ${name} keeps the fallback without shifting`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      let requests = 0;
      const answer = async (route: Route) => {
        requests += 1;
        if (delay === null) return route.abort('blockedbyclient');
        await pause(delay);
        return route.continue();
      };
      await page.route(FONT, answer);
      await boot(page);
      await expect.poll(() => requests).toBeGreaterThan(0);
      await page.waitForTimeout((delay ?? 0) + 300);
      const report = await layoutReport(page);
      expect(report.interRendered).toBe(false);
      steady(report, name);
    });

  test(`at ${size} tab switches and lazy sheets keep everything in place`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    await boot(page);
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText('Pot 1 dropped');
    await resetLayout(page);
    const tab = (label: string) =>
      page.getByRole('tab', { name: label, exact: true });

    for (const [label, ready] of [
      ['Gear', page.getByRole('button', { name: 'End trip' })],
      ['Past trips', page.getByRole('heading', { name: 'Past trips' })],
      ['Map', page.getByRole('button', { name: 'Drop pot' })]
    ] as const) {
      const report = await withPermit(page, async () => {
        await tab(label).click();
        await expect(ready).toBeVisible();
      });
      steady(report, `switch to ${label}`);
      await resetLayout(page);
    }

    const sheets = [
      {
        name: 'Account',
        tab: 'Map',
        opener: page.getByRole('button', { name: /^Account/ }),
        sheet: page.getByRole('dialog', { name: 'Account' })
      },
      {
        name: 'Filter',
        tab: 'Map',
        opener: page.getByRole('button', { name: /^Filter/ }),
        sheet: page.getByRole('dialog')
      },
      {
        name: 'End trip',
        tab: 'Gear',
        opener: page.getByRole('button', { name: 'End trip' }),
        sheet: page.getByRole('alertdialog', { name: 'End trip?' })
      }
    ];
    for (const { name, tab: from, opener, sheet } of sheets) {
      steady(
        await withPermit(page, () => tab(from).click()),
        `switch to ${from}`
      );
      await resetLayout(page);
      await opener.click();
      await expect(sheet).toBeVisible();
      steady(await layoutReport(page), `open ${name}`);
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      steady(await layoutReport(page), `close ${name}`);
      await resetLayout(page);
    }
  });

  test(`at ${size} a slow drop and a slow gear save keep everything in place`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    await boot(page);
    await resetLayout(page);
    await holdStorage(page);
    const drop = page.getByRole('button', { name: 'Drop pot' });
    await drop.click();
    await expect(
      page.getByRole('heading', { name: 'Saving drop' })
    ).toBeVisible();
    steady(await layoutReport(page), 'drop saving');
    await resetLayout(page);
    const saved = await withPermit(page, async () => {
      await releaseStorage(page);
      await expect(toastOf(page)).toContainText('Pot 1 dropped');
      await expect(drop).toBeFocused();
    });
    steady(saved, 'drop saved');

    await page.getByRole('tab', { name: 'Gear', exact: true }).click();
    await page
      .getByRole('main')
      .getByRole('button')
      .filter({ hasText: 'Pot 1' })
      .click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Label').fill('Red float');
    await resetLayout(page);
    await holdStorage(page);
    const save = sheet.getByRole('button', { name: 'Save', exact: true });
    const ready = await save.boundingBox();
    await save.click();
    await expect(save.getByText('Saving…')).toBeVisible();
    await expect(save).toBeFocused();
    expect(await save.boundingBox()).toEqual(ready);
    steady(await layoutReport(page), 'gear saving');
    await releaseStorage(page);
    await expect(sheet).toBeHidden();
  });
}

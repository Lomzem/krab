import { readFileSync } from 'node:fs';
import type {
  BrowserContext,
  Page,
  Route,
  WebSocketRoute
} from '@playwright/test';
import {
  CONVEX_ORIGIN,
  createConvexRelay,
  type RelayUser
} from './convex-relay';
import {
  expect,
  holdStorage,
  positionReady,
  releaseStorage,
  test,
  toastOf
} from './fixtures';
import { MADE_UP_SEA } from '../playwright.config';
import { deliverFix, holdFixes, letFixAge } from './held-geolocation';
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
  await positionReady(page);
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

const HOST_USER: RelayUser = {
  userId: 'user_host',
  email: 'host@example.com',
  code: '111111'
};
const CREW_USER: RelayUser = {
  userId: 'user_crew',
  email: 'crew@example.com',
  code: '222222'
};

test('the observer catches a remote WebSocket shift arriving 100 ms after a local click', async ({
  page
}) => {
  let socket: WebSocketRoute | null = null;
  await page.routeWebSocket('ws://127.0.0.1:4173/layout-control-ws', (ws) => {
    socket = ws;
  });
  await control(
    page,
    '<button id="tap" type="button">Tap me</button><p id="target">Target line</p><script>const ws = new WebSocket("ws://127.0.0.1:4173/layout-control-ws"); ws.onmessage = () => { const row = document.createElement("div"); row.style.height = "24px"; document.getElementById("target")?.before(row); };</script>'
  );
  await expect.poll(() => socket !== null).toBe(true);
  await page.locator('#tap').click();
  await pause(100);
  (socket as WebSocketRoute | null)?.send('remote-shift');
  await expect
    .poll(async () => (await layoutReport(page)).unexpectedShiftPx)
    .toBeGreaterThanOrEqual(24);
  const report = await layoutReport(page);
  expect(report.unexpectedShiftPx).toBeCloseTo(24, 4);
  expect(labels(report)).toContain('p "Target line"');
});

for (const viewport of VIEWPORTS) {
  const size = `${String(viewport.width)}x${String(viewport.height)}`;

  test(`at ${size} a cold boot paints Inter without shifting`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error.message);
    });
    await boot(page);
    const report = await layoutReport(page);
    expect(report.interLoaded).toBe(true);
    expect(report.interRendered).toBe(true);
    expect(pageErrors).toEqual([]);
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
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => {
        pageErrors.push(error.message);
      });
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
      expect(pageErrors).toEqual([]);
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

  test(`at ${size} a fix going stale while on Gear causes zero layout shift`, async ({
    page
  }) => {
    const start = new Date('2031-03-04T05:00:00Z');
    const away = { ...MADE_UP_SEA, latitude: MADE_UP_SEA.latitude + 0.001 };

    await page.setViewportSize(viewport);
    await observeLayout(page);
    await holdFixes(page);
    await letFixAge(page);
    await page.addInitScript(() => {
      localStorage.setItem('krab.location-explained', 'yes');
    });
    await page.clock.install({ time: start });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Drop pot' })).toBeVisible();
    await deliverFix(page, MADE_UP_SEA);
    await positionReady(page);
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText('Pot 1 dropped');
    await page.clock.fastForward(8500);
    await expect(toastOf(page)).toBeHidden();

    await deliverFix(page, away);
    await page.getByRole('tab', { name: 'Gear', exact: true }).click();
    const row = page
      .getByRole('main')
      .getByRole('button')
      .filter({ hasText: 'Pot 1' });
    await expect(row).toContainText('ft');
    await settleLayout(page);
    await resetLayout(page);

    await page.clock.fastForward(5001);
    await expect(row).not.toContainText('ft');
    await expect(page.getByText('Finding position')).toHaveCount(0);
    await settleLayout(page);
    steady(await layoutReport(page), 'fix goes stale on Gear');
  });
}

const seedSharedSession = async (
  relay: ReturnType<typeof createConvexRelay>
) => {
  const sessionId = 'sess_layout';
  const created = await relay.runMutation<{
    kind: string;
    snapshot?: { session: { inviteCode: string } };
  }>(HOST_USER.userId, 'shared:createSession', {
    opId: 'op_seed_create',
    sessionId,
    displayName: 'Skipper A'
  });
  const code = created.snapshot?.session.inviteCode ?? '';
  await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
    sessionId,
    membershipGen: 1,
    ops: [
      {
        opId: 'op_seed_pot_1',
        op: {
          type: 'placeDrop',
          dropId: 'drop_1',
          gearId: 'gear_1',
          kind: 'pot',
          placedAt: Date.now() - 60_000,
          position: { lat: -47.1234, lon: -128.6543, accuracyM: 6 },
          noPosition: null,
          label: 'North buoy',
          bait: 'Chicken',
          depthFt: 45,
          notes: 'Initial note'
        }
      },
      {
        opId: 'op_seed_pot_2',
        op: {
          type: 'placeDrop',
          dropId: 'drop_2',
          gearId: 'gear_2',
          kind: 'pot',
          placedAt: Date.now() - 30_000,
          position: { lat: -47.1244, lon: -128.6553, accuracyM: 6 },
          noPosition: null,
          label: 'South buoy',
          bait: 'Squid',
          depthFt: 55,
          notes: ''
        }
      }
    ]
  });
  return { sessionId, code };
};

const runCrewRemoteStability = async (
  viewport: (typeof VIEWPORTS)[number],
  context: BrowserContext,
  page: Page
) => {
  await page.setViewportSize(viewport);
  const relay = createConvexRelay();
  const { sessionId, code } = await seedSharedSession(relay);
  await relay.attachContext(context, [CREW_USER], {
    initialSignedIn: CREW_USER.userId,
    routeTiles: false
  });

  await observeLayout(page);
  await page.addInitScript(() => {
    localStorage.setItem('krab.location-explained', 'yes');
  });
  await page.goto(`/?join=${code}`);
  const joinSheet = page.getByRole('dialog', { name: 'Join trip' });
  await expect(joinSheet).toBeVisible();
  await joinSheet.getByRole('button', { name: 'Join trip' }).click();
  await expect(joinSheet).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Crew 2, live' })
  ).toBeVisible();

  await resetLayout(page);
  const mapReport = await withPermit(page, async () => {
    await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
      sessionId,
      membershipGen: 1,
      ops: [
        {
          opId: 'op_remote_map_drop',
          op: {
            type: 'placeDrop',
            dropId: 'drop_3',
            gearId: 'gear_3',
            kind: 'pot',
            placedAt: Date.now(),
            position: { lat: -47.1254, lon: -128.6563, accuracyM: 6 },
            noPosition: null,
            label: 'East buoy',
            bait: 'Herring',
            depthFt: 70,
            notes: ''
          }
        }
      ]
    });
    await settleLayout(page);
  });
  steady(mapReport, 'remote drop on Map');

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await expect(page.getByRole('main')).toContainText('Pot 3');
  await resetLayout(page);
  const sameHeightReport = await withPermit(page, async () => {
    await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
      sessionId,
      membershipGen: 1,
      ops: [
        {
          opId: 'op_remote_same_height_edit',
          op: {
            type: 'editDrop',
            dropId: 'drop_1',
            patch: { bait: 'Herring', depthFt: 50 },
            baseFieldRevs: { bait: 0, depthFt: 0 }
          }
        }
      ]
    });
    await expect(page.getByRole('main')).toContainText('Herring · 50 ft');
    await settleLayout(page);
  });
  steady(sameHeightReport, 'remote same-height edit on Gear');

  const pot1Row = page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' })
    .first();
  await pot1Row.focus();
  await expect(pot1Row).toBeFocused();
  const chromeBoxes = async () => {
    const targets = [
      page.getByRole('heading', { name: 'Gear', exact: true }),
      page.getByRole('button', { name: /^Crew 2/ }),
      page.getByRole('tablist', { name: 'Screens' }),
      page.getByRole('button', { name: /^Account/ })
    ];
    return Promise.all(targets.map((locator) => locator.boundingBox()));
  };
  const chromeBefore = await chromeBoxes();
  await resetLayout(page);
  const insertReport = await withPermit(page, async () => {
    await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
      sessionId,
      membershipGen: 1,
      ops: [
        {
          opId: 'op_remote_gear_drop',
          op: {
            type: 'placeDrop',
            dropId: 'drop_4',
            gearId: 'gear_4',
            kind: 'net',
            placedAt: Date.now(),
            position: { lat: -47.1264, lon: -128.6573, accuracyM: 6 },
            noPosition: null,
            label: 'West point',
            bait: 'Mackerel',
            depthFt: 80,
            notes: 'Line one\nLine two\nLine three'
          }
        },
        {
          opId: 'op_remote_roster_add',
          op: {
            type: 'upsertRosterGear',
            gearId: 'gear_roster_1',
            code: 'Z1',
            kind: 'pot'
          }
        }
      ]
    });
    await expect(page.getByRole('main')).toContainText('Net 1');
    await expect(page.getByRole('main')).toContainText('Z1');
    await expect(
      page.getByRole('button', { name: 'Show updates' })
    ).toHaveCount(0);
    await settleLayout(page);
  });
  expect(
    insertReport.focusLosses,
    'live remote inserts preserve focus'
  ).toEqual([]);
  await expect(pot1Row).toBeFocused();
  const chromeAfter = await chromeBoxes();
  expect(chromeAfter, 'fixed chrome stays steady on live inserts').toEqual(
    chromeBefore
  );
  const chromeShifts = insertReport.shifts.filter(({ label }) =>
    /^(h1|button "Crew 2|button\[tab\]|button "Account)/.test(label)
  );
  expect(chromeShifts, 'no tracked shifts on fixed chrome').toEqual([]);

  const available = page.getByRole('button', { name: /Z1.*Prepare/ });
  await available.evaluate((row) => {
    row.scrollIntoView({ block: 'start' });
  });
  await expect(available).toBeInViewport({ ratio: 1 });
  const northUp = page.getByText('North up', { exact: true });
  await expect(northUp).toBeInViewport({ ratio: 1 });
  expect(
    await northUp.evaluate((label) => label.getBoundingClientRect().bottom),
    'North up stays above the scrolled Prepare row'
  ).toBeLessThanOrEqual(
    await available.evaluate((row) => row.getBoundingClientRect().top)
  );

  await page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' })
    .first()
    .click();
  const gearSheet = page.getByRole('dialog');
  await expect(gearSheet).toBeVisible();
  const notesField = gearSheet.getByLabel('Notes');
  await notesField.scrollIntoViewIfNeeded();
  await notesField.fill('Crew typed note');
  await resetLayout(page);
  const dirtyEditReport = await withPermit(page, async () => {
    await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
      sessionId,
      membershipGen: 1,
      ops: [
        {
          opId: 'op_remote_edit_1',
          op: {
            type: 'editDrop',
            dropId: 'drop_1',
            patch: { notes: 'Host updated\nmultiline\nnotes' },
            baseFieldRevs: { notes: 0 }
          }
        }
      ]
    });
    await expect(gearSheet).toContainText('Updated by crew');
    await settleLayout(page);
  });
  steady(dirtyEditReport, 'remote edit on open dirty GearSheet');

  await resetLayout(page);
  const dirtyDeleteReport = await withPermit(page, async () => {
    await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
      sessionId,
      membershipGen: 1,
      ops: [
        {
          opId: 'op_remote_del_1',
          op: { type: 'deleteDrop', dropId: 'drop_1' }
        }
      ]
    });
    await expect(gearSheet.getByRole('alert')).toContainText('Removed by crew');
    await settleLayout(page);
  });
  steady(dirtyDeleteReport, 'remote delete on open dirty GearSheet');
  await gearSheet
    .getByRole('alert')
    .getByRole('button', { name: 'Close' })
    .click();
  await expect(gearSheet).toBeHidden();

  await page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 2' })
    .first()
    .click();
  await expect(gearSheet).toBeVisible();
  await resetLayout(page);
  const cleanCollectReport = await withPermit(page, async () => {
    await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
      sessionId,
      membershipGen: 1,
      ops: [
        {
          opId: 'op_remote_collect_2',
          op: {
            type: 'collectDrop',
            dropId: 'drop_2',
            at: Date.now()
          }
        }
      ]
    });
    await expect(gearSheet).toContainText('Updated by crew');
    await settleLayout(page);
  });
  steady(cleanCollectReport, 'remote collect on open clean GearSheet');
  await page.keyboard.press('Escape');
  await expect(gearSheet).toBeHidden();

  await page.getByRole('button', { name: /^Z1\b/ }).first().click();
  const nextSheet = page.getByRole('dialog', { name: 'Z1' });
  await expect(nextSheet).toBeVisible();
  await resetLayout(page);
  const nextDropReport = await withPermit(page, async () => {
    await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
      sessionId,
      membershipGen: 1,
      ops: [
        {
          opId: 'op_remote_next_drop',
          op: {
            type: 'placeDrop',
            dropId: 'drop_5',
            gearId: 'gear_5',
            kind: 'pot',
            placedAt: Date.now(),
            position: { lat: -47.1274, lon: -128.6583, accuracyM: 6 },
            noPosition: null,
            label: 'Deep drop',
            bait: 'Salmon',
            depthFt: 120,
            notes: ''
          }
        }
      ]
    });
    await settleLayout(page);
  });
  steady(nextDropReport, 'remote drop on open NextDropSheet');
  await page.keyboard.press('Escape');
  await expect(nextSheet).toBeHidden();

  await page.getByRole('button', { name: /^Crew \d+/ }).click();
  const crewSheet = page.getByRole('dialog', { name: 'Crew' });
  await expect(crewSheet).toBeVisible();
  await resetLayout(page);
  const crewReport = await withPermit(page, async () => {
    await relay.runMutation(HOST_USER.userId, 'shared:updateDisplayName', {
      sessionId,
      displayName: 'Captain A'
    });
    await relay.runMutation(HOST_USER.userId, 'shared:rotateInvite', {
      sessionId
    });
    await expect(crewSheet).toContainText('Captain A');
    await settleLayout(page);
  });
  steady(crewReport, 'remote member and invite update on open CrewSheet');
  await page.keyboard.press('Escape');
  await expect(crewSheet).toBeHidden();

  await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
    sessionId,
    membershipGen: 1,
    ops: [
      {
        opId: 'op_remote_roster_rm',
        op: { type: 'removeRosterGear', gearId: 'gear_roster_1' }
      }
    ]
  });
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Crew \d+/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await resetLayout(page);
  const endTripReport = await withPermit(page, async () => {
    await relay.runMutation(HOST_USER.userId, 'shared:endSession', {
      sessionId,
      opId: 'op_remote_end',
      endedAt: Date.now()
    });
    await expect(page.getByRole('button', { name: /^Crew \d+/ })).toHaveCount(
      0
    );
    await settleLayout(page);
  });
  steady(endTripReport, 'remote endSession on Map');
};

const runHostEndTripStability = async (
  viewport: (typeof VIEWPORTS)[number],
  context: BrowserContext,
  page: Page
) => {
  await page.setViewportSize(viewport);
  const relay = createConvexRelay();
  const { sessionId, code } = await seedSharedSession(relay);
  await relay.runMutation(CREW_USER.userId, 'shared:joinSession', {
    code,
    displayName: 'Crew B'
  });
  await relay.attachContext(context, [HOST_USER], {
    initialSignedIn: HOST_USER.userId,
    routeTiles: false
  });

  await observeLayout(page);
  await page.addInitScript(() => {
    localStorage.setItem('krab.location-explained', 'yes');
  });
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: 'Crew 2, live' })
  ).toBeVisible();

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await page.getByRole('button', { name: 'End trip' }).click();
  const endSheet = page.getByRole('alertdialog', { name: 'End trip?' });
  await expect(endSheet).toBeVisible();
  await resetLayout(page);

  const endReport = await withPermit(page, async () => {
    await relay.runMutation(CREW_USER.userId, 'shared:applyOps', {
      sessionId,
      membershipGen: 1,
      ops: [
        {
          opId: 'op_crew_end_drop',
          op: {
            type: 'placeDrop',
            dropId: 'drop_end_3',
            gearId: 'gear_end_3',
            kind: 'pot',
            placedAt: Date.now(),
            position: { lat: -47.1284, lon: -128.6593, accuracyM: 6 },
            noPosition: null,
            label: 'Late buoy',
            bait: 'Squid',
            depthFt: 50,
            notes: ''
          }
        }
      ]
    });
    await settleLayout(page);
  });
  steady(endReport, 'remote drop on open EndTripSheet');
};

const runScrolledListAnchoring = async (
  viewport: (typeof VIEWPORTS)[number],
  context: BrowserContext,
  page: Page
) => {
  await page.setViewportSize(viewport);
  const relay = createConvexRelay();
  const { sessionId, code } = await seedSharedSession(relay);
  const rosterOps = Array.from({ length: 16 }, (_, index) => {
    const label = `M${String(index + 1).padStart(2, '0')}`;
    return {
      opId: `op_seed_roster_${label}`,
      op: {
        type: 'upsertRosterGear' as const,
        gearId: `gear_${label}`,
        code: label,
        kind: 'pot' as const
      }
    };
  });
  await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
    sessionId,
    membershipGen: 1,
    ops: rosterOps
  });
  await relay.attachContext(context, [CREW_USER], {
    initialSignedIn: CREW_USER.userId,
    routeTiles: false
  });

  await observeLayout(page);
  await page.addInitScript(() => {
    localStorage.setItem('krab.location-explained', 'yes');
  });
  await page.goto(`/?join=${code}`);
  const joinSheet = page.getByRole('dialog', { name: 'Join trip' });
  await expect(joinSheet).toBeVisible();
  await joinSheet.getByRole('button', { name: 'Join trip' }).click();
  await expect(joinSheet).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Crew 2, live' })
  ).toBeVisible();

  await page.getByRole('tab', { name: 'Gear', exact: true }).click();
  await expect(page.getByRole('main')).toContainText('M16');

  const beforeAnchor = await page.evaluate(() => {
    const main = document.querySelector('main');
    if (!main) return null;
    main.scrollTop = 260;
    const bounds = main.getBoundingClientRect();
    for (const row of main.querySelectorAll<HTMLElement>('li')) {
      const rect = row.getBoundingClientRect();
      if (rect.top >= bounds.top && rect.bottom <= bounds.bottom) {
        const button = row.querySelector<HTMLElement>('[data-roster-code]');
        const codeText = button?.dataset.rosterCode ?? null;
        if (codeText) {
          return {
            code: codeText,
            top: rect.top,
            scrollTop: main.scrollTop
          };
        }
      }
    }
    return null;
  });
  expect(beforeAnchor).not.toBeNull();
  const anchorCode = beforeAnchor?.code ?? '';
  const anchorTop = beforeAnchor?.top ?? 0;
  const scrollBefore = beforeAnchor?.scrollTop ?? 0;
  expect(scrollBefore).toBeGreaterThan(0);

  await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
    sessionId,
    membershipGen: 1,
    ops: ['A01', 'A02', 'A03', 'A04'].map((label) => ({
      opId: `op_remote_above_${label}`,
      op: {
        type: 'upsertRosterGear' as const,
        gearId: `gear_${label}`,
        code: label,
        kind: 'pot' as const
      }
    }))
  });
  await expect(page.getByRole('main')).toContainText('A04');
  await settleLayout(page);

  const afterAnchor = await page.evaluate((targetCode) => {
    const main = document.querySelector('main');
    const button = main?.querySelector<HTMLElement>(
      `[data-roster-code="${CSS.escape(targetCode)}"]`
    );
    const row = button?.closest('li');
    if (!main || !row) return null;
    return {
      top: row.getBoundingClientRect().top,
      scrollTop: main.scrollTop
    };
  }, anchorCode);
  expect(afterAnchor).not.toBeNull();
  expect(
    Math.abs((afterAnchor?.top ?? 0) - anchorTop),
    'scrolled anchor row viewport y stays within 1 px'
  ).toBeLessThanOrEqual(1);
  expect(afterAnchor?.scrollTop ?? 0).toBeGreaterThan(scrollBefore + 100);

  const beforeRemoteRename = await page.evaluate(() => {
    const main = document.querySelector('main');
    if (!main) return null;
    const bounds = main.getBoundingClientRect();
    const visible: { code: string; top: number }[] = [];
    for (const row of main.querySelectorAll<HTMLElement>('li')) {
      const rect = row.getBoundingClientRect();
      if (rect.top >= bounds.top && rect.bottom <= bounds.bottom) {
        const codeText =
          row.querySelector<HTMLElement>('[data-roster-code]')?.dataset
            .rosterCode ?? null;
        if (codeText) visible.push({ code: codeText, top: rect.top });
      }
    }
    if (visible.length < 2) return null;
    return {
      topRow: visible[0],
      neighbor: visible[1],
      scrollTop: main.scrollTop
    };
  });
  expect(beforeRemoteRename).not.toBeNull();
  const renamedCode = beforeRemoteRename?.topRow.code ?? '';
  const neighborCode = beforeRemoteRename?.neighbor.code ?? '';
  const neighborTop = beforeRemoteRename?.neighbor.top ?? 0;
  const scrollBeforeRename = beforeRemoteRename?.scrollTop ?? 0;

  await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
    sessionId,
    membershipGen: 1,
    ops: [
      {
        opId: 'op_remote_rename_top_row',
        op: {
          type: 'renameRosterGear',
          gearId: `gear_${renamedCode}`,
          code: 'Z99',
          kind: 'pot'
        }
      }
    ]
  });
  await expect(page.getByRole('main')).toContainText('Z99');
  await settleLayout(page);

  const afterRemoteRename = await page.evaluate((targetCode) => {
    const main = document.querySelector('main');
    const button = main?.querySelector<HTMLElement>(
      `[data-roster-code="${CSS.escape(targetCode)}"]`
    );
    const row = button?.closest('li');
    if (!main || !row) return null;
    return {
      top: row.getBoundingClientRect().top,
      scrollTop: main.scrollTop
    };
  }, neighborCode);
  expect(afterRemoteRename).not.toBeNull();
  expect(
    Math.abs((afterRemoteRename?.top ?? 0) - neighborTop),
    'remote rename of topmost visible row keeps stationary neighbor anchored within 1 px'
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs((afterRemoteRename?.scrollTop ?? 0) - scrollBeforeRename),
    'viewport does not jump to the renamed row at the end of the list'
  ).toBeLessThanOrEqual(120);

  await page.evaluate(() => {
    const main = document.querySelector('main');
    if (main) main.scrollTop = 0;
  });
  const m01Row = page
    .getByRole('list', { name: 'My gear' })
    .getByRole('button', { name: /^A01\b/ });
  await expect(m01Row).toBeVisible();
  const boxBeforeHold = await m01Row.boundingBox();
  expect(boxBeforeHold).not.toBeNull();
  await page.mouse.move(
    (boxBeforeHold?.x ?? 0) + (boxBeforeHold?.width ?? 0) / 2,
    (boxBeforeHold?.y ?? 0) + (boxBeforeHold?.height ?? 0) / 2
  );
  await page.mouse.down();
  await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
    sessionId,
    membershipGen: 1,
    ops: [
      {
        opId: 'op_remote_during_hold',
        op: {
          type: 'upsertRosterGear',
          gearId: 'gear_A00',
          code: 'A00',
          kind: 'pot'
        }
      }
    ]
  });
  await pause(1350);
  await expect(page.getByRole('main')).not.toContainText('A00');
  const boxDuringHold = await m01Row.boundingBox();
  expect(boxDuringHold?.y).toBe(boxBeforeHold?.y);
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await expect(page.getByRole('main')).toContainText('A00');
};

test.describe('multiplayer remote layout stability', () => {
  test.skip(
    process.env.PUBLIC_CONVEX_URL !== CONVEX_ORIGIN,
    'Requires a build with fictional account services'
  );

  for (const viewport of VIEWPORTS) {
    const size = `${String(viewport.width)}x${String(viewport.height)}`;

    test(`at ${size} live remote ops keep Map, Gear, GearSheet, NextDropSheet, CrewSheet, and EndTripSheet steady`, ({
      context,
      page
    }) => runCrewRemoteStability(viewport, context, page));

    test(`at ${size} remote drops keep open EndTripSheet buttons steady for Host`, ({
      context,
      page
    }) => runHostEndTripStability(viewport, context, page));
  }

  test('scrolled Gear list anchors the surviving visible row within 1 px and holds remote inserts while a pointer presses a row', ({
    context,
    page
  }) => runScrolledListAnchoring(VIEWPORTS[0], context, page));
});

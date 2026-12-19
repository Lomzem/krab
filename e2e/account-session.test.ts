import type { BrowserContext, Page, Route } from '@playwright/test';
import {
  expect,
  positionReady,
  test as base,
  toastOf,
  workerReady
} from './fixtures';

type SessionConflict = 'none' | 'matching-id' | 'missing-id' | 'unresolved';
type Google = { completed?: Promise<undefined> };

const email = 'crew@example.com';
const code = '123456';
const clerk = 'fictional-crew-42.clerk.accounts.dev';
const convex = 'https://fictional-crew-42.convex.cloud';
const provider = 'https://provider.example/authorize';
const browserId = 'db_crew';

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

const crewSession = () => {
  const iat = Math.floor(Date.now() / 1000);
  const id = 'sess_crew';
  const sub = 'user_crew';
  const header = encode({ alg: 'RS256', typ: 'JWT' });
  const claims = encode({
    iat,
    exp: iat + 600,
    sid: id,
    sub,
    iss: 'https://' + clerk
  });
  return {
    object: 'session',
    id,
    status: 'active',
    last_active_token: {
      object: 'token',
      jwt: header + '.' + claims + '.fictional'
    },
    user: {
      id: sub,
      object: 'user',
      primary_email_address_id: 'idn_crew',
      email_addresses: [
        { id: 'idn_crew', object: 'email_address', email_address: email }
      ]
    }
  };
};

const serveAccount = async (
  context: BrowserContext,
  initialConflict: SessionConflict,
  google: Google
) => {
  let conflict = initialConflict;
  const session = crewSession();
  let active = false;
  let revision = 0;
  let callback = '';
  let prepared = false;
  const answer = (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const json = (json: object, status = 200) =>
      route.fulfill({
        json,
        status,
        headers: {
          'access-control-allow-origin': 'http://127.0.0.1:4173',
          'access-control-allow-credentials': 'true'
        }
      });
    if (url.href === provider && callback) {
      active = true;
      return route.fulfill({
        contentType: 'text/html',
        body: '<a href="' + callback + '">Return to Krab</a>'
      });
    }
    if (
      url.origin === convex &&
      path === '/api/query' &&
      active &&
      request.headers()['authorization'] ===
        'Bearer ' + session.last_active_token.jwt
    ) {
      return json({
        status: 'success',
        value: { kind: 'ok', changes: [], cursor: 0, hasMore: false }
      });
    }
    if (
      url.origin === convex &&
      path === '/api/mutation' &&
      active &&
      request.headers()['authorization'] ===
        'Bearer ' + session.last_active_token.jwt
    ) {
      const { args } = request.postDataJSON() as {
        args: [{ items: { tripId: string }[] }];
      };
      return json({
        status: 'success',
        value: {
          kind: 'ok',
          results: args[0].items.map(({ tripId }) => ({
            status: 'ok',
            tripId,
            serverRevision: (revision += 1)
          }))
        }
      });
    }
    if (url.hostname !== clerk) return route.abort();
    if (path === '/v1/dev_browser') return json({ id: browserId });
    if (url.searchParams.get('__clerk_db_jwt') !== browserId)
      return route.abort();
    if (path === '/v1/environment')
      return json({
        object: 'environment',
        auth_config: { single_session_mode: true },
        display_config: { instance_environment_type: 'development' }
      });
    const fields = new URLSearchParams(request.postData() ?? '');
    if (path === '/v1/client/sign_ins') {
      if (fields.get('strategy') === 'oauth_google')
        callback =
          fields.get(
            google.completed ? 'action_complete_redirect_url' : 'redirect_url'
          ) ?? '';
      else if (fields.get('identifier') !== email) return route.abort();
      if (conflict !== 'none') {
        active = conflict !== 'unresolved';
        return json(
          {
            errors: [{ code: 'session_exists', message: 'Already signed in' }]
          },
          422
        );
      }
    }
    if (path.endsWith('/prepare_first_factor'))
      prepared = fields.get('email_address_id') === 'idn_crew';
    if (path.endsWith('/attempt_first_factor'))
      active = prepared && fields.get('code') === code;
    if (path === '/v1/client/sessions') {
      const method = request.method();
      if (
        method !== 'DELETE' &&
        !(method === 'POST' && url.searchParams.get('_method') === 'DELETE')
      )
        return route.abort();
      conflict = 'none';
      active = false;
      callback = '';
    }
    const signIn = {
      object: 'sign_in',
      id: 'sia_crew',
      status: active ? 'complete' : 'needs_first_factor',
      created_session_id: active ? session.id : null,
      supported_first_factors: [
        {
          strategy: 'email_code',
          email_address_id: 'idn_crew',
          safe_identifier: email
        }
      ],
      first_factor_verification: {
        status: active ? 'verified' : 'unverified',
        strategy: callback ? 'oauth_google' : 'email_code',
        external_verification_redirect_url:
          callback && !active ? provider : null
      }
    };
    const client = {
      object: 'client',
      id: 'client_crew',
      sessions: active ? [session] : [],
      sign_in:
        !(google.completed && active) &&
        conflict === 'none' &&
        (callback || active || path.includes('/sign_ins'))
          ? signIn
          : null,
      last_active_session_id:
        active && conflict !== 'missing-id' ? session.id : null
    };
    if (path === '/v1/client' && google.completed && active)
      return google.completed.then(() => json({ response: client }));
    if (path === '/v1/client' || path === '/v1/client/sessions')
      return json({ response: client });
    if (path.includes('/sign_ins')) return json({ response: signIn, client });
    if (active && path.endsWith('/touch'))
      return json({ response: session, client });
    if (active && path.endsWith('/tokens'))
      return json({ response: session.last_active_token, client });
    return route.abort();
  };
  await context.route(
    (url) =>
      url.protocol === 'https:' && url.hostname !== 'tiles.openfreemap.org',
    answer
  );
};

const account = (page: Page) => page.getByRole('dialog', { name: 'Account' });
const tripBackup = (page: Page) =>
  account(page).getByRole('status', { name: 'Trip backup' });
const offlineAccess = (page: Page) =>
  account(page).getByRole('status', { name: 'Offline access' });
const observeAccountRequests = (page: Page) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.hostname === clerk || url.origin === convex)
      requests.push(url.pathname);
  });
  return requests;
};
const open = (page: Page) =>
  page
    .getByRole('banner')
    .getByRole('button', { name: /^Account/ })
    .click();
const close = async (page: Page) => {
  await account(page)
    .getByRole('button', { name: 'Close' })
    .click({ scroll: 'none' });
  await expect(account(page)).toBeHidden();
};
const expectCrew = async (page: Page) => {
  const dialog = account(page);
  await expect(dialog).toContainText(email);
  await expect(dialog.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(tripBackup(page)).toHaveText('Backed up');
  await expect(dialog).not.toContainText('On this phone only');
};
const signInByEmail = async (page: Page) => {
  await page.goto('/');
  await open(page);
  const dialog = account(page);
  await dialog.getByRole('textbox', { name: /email/i }).fill(email);
  await dialog.getByRole('button', { name: 'Send code' }).click();
  await dialog.getByLabel('6-digit code').fill(code);
  await dialog.getByRole('button', { name: 'Verify' }).click();
  await expectCrew(page);
};

const test = base.extend<{
  sessionConflict: SessionConflict;
  google: Google;
}>({
  sessionConflict: 'none',
  google: [
    async ({ context, sessionConflict }, use) => {
      const google: Google = {};
      await serveAccount(context, sessionConflict, google);
      await use(google);
    },
    { auto: true }
  ]
});

test.skip(
  process.env.PUBLIC_CONVEX_URL !== convex,
  'Requires a build with fictional account services'
);
for (const [sessionConflict, description] of [
  ['missing-id', 'without a last active ID'],
  ['matching-id', 'with a matching last active ID']
] as const) {
  test.describe(`Clerk rejects sign-in ${description}`, () => {
    test.use({ sessionConflict });

    for (const action of ['Continue with Google', 'Send code']) {
      test(`${action} recovers the only active session`, async ({ page }) => {
        await page.goto('/');
        await open(page);
        const dialog = account(page);
        if (action === 'Send code')
          await dialog.getByRole('textbox', { name: /email/i }).fill(email);
        await dialog.getByRole('button', { name: action }).click();
        await expectCrew(page);
      });
    }
  });
}

const hasSignInMarker = () =>
  ['krab-social-sign-in', 'krab-cloud-account', 'krab-cloud-sync'].some((key) =>
    localStorage.getItem(key)
  );

test.describe('Clerk rejects sign-in without a usable session', () => {
  test.use({ sessionConflict: 'unresolved' });

  test('Google offers sign-out before a fresh email sign-in can sync', async ({
    page
  }) => {
    const requests = observeAccountRequests(page);
    await page.goto('/');
    await open(page);
    const dialog = account(page);
    await dialog.getByRole('button', { name: 'Continue with Google' }).click();
    const alert = dialog.getByRole('alert');
    await expect(alert).toHaveText('Session already open');
    expect(await page.evaluate(hasSignInMarker)).toBe(false);
    expect(requests).not.toContain('/v1/client/sessions');
    await dialog
      .getByRole('button', { name: 'Sign out' })
      .click({ scroll: 'none' });
    await expect(alert).toBeHidden();
    expect(requests).toContain('/v1/client/sessions');
    await dialog.getByRole('textbox', { name: /email/i }).fill(email);
    await dialog
      .getByRole('button', { name: 'Send code' })
      .click({ scroll: 'none' });
    await dialog.getByLabel('6-digit code').fill(code);
    expect(requests).not.toContainEqual(expect.stringMatching(/^\/api\//));
    await dialog.getByRole('button', { name: 'Verify' }).click();
    await expectCrew(page);
    expect(requests).toContain('/api/query');
  });
});

test('Account in an open tab recognizes email sign-in in another tab', async ({
  page,
  context
}) => {
  await page.goto('/');
  await open(page);
  await expect(
    account(page).getByRole('button', { name: 'Send code' })
  ).toBeVisible();
  await close(page);
  const other = await context.newPage();
  await signInByEmail(other);
  await page.bringToFront();
  await open(page);
  await expectCrew(page);
  await account(page).getByRole('button', { name: 'Sign out' }).click();
  await expect(
    account(page).getByRole('button', { name: 'Send code' })
  ).toBeVisible();
  await other.bringToFront();
  await expect(
    account(other).getByRole('button', { name: 'Send code' })
  ).toBeVisible();
});

test('an empty session check offers a retry and leaves a new phone signed out on reload', async ({
  page
}) => {
  const requests = observeAccountRequests(page);
  await page.goto('/');
  await open(page);
  const dialog = account(page);
  const check = dialog.getByRole('button', { name: 'Check existing session' });
  const status = dialog.getByRole('status', { name: 'Session check' });
  const checkSession = async () => {
    await expect(check).toBeVisible();
    expect(requests).toEqual([]);
    await check.click();
    await expect(status).toHaveText('No session found');
    await expect(check).toBeFocused();
    expect(requests).toContain('/v1/client');
    requests.length = 0;
  };
  await checkSession();
  await close(page);
  await open(page);
  await expect(status).toBeHidden();
  await checkSession();
  await page.reload();
  await open(page);
  await expect(check).toBeVisible();
  await expect(status).toBeHidden();
  expect(requests).toEqual([]);
});

for (const action of ['Check existing session', 'Send code']) {
  test(`Account needs a deliberate ${action} with no local sign-in evidence`, async ({
    page
  }) => {
    await signInByEmail(page);
    await page.evaluate(() => {
      localStorage.removeItem('krab-cloud-sync');
      localStorage.removeItem('krab-cloud-account');
    });
    const requests = observeAccountRequests(page);
    await page.reload();
    await open(page);
    const dialog = account(page);
    const button = dialog.getByRole('button', { name: action });
    await expect(button).toBeVisible();
    expect(requests).toEqual([]);
    if (action === 'Send code')
      await dialog.getByRole('textbox', { name: /email/i }).fill(email);
    await button.click();
    await expectCrew(page);
    expect(requests).not.toContain('/v1/client/sign_ins');
  });
}

test('Account retries an unconfirmed sign-out after reload without restoring a session', async ({
  page
}) => {
  await signInByEmail(page);
  const retained = (url: URL) =>
    url.hostname === clerk && url.pathname === '/v1/client/sessions';
  await page.route(
    retained,
    (route) =>
      route.fulfill({
        status: 422,
        headers: {
          'access-control-allow-origin': 'http://127.0.0.1:4173',
          'access-control-allow-credentials': 'true'
        },
        json: { errors: [{ code: 'failed', message: 'Try later' }] }
      }),
    { times: 1 }
  );
  await account(page).getByRole('button', { name: 'Sign out' }).click();
  const retry = account(page).getByRole('button', { name: 'Retry sign-out' });
  await expect(retry).toBeVisible();
  await page.reload();
  await open(page);
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(
    account(page).getByRole('button', { name: 'Send code' })
  ).toBeVisible();
});

test('Account recovers an active session after the local email hint is lost', async ({
  page
}) => {
  await signInByEmail(page);
  await close(page);
  await open(page);
  await expectCrew(page);
  await page.reload();
  await open(page);
  await expectCrew(page);
  await page.evaluate(() => {
    localStorage.removeItem('krab-cloud-sync');
  });
  await page.reload();
  await open(page);
  await expectCrew(page);
});

const hasController = () => Boolean(navigator.serviceWorker.controller);

type SyncState = {
  owner: string | null;
  cursor: number;
  revisions: Record<string, number>;
  pending: Record<string, { deleted: boolean }>;
};

const syncState = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<SyncState>((read, failed) => {
        const opened = indexedDB.open('krab');
        opened.onerror = () => {
          failed(new Error('could not open krab'));
        };
        opened.onsuccess = () => {
          const db = opened.result;
          const state = db.transaction('sync').objectStore('sync').get('state');
          state.onerror = () => {
            db.close();
            failed(new Error('could not read sync state'));
          };
          state.onsuccess = () => {
            db.close();
            read(state.result as SyncState);
          };
        };
      })
  );

const WORKER_SCRIPT = '**/service-worker.js';
const refuse = (route: Route) => route.abort();
const ACCOUNT_SERVICES_UNREACHABLE = {
  server: 'http://127.0.0.1:9',
  bypass: '127.0.0.1'
};

test.describe('offline relaunch', () => {
  test.use({
    serviceWorkers: 'allow',
    proxy: ACCOUNT_SERVICES_UNREACHABLE
  });

  test('a signed-in phone relaunched offline keeps working on its local trip and keeps its sync state', async ({
    page,
    context
  }) => {
    await context.route(WORKER_SCRIPT, refuse);
    await signInByEmail(page);
    await expect(offlineAccess(page)).toHaveText("Can't reopen offline");
    await close(page);
    await page.getByRole('button', { name: 'Turn on location' }).click();
    await positionReady(page);
    await page.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(page)).toContainText('Pot 1 dropped');
    await page.reload();
    await expect(
      page
        .getByRole('banner')
        .getByRole('button', { name: 'Account, backed up' })
    ).toBeVisible();
    const before = await syncState(page);
    expect(before.owner).not.toBeNull();
    expect(before.pending).toEqual({});
    const trips = Object.keys(before.revisions);
    expect(trips).toHaveLength(1);
    await context.unroute(WORKER_SCRIPT);
    await page.reload();
    await page.waitForFunction(hasController);
    await workerReady(page);
    await page.close();
    await context.setOffline(true);
    const relaunched = await context.newPage();
    await relaunched.goto('/');
    await expect(
      relaunched
        .getByRole('banner')
        .getByRole('button', { name: 'Account, offline' })
    ).toBeVisible();
    expect(await syncState(relaunched)).toEqual(before);
    await relaunched.getByRole('tab', { name: 'Gear', exact: true }).click();
    await relaunched
      .getByRole('main')
      .getByRole('button', { name: /^Pot 1 .*in the water/i })
      .click();
    await relaunched
      .getByRole('dialog')
      .getByRole('button', { name: 'Bring aboard', exact: true })
      .click();
    await expect(toastOf(relaunched)).toContainText('Pot 1 aboard');
    await expect(
      relaunched
        .getByRole('region', { name: 'Aboard' })
        .getByRole('button', { name: /Pot 1/ })
    ).toBeVisible();
    await open(relaunched);
    await expect(account(relaunched)).toContainText(email);
    await expect(tripBackup(relaunched)).toHaveText('Offline');
    await expect(offlineAccess(relaunched)).toHaveCount(0);
    const after = await syncState(relaunched);
    expect(after).toMatchObject({
      owner: before.owner,
      cursor: before.cursor,
      revisions: before.revisions
    });
    expect(Object.keys(after.pending)).toEqual(trips);
  });
});

test('Trip backup shows a new drop as not backed up until Back up now succeeds, at one row height', async ({
  page,
  context
}) => {
  await signInByEmail(page);
  const dialog = account(page);
  await expect(
    dialog.getByRole('button', { name: /^(Share trip|Join trip)$/ })
  ).toHaveCount(0);
  const status = tripBackup(page);
  const rowHeight = async () =>
    (await status.locator('xpath=..').boundingBox())?.height;
  const heights = [await rowHeight()];
  await close(page);

  const refusePush = (route: Route) =>
    route.fulfill({
      json: { status: 'success', value: { kind: 'unknown' } },
      headers: {
        'access-control-allow-origin': 'http://127.0.0.1:4173',
        'access-control-allow-credentials': 'true'
      }
    });
  const pushes = `${convex}/api/mutation`;
  await context.route(pushes, refusePush);
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await positionReady(page);
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
  await open(page);
  await expect(status).toHaveText('Not backed up');
  heights.push(await rowHeight());
  await expect(status).toHaveText('Backup failed', { timeout: 15_000 });
  heights.push(await rowHeight());

  await context.unroute(pushes, refusePush);
  await dialog.getByRole('button', { name: 'Back up now' }).click();
  await expect(status).toHaveText('Backed up');
  heights.push(await rowHeight());
  expect(new Set(heights)).toEqual(new Set([heights[0]]));
  expect(heights[0]).toBeGreaterThan(0);
});

for (const newTab of [false, true]) {
  test(
    'Account remembers Google sign-in when the provider returns in ' +
      (newTab ? 'a new tab' : 'the same tab'),
    async ({ page, context }) => {
      await page.goto('/');
      await open(page);
      await account(page)
        .getByRole('button', { name: 'Continue with Google' })
        .click();
      const link = page.getByRole('link', { name: 'Return to Krab' });
      await expect(link).toBeVisible();
      const returned = newTab ? await context.newPage() : page;
      if (newTab) await returned.goto((await link.getAttribute('href')) ?? '');
      else await link.click();
      await expect(account(returned)).toBeVisible();
      await expectCrew(returned);
      await close(returned);
      await open(returned);
      await expectCrew(returned);
      await returned.reload();
      await open(returned);
      await expectCrew(returned);
    }
  );
}

test('Account shows a completed Google sign-in without another tap', async ({
  page,
  google
}) => {
  const verification = Promise.withResolvers<undefined>();
  google.completed = verification.promise;
  await page.goto('/');
  await open(page);
  const dialog = account(page);
  await dialog.getByRole('button', { name: 'Continue with Google' }).click();
  const link = page.getByRole('link', { name: 'Return to Krab' });
  await expect(link).toBeVisible();
  await link.click();
  await expect(dialog.getByText('Checking account')).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: /email/i })).toHaveCount(0);
  verification.resolve(undefined);
  await expectCrew(page);
  await expect(page).toHaveURL('/');
  await page.reload();
  await open(page);
  await expectCrew(page);
});

test('Account keeps the email challenge through dismissal but clears the code', async ({
  page
}) => {
  await page.goto('/');
  await open(page);
  const dialog = account(page);
  await dialog.getByRole('textbox', { name: /email/i }).fill(email);
  await dialog.getByRole('button', { name: 'Send code' }).click();
  const field = dialog.getByLabel('6-digit code');
  await field.fill('123');
  await close(page);
  await open(page);
  await expect(field).toHaveValue('');
  await expect(dialog).toContainText(email);
  await field.fill('12 3-456');
  await expect(field).toHaveValue(code);
  await dialog.getByRole('button', { name: 'Verify' }).click();
  await expectCrew(page);
});

test('Account freezes the destination during a send and clears the provider error on retry', async ({
  page
}) => {
  const held: Route[] = [];
  await page.route(
    (url) => url.hostname === clerk && url.pathname === '/v1/client/sign_ins',
    (route) => {
      held.push(route);
    }
  );
  await page.goto('/');
  await open(page);
  const dialog = account(page);
  const field = dialog.getByRole('textbox', { name: /email/i });
  const send = dialog.getByRole('button', { name: 'Send code' });
  await field.fill(email);
  await send.click();
  await expect.poll(() => held.length).toBe(1);
  await expect(field).not.toBeEditable();
  await held[0]?.fulfill({
    status: 422,
    headers: {
      'access-control-allow-origin': 'http://127.0.0.1:4173',
      'access-control-allow-credentials': 'true'
    },
    json: { errors: [{ code: 'too_many_requests', message: 'Try later' }] }
  });
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await send.click();
  await expect.poll(() => held.length).toBe(2);
  await expect(dialog.getByRole('alert')).toBeHidden();
  await field.press('Enter');
  await held[1]?.fallback();
  await expect(dialog.getByLabel('6-digit code')).toBeVisible();
  await expect(dialog).toContainText(email);
  expect(held).toHaveLength(2);
});

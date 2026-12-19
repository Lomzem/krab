import { readFileSync } from 'node:fs';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import type { Manifest } from 'vite';
import {
  CLERK_HOST,
  CONVEX_ORIGIN,
  createConvexRelay,
  createRelayContext,
  openPage,
  type RelayUser
} from './convex-relay';
import { expect, positionReady, test as base, toastOf } from './fixtures';
import { animationsSettled } from './settled';

const HOST: RelayUser = {
  userId: 'user_host',
  email: 'host@example.com',
  code: '111111'
};
const HOST_TWO: RelayUser = {
  userId: 'user_host_two',
  email: 'hosttwo@example.com',
  code: '444444'
};
const ACCOUNT_A: RelayUser = {
  userId: 'user_crew',
  email: 'crew@example.com',
  code: '222222'
};

type ContextFactory = () => Promise<BrowserContext>;

const test = base.extend<{ makeContext: ContextFactory }>({
  makeContext: async ({ browser }, use) => {
    const created: BrowserContext[] = [];
    await use(async () => {
      const ctx = await createRelayContext(browser);
      created.push(ctx);
      return ctx;
    });
    for (const ctx of created) {
      await ctx.close();
    }
  }
});

const clerkChunkPaths = (): string[] => {
  const manifest = JSON.parse(
    readFileSync('.svelte-kit/output/client/.vite/manifest.json', 'utf8')
  ) as Manifest;
  return Object.values(manifest)
    .filter(({ name }) => name === 'cloud-clerk')
    .map(({ file }) => `/${file}`);
};

const blockClerkChunks = async (
  context: BrowserContext
): Promise<readonly string[]> => {
  const paths = clerkChunkPaths();
  expect(paths).not.toHaveLength(0);
  const hits: string[] = [];
  await context.route(
    (url) => url.hostname === CLERK_HOST || paths.includes(url.pathname),
    (route) => {
      hits.push(route.request().url());
      return route.abort('blockedbyclient');
    }
  );
  return hits;
};

const tabOf = (page: Page, name: 'Map' | 'Gear' | 'Past trips') =>
  page.getByRole('tab', { name, exact: true });

const accountButton = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: /^Account/ });

const accountDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Account' });

const crewDialog = (page: Page) => page.getByRole('dialog', { name: 'Crew' });

const joinDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Join trip' });

const crewButton = (page: Page) =>
  page.getByRole('button', { name: /^Crew \d+,/ });

const closeSheet = async (dialog: Locator) => {
  await dialog
    .getByRole('button', { name: 'Close' })
    .first()
    .click({ scroll: 'none' });
  await expect(dialog).toBeHidden();
};

const waitReady = async (page: Page) => {
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await positionReady(page);
};

const clickGearRow = (page: Page, label: string) =>
  page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: label })
    .first()
    .click();

const seedHostSession = async (
  relay: ReturnType<typeof createConvexRelay>,
  host: RelayUser,
  sessionId: string,
  options: { readonly bait?: string; readonly dropId?: string } = {}
) => {
  const created = await relay.runMutation<{
    readonly kind: string;
    readonly snapshot?: { readonly session: { readonly inviteCode: string } };
  }>(host.userId, 'shared:createSession', {
    opId: `op_create_${sessionId}`,
    sessionId,
    displayName: 'Skipper H'
  });
  const code = created.snapshot?.session.inviteCode ?? '';
  expect(code).toHaveLength(6);
  if (options.dropId) {
    await relay.runMutation(host.userId, 'shared:applyOps', {
      sessionId,
      membershipGen: 1,
      ops: [
        {
          opId: `op_drop_${options.dropId}`,
          op: {
            type: 'placeDrop',
            dropId: options.dropId,
            gearId: `gear_${options.dropId}`,
            kind: 'pot',
            placedAt: Date.now() - 60_000,
            position: { lat: -47.1234, lon: -128.6543, accuracyM: 6 },
            noPosition: null,
            label: 'North buoy',
            bait: options.bait ?? 'Chicken',
            depthFt: 45,
            notes: 'Seed note'
          }
        }
      ]
    });
  }
  return { sessionId, code };
};

const readIdbSyncKeys = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{
        readonly state: {
          readonly owner: string | null;
          readonly pending: Record<string, unknown>;
        } | null;
        readonly shared: {
          readonly owner: string | null;
          readonly confirmed: {
            readonly rev: number;
            readonly drops: Record<string, { readonly bait: string }>;
          } | null;
          readonly outbox: readonly {
            readonly opId: string;
            readonly ackedRev?: number;
          }[];
        } | null;
        readonly guest: {
          readonly credential: { readonly guestId: string } | null;
          readonly pendingRevocations: readonly unknown[];
        } | null;
        readonly tripIds: readonly string[];
      }>((resolve, reject) => {
        const opened = indexedDB.open('krab');
        opened.onerror = () => {
          reject(new Error('open krab idb failed'));
        };
        opened.onsuccess = () => {
          const db = opened.result;
          const tx = db.transaction(['trips', 'sync'], 'readonly');
          const syncStore = tx.objectStore('sync');
          const stateReq = syncStore.get('state');
          const sharedReq = syncStore.get('shared');
          const guestReq = syncStore.get('guest');
          const tripsReq = tx.objectStore('trips').getAllKeys();
          tx.oncomplete = () => {
            db.close();
            resolve({
              state:
                (stateReq.result as {
                  readonly owner: string | null;
                  readonly pending: Record<string, unknown>;
                } | null) ?? null,
              shared:
                (sharedReq.result as {
                  readonly owner: string | null;
                  readonly confirmed: {
                    readonly rev: number;
                    readonly drops: Record<string, { readonly bait: string }>;
                  } | null;
                  readonly outbox: readonly {
                    readonly opId: string;
                    readonly ackedRev?: number;
                  }[];
                } | null) ?? null,
              guest:
                (guestReq.result as {
                  readonly credential: { readonly guestId: string } | null;
                  readonly pendingRevocations: readonly unknown[];
                } | null) ?? null,
              tripIds: tripsReq.result as string[]
            });
          };
          tx.onerror = () => {
            db.close();
            reject(new Error('read krab idb failed'));
          };
        };
      })
  );

const HAS_CLERK = Boolean(process.env.PUBLIC_CLERK_PUBLISHABLE_KEY);

test.skip(
  process.env.PUBLIC_CONVEX_URL !== CONVEX_ORIGIN,
  'Requires a build with fictional shared service'
);

const isGuestArchiveId = (id: string) => id.startsWith('archive-guest-');

const strOf = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const hasGuestAckedUnconfirmed = async (page: Page, dropId: string) => {
  const idb = await readIdbSyncKeys(page);
  const acked = idb.shared?.outbox.some(
    (entry) => entry.ackedRev !== undefined
  );
  const confirmedBait = idb.shared?.confirmed?.drops[dropId]?.bait ?? '';
  return { acked: Boolean(acked), confirmedBait };
};

const allGuestCredsRevoked = (relay: ReturnType<typeof createConvexRelay>) =>
  relay
    .rowsOf('sharedGuestCredentials')
    .every((row) => row['revokedAt'] !== undefined);

const hasPreRevokedGuestCred = (relay: ReturnType<typeof createConvexRelay>) =>
  relay
    .rowsOf('sharedGuestCredentials')
    .some(
      (row) => row['revokedAt'] !== undefined && row['revokedReason'] === 'left'
    );

const guestMembersOf = (relay: ReturnType<typeof createConvexRelay>) =>
  relay
    .rowsOf('sharedMembers')
    .filter(
      (row) =>
        typeof row['userId'] === 'string' && row['userId'].startsWith('guest:')
    );

const hasNonGuestSoloUpload = (
  relay: ReturnType<typeof createConvexRelay>,
  userId: string
) =>
  relay
    .soloUploads()
    .some(
      (upload) =>
        upload.actorUserId === userId &&
        upload.tripIds.some((id) => !isGuestArchiveId(id))
    );

const openTrackedPage = async (context: BrowserContext, wsUrls: string[]) => {
  const page = await context.newPage();
  page.on('websocket', (ws) => {
    wsUrls.push(ws.url());
  });
  await page.addInitScript(() => {
    localStorage.setItem('krab.location-explained', 'yes');
  });
  await page.goto('/');
  return page;
};

test('joins from Gear tab without Clerk JS, collaborates live, renames self, reloads, views read-only ended archive, and deletes locally with zero backup pending', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const hostContext = await makeContext();
  const guestContext = await makeContext();
  await relay.attachContext(hostContext, [HOST], {
    initialSignedIn: HOST.userId
  });
  const guestHandle = await relay.attachContext(guestContext, [], {
    blockClerk: true
  });
  const clerkChunkHits = await blockClerkChunks(guestContext);

  const hostPage = await openPage(hostContext, '/');
  await waitReady(hostPage);
  await hostPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(hostPage)).toContainText('Pot 1 dropped');
  await tabOf(hostPage, 'Gear').click();
  await hostPage.getByRole('button', { name: 'Share trip' }).click();
  const shareConfirm = hostPage.getByRole('alertdialog', {
    name: 'Share active trip?'
  });
  await expect(shareConfirm).toBeVisible();
  await shareConfirm.getByRole('button', { name: 'Share trip' }).click();
  await expect(crewDialog(hostPage)).toBeVisible();
  const rawCode =
    (await crewDialog(hostPage).locator('[data-invite-code]').textContent()) ??
    '';
  const code = rawCode.replaceAll(/[^A-Z0-9]/gi, '');
  expect(code).toHaveLength(6);
  await closeSheet(crewDialog(hostPage));

  const hostAuthCount = relay.wsAuthenticateCount();
  const guestWsUrls: string[] = [];
  const guestPage = await openTrackedPage(guestContext, guestWsUrls);
  await waitReady(guestPage);
  expect(guestWsUrls).toEqual([]);

  await tabOf(guestPage, 'Gear').click();
  await guestPage.getByRole('button', { name: 'Join trip' }).click();
  await expect(joinDialog(guestPage)).toBeVisible();
  expect(guestWsUrls).toEqual([]);

  await joinDialog(guestPage).getByLabel('Trip code').fill(code);
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Check code' })
    .click();
  await expect(joinDialog(guestPage)).toContainText(/1 crew · 1 drop(?!s)/);
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Join trip' })
    .click();
  await expect(joinDialog(guestPage)).toBeHidden();
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');
  await expect(crewButton(hostPage)).toHaveAccessibleName('Crew 2, live');
  expect(relay.wsAuthenticateCount()).toBe(hostAuthCount);

  await tabOf(guestPage, 'Map').click();
  await guestPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(guestPage)).toContainText('Pot 2 dropped');
  await expect(hostPage.getByRole('main')).toContainText('Pot 2');

  await tabOf(guestPage, 'Gear').click();
  await clickGearRow(guestPage, 'Pot 2');
  const gearSheet = guestPage.getByRole('dialog');
  await gearSheet.getByRole('button', { name: 'Collect' }).click();
  await gearSheet.getByRole('button', { name: 'Done' }).click();
  await expect(gearSheet).toBeHidden();
  await expect(hostPage.getByRole('main')).toContainText('Collected');

  await crewButton(guestPage).click();
  await expect(crewDialog(guestPage)).toBeVisible();
  await expect(crewDialog(guestPage).locator('ul li')).toHaveCount(2);
  await expect(
    crewDialog(guestPage).locator('ul li').filter({ hasText: 'Crew 2' })
  ).toHaveCount(1);
  await expect(
    crewDialog(guestPage).getByRole('button', { name: 'New code' })
  ).toHaveCount(0);
  await expect(
    crewDialog(guestPage).getByRole('button', { name: 'End trip' })
  ).toHaveCount(0);
  await expect(
    crewDialog(guestPage).getByRole('button', { name: /^Remove / })
  ).toHaveCount(0);

  await crewDialog(guestPage).getByLabel('Display name').fill('Deckhand G');
  await crewDialog(guestPage)
    .getByRole('button', { name: 'Save name' })
    .click();
  await expect(crewDialog(guestPage)).toContainText('Name saved');
  await closeSheet(crewDialog(guestPage));

  await crewButton(hostPage).click();
  await expect(crewDialog(hostPage)).toContainText('Deckhand G');
  await closeSheet(crewDialog(hostPage));

  await guestPage.reload();
  await waitReady(guestPage);
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');
  await tabOf(guestPage, 'Gear').click();
  await expect(guestPage.getByRole('main')).toContainText('Pot 1');
  const collected = guestPage.getByRole('region', { name: 'Collected' });
  const collectedToggle = collected.getByRole('button', {
    name: 'Collected 1'
  });
  await expect(collectedToggle).toHaveAttribute('aria-expanded', 'false');
  await collectedToggle.tap();
  await expect(guestPage.getByRole('main')).toContainText('Pot 2');
  await expect(
    collected.getByRole('button', { name: /^Pot 2\b/ })
  ).toBeVisible();

  await crewButton(hostPage).click();
  await crewDialog(hostPage).getByRole('button', { name: 'End trip' }).click();
  const endConfirm = hostPage.getByRole('alertdialog', { name: 'End trip?' });
  await endConfirm.getByRole('button', { name: 'End trip' }).click();
  await expect(endConfirm).toBeHidden();

  await expect(crewButton(guestPage)).toHaveCount(0);
  await expect(toastOf(guestPage)).toContainText('Trip ended');
  const viewEnded = guestPage.getByRole('button', {
    name: 'View ended trip'
  });
  await expect(viewEnded).toBeVisible();
  await viewEnded.click();
  await expect(
    guestPage.getByRole('button', { name: 'All past trips' })
  ).toBeVisible();
  await expect(guestPage.getByRole('main')).toContainText('Pot 1');

  const beforeDelete = await readIdbSyncKeys(guestPage);
  const guestArchiveIds = beforeDelete.tripIds.filter((id) =>
    id.startsWith('archive-guest-f1-')
  );
  expect(guestArchiveIds).toHaveLength(1);

  await clickGearRow(guestPage, 'Pot 1');
  const pastDropSheet = guestPage.getByRole('dialog');
  await expect(pastDropSheet).toBeVisible();
  await expect(pastDropSheet.getByLabel('Label')).toBeDisabled();
  await expect(
    pastDropSheet.getByRole('button', { name: 'Delete drop' })
  ).toHaveCount(0);
  await pastDropSheet.getByRole('button', { name: 'Done' }).click();
  await expect(pastDropSheet).toBeHidden();

  await guestPage.getByRole('button', { name: 'Delete trip' }).click();
  const deleteConfirm = guestPage.getByRole('alertdialog', {
    name: 'Delete trip?'
  });
  await deleteConfirm.getByRole('button', { name: 'Delete trip' }).click();
  await expect(deleteConfirm).toBeHidden();
  await expect(guestPage.getByText('No past trips')).toBeVisible();

  const afterDelete = await readIdbSyncKeys(guestPage);
  expect(afterDelete.tripIds.filter(isGuestArchiveId)).toEqual([]);
  expect(Object.keys(afterDelete.state?.pending ?? {})).toEqual([]);
  expect(clerkChunkHits).toEqual([]);
  expect(guestHandle.clerkRequests()).toEqual([]);
});

test('keeps manual JoinTripSheet zero-network, auto-previews ?join=CODE without Clerk, clears pendingJoin on close, and enforces 5-failure cooldown', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const { code } = await seedHostSession(relay, HOST, 'sess_deep_link', {
    dropId: 'drop_deep_1'
  });
  const guestContext = await makeContext();
  const guestHandle = await relay.attachContext(guestContext, [], {
    blockClerk: true
  });
  const clerkChunkHits = await blockClerkChunks(guestContext);

  const wsUrls: string[] = [];
  const guestPage = await openTrackedPage(guestContext, wsUrls);
  await waitReady(guestPage);

  await accountButton(guestPage).click();
  await expect(accountDialog(guestPage)).toBeVisible();
  await expect(
    accountDialog(guestPage).getByRole('button', { name: 'Join trip' })
  ).toHaveCount(0);
  if (!HAS_CLERK) {
    await expect(accountDialog(guestPage)).toContainText(
      'Cloud sync unavailable'
    );
    await expect(
      accountDialog(guestPage).getByRole('button', { name: 'Share trip' })
    ).toHaveCount(0);
  }
  await closeSheet(accountDialog(guestPage));
  await tabOf(guestPage, 'Gear').click();
  await guestPage.getByRole('button', { name: 'Join trip' }).click();
  await expect(joinDialog(guestPage)).toBeVisible();
  if (!HAS_CLERK) {
    await expect(
      joinDialog(guestPage).getByRole('button', { name: 'Sign in' })
    ).toHaveCount(0);
  }
  expect(wsUrls).toEqual([]);
  await closeSheet(joinDialog(guestPage));
  expect(wsUrls).toEqual([]);

  await guestPage.goto(`/?join=${code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await expect(joinDialog(guestPage)).toContainText(/1 crew · 1 drop(?!s)/);
  expect(guestPage.url()).not.toContain('join=');
  await closeSheet(joinDialog(guestPage));

  await guestPage.reload();
  await waitReady(guestPage);
  await expect(joinDialog(guestPage)).toHaveCount(0);

  await tabOf(guestPage, 'Gear').click();
  if (!HAS_CLERK) {
    await expect(
      guestPage.getByRole('button', { name: 'Share trip' })
    ).toHaveCount(0);
  }
  await guestPage.getByRole('button', { name: 'Join trip' }).click();
  const badCodes = ['222222', '222223', '222224', '222225', '222226'];
  for (const bad of badCodes) {
    await joinDialog(guestPage).getByLabel('Trip code').fill(bad);
    await joinDialog(guestPage)
      .getByRole('button', { name: 'Check code' })
      .click();
    await expect(joinDialog(guestPage).getByRole('alert')).toBeVisible();
  }
  await expect(joinDialog(guestPage).getByRole('alert')).toContainText(
    /Too many tries · \d+s/
  );
  await expect(
    joinDialog(guestPage).getByRole('button', { name: 'Check code' })
  ).toHaveAttribute('aria-disabled', 'true');
  expect(clerkChunkHits).toEqual([]);
  expect(guestHandle.clerkRequests()).toEqual([]);
});

test('preserves acknowledged-but-unconfirmed guest edits across crew switch and reload', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const first = await seedHostSession(relay, HOST, 'sess_switch_a', {
    dropId: 'drop_switch_1',
    bait: 'Chicken'
  });
  const second = await seedHostSession(relay, HOST_TWO, 'sess_switch_b');
  const guestContext = await makeContext();
  await relay.attachContext(guestContext, [], { blockClerk: true });
  const clerkChunkHits = await blockClerkChunks(guestContext);

  const guestPage = await openPage(guestContext, `/?join=${first.code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Join trip' })
    .click();
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');

  if (!HAS_CLERK) {
    await accountButton(guestPage).click();
    await expect(accountDialog(guestPage)).toContainText(
      'Cloud sync unavailable'
    );
    await expect(
      accountDialog(guestPage).getByRole('button', { name: /^Crew / })
    ).toHaveCount(0);
    await closeSheet(accountDialog(guestPage));
  }

  relay.setCatchUpBlocked(first.sessionId, true);
  await tabOf(guestPage, 'Gear').click();
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');
  await clickGearRow(guestPage, 'Pot 1');
  const sheet = guestPage.getByRole('dialog');
  await sheet.getByRole('combobox', { name: 'Bait' }).fill('AckedSquid');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();

  await expect
    .poll(() => hasGuestAckedUnconfirmed(guestPage, 'drop_switch_1'))
    .toEqual({ acked: true, confirmedBait: 'Chicken' });

  await guestPage.goto(`/?join=${second.code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await expect(joinDialog(guestPage)).toContainText(
    'Leaves current shared trip'
  );
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Switch trip' })
    .click();
  await expect(joinDialog(guestPage)).toBeHidden();
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');

  await guestPage.reload();
  await waitReady(guestPage);
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');

  await tabOf(guestPage, 'Past trips').click();
  const pastRow = guestPage.locator('button[data-trip]').first();
  await expect(pastRow).toBeVisible();
  const archiveId = (await pastRow.getAttribute('data-trip')) ?? '';
  expect(archiveId).toMatch(/^archive-guest-p1-sess_switch_a-/);
  await pastRow.click();
  await expect(guestPage.getByRole('main')).toContainText('AckedSquid');
  expect(clerkChunkHits).toEqual([]);
});

test('gates all three sign-in triggers for active guests, cleanly displaces on sign-in, captures real solo uploads with zero guest archives, and restores guest archive on sign-out', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const hostContext = await makeContext();
  const guestContext = await makeContext();
  await relay.attachContext(hostContext, [HOST], {
    initialSignedIn: HOST.userId
  });
  const guestHandle = await relay.attachContext(guestContext, [ACCOUNT_A]);

  const hostPage = await openPage(hostContext, '/');
  await waitReady(hostPage);
  await hostPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(hostPage)).toContainText('Pot 1 dropped');
  await tabOf(hostPage, 'Gear').click();
  await hostPage.getByRole('button', { name: 'Share trip' }).click();
  await hostPage
    .getByRole('alertdialog', { name: 'Share active trip?' })
    .getByRole('button', { name: 'Share trip' })
    .click();
  await expect(crewDialog(hostPage)).toBeVisible();
  const rawCode =
    (await crewDialog(hostPage).locator('[data-invite-code]').textContent()) ??
    '';
  const code = rawCode.replaceAll(/[^A-Z0-9]/gi, '');
  await closeSheet(crewDialog(hostPage));

  const guestPage = await openPage(guestContext, `/?join=${code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Join trip' })
    .click();
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');
  await expect(crewButton(hostPage)).toHaveAccessibleName('Crew 2, live');

  await guestPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(guestPage)).toContainText('Pot 2 dropped');
  await expect(
    toastOf(guestPage).getByRole('button', { name: 'Undo' })
  ).toBeVisible();

  const hostSessionId = strOf(relay.rowsOf('sharedSessions')[0]?.['sessionId']);
  const firstDropId = strOf(
    relay
      .rowsOf('sharedDrops')
      .find((row) => row['sessionId'] === hostSessionId)?.['dropId']
  );
  expect(hostSessionId).not.toBe('');
  expect(firstDropId).not.toBe('');
  relay.setCatchUpBlocked(hostSessionId, true);
  await tabOf(guestPage, 'Gear').click();
  await clickGearRow(guestPage, 'Pot 1');
  const editSheet = guestPage.getByRole('dialog');
  await editSheet
    .getByRole('combobox', { name: 'Bait' })
    .fill('AckedBeforeSignIn');
  await editSheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editSheet).toBeHidden();
  await expect
    .poll(() => hasGuestAckedUnconfirmed(guestPage, firstDropId))
    .toEqual({ acked: true, confirmedBait: '' });

  await accountButton(guestPage).click();
  const acct = accountDialog(guestPage);
  await expect(acct).toBeVisible();
  await expect(acct.getByRole('button', { name: /^Crew / })).toHaveCount(0);

  const leaveGate = guestPage.getByRole('alertdialog', {
    name: 'Leave shared trip?'
  });
  await acct.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(leaveGate).toBeVisible();
  await leaveGate.getByRole('button', { name: 'Stay in trip' }).click();
  await expect(leaveGate).toBeHidden();
  expect(guestHandle.clerkRequests()).toEqual([]);

  await acct.getByRole('button', { name: 'Check existing session' }).click();
  await expect(leaveGate).toBeVisible();
  await leaveGate.getByRole('button', { name: 'Stay in trip' }).click();
  await expect(leaveGate).toBeHidden();
  expect(guestHandle.clerkRequests()).toEqual([]);

  await acct.getByRole('textbox', { name: /email/i }).fill(ACCOUNT_A.email);
  await acct.getByRole('button', { name: 'Send code' }).click();
  await expect(leaveGate).toBeVisible();
  await leaveGate.getByRole('button', { name: 'Stay in trip' }).click();
  await expect(leaveGate).toBeHidden();
  expect(guestHandle.clerkRequests()).toEqual([]);

  await acct.getByRole('button', { name: 'Send code' }).click();
  await expect(leaveGate).toContainText('Saved on this phone');
  await expect(leaveGate).toContainText('Past trips when signed out');
  await leaveGate.getByRole('button', { name: 'Leave trip' }).click();
  await expect(acct.getByLabel('6-digit code')).toBeVisible();
  await acct.getByLabel('6-digit code').fill(ACCOUNT_A.code ?? '222222');
  await acct.getByRole('button', { name: 'Verify' }).click();
  await expect(acct).toContainText(ACCOUNT_A.email);
  await expect(acct.getByRole('status', { name: 'Trip backup' })).toHaveText(
    'Backed up'
  );
  relay.setCatchUpBlocked(hostSessionId, false);
  await closeSheet(acct);

  await expect(crewButton(guestPage)).toHaveCount(0);
  await expect(toastOf(guestPage)).toHaveCount(0);
  await expect(crewButton(hostPage)).toHaveAccessibleName('Crew 1, live', {
    timeout: 10_000
  });
  await expect.poll(() => allGuestCredsRevoked(relay)).toBe(true);
  const guestMembers = guestMembersOf(relay);
  expect(guestMembers).toHaveLength(1);
  expect(guestMembers[0]?.['status']).toBe('left');

  await tabOf(guestPage, 'Past trips').click();
  await expect(guestPage.getByText('No past trips')).toBeVisible();

  await tabOf(guestPage, 'Map').click();
  await guestPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(guestPage)).toContainText('Pot 1 dropped');
  await tabOf(guestPage, 'Gear').click();
  await guestPage.getByRole('button', { name: 'End trip' }).click();
  await guestPage
    .getByRole('alertdialog', { name: 'End trip?' })
    .getByRole('button', { name: 'End trip' })
    .click();
  await expect(
    guestPage
      .getByRole('banner')
      .getByRole('button', { name: 'Account, backed up' })
  ).toBeVisible();

  await expect
    .poll(() => hasNonGuestSoloUpload(relay, ACCOUNT_A.userId))
    .toBe(true);
  const allUploadedIds = relay
    .soloUploads()
    .flatMap((upload) => upload.tripIds);
  expect(allUploadedIds.length).toBeGreaterThan(0);
  expect(allUploadedIds.filter(isGuestArchiveId)).toEqual([]);

  await accountButton(guestPage).click();
  await accountDialog(guestPage)
    .getByRole('button', { name: 'Sign out' })
    .click();
  await expect(
    accountDialog(guestPage).getByRole('button', { name: 'Send code' })
  ).toBeVisible();
  await closeSheet(accountDialog(guestPage));

  await tabOf(guestPage, 'Past trips').click();
  const displacedRow = guestPage
    .locator('button[data-trip^="archive-guest-"]')
    .first();
  await expect(displacedRow).toBeVisible();

  await guestPage.reload();
  await waitReady(guestPage);
  await tabOf(guestPage, 'Past trips').click();
  const reloadedRow = guestPage
    .locator('button[data-trip^="archive-guest-"]')
    .first();
  await expect(reloadedRow).toBeVisible();
  await reloadedRow.click();
  await expect(guestPage.getByRole('main')).toContainText('AckedBeforeSignIn');
});

test('pre-revokes a delayed in-flight guest join when sign-in arrives first so the late join never admits a guest member', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const { code } = await seedHostSession(relay, HOST, 'sess_race_pre_revoke');
  const guestContext = await makeContext();
  await relay.attachContext(guestContext, [ACCOUNT_A]);

  const guestPage = await openPage(guestContext, `/?join=${code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await expect(joinDialog(guestPage)).toContainText('1 crew');

  const heldJoin = relay.holdNextMutation('shared:joinSession');
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Join trip' })
    .click();
  await heldJoin.waitReached;

  const signInTab = await openPage(guestContext, '/');
  const signInJoin = joinDialog(signInTab);
  await expect(signInJoin).toBeVisible();
  await closeSheet(signInJoin);
  await accountButton(signInTab).click();
  const dialog = accountDialog(signInTab);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: /email/i }).fill(ACCOUNT_A.email);
  await dialog.getByRole('button', { name: 'Send code' }).click();
  await dialog.getByLabel('6-digit code').fill(ACCOUNT_A.code ?? '222222');
  await dialog.getByRole('button', { name: 'Verify' }).click();
  await expect(dialog).toContainText(ACCOUNT_A.email);

  await expect.poll(() => hasPreRevokedGuestCred(relay)).toBe(true);
  expect(guestMembersOf(relay)).toHaveLength(0);

  heldJoin.release();
  await heldJoin.waitSettled;
  expect(guestMembersOf(relay)).toHaveLength(0);
  await expect(crewButton(guestPage)).toHaveCount(0);
  await expect(crewButton(signInTab)).toHaveCount(0);
});

test('revokes an admitted guest cleanly when in-flight joinSession commits before cross-tab sign-in displacement', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const { code } = await seedHostSession(relay, HOST, 'sess_race_join_first', {
    dropId: 'drop_join_first_1'
  });
  const guestContext = await makeContext();
  await relay.attachContext(guestContext, [ACCOUNT_A]);

  const guestPage = await openPage(guestContext, `/?join=${code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await expect(joinDialog(guestPage)).toContainText('1 crew');

  const heldJoin = relay.holdNextMutation('shared:joinSession');
  const heldSnapshot = relay.holdNextQuery('shared:getSnapshot');
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Join trip' })
    .click();
  await heldJoin.waitReached;
  heldJoin.release();
  await heldJoin.waitSettled;
  await heldSnapshot.waitReached;

  expect(guestMembersOf(relay)).toHaveLength(1);
  expect(guestMembersOf(relay)[0]?.['status']).toBe('active');

  const signInTab = await openPage(guestContext, '/');
  const signInJoin = joinDialog(signInTab);
  await expect(signInJoin).toBeVisible();
  await closeSheet(signInJoin);
  await accountButton(signInTab).click();
  const dialog = accountDialog(signInTab);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: /email/i }).fill(ACCOUNT_A.email);
  await dialog.getByRole('button', { name: 'Send code' }).click();
  await dialog.getByLabel('6-digit code').fill(ACCOUNT_A.code ?? '222222');
  await dialog.getByRole('button', { name: 'Verify' }).click();
  await expect(dialog).toContainText(ACCOUNT_A.email);

  await expect.poll(() => allGuestCredsRevoked(relay)).toBe(true);
  expect(guestMembersOf(relay)).toHaveLength(1);
  expect(guestMembersOf(relay)[0]?.['status']).toBe('left');

  heldSnapshot.release();
  await heldSnapshot.waitSettled;
  await expect(crewButton(guestPage)).toHaveCount(0);
  await expect(crewButton(signInTab)).toHaveCount(0);
});

test('shows readable guest recovery after signed-out reload, undoes Discard, and needs zero Convex WebSockets or Clerk JS', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const { sessionId, code } = await seedHostSession(
    relay,
    HOST,
    'sess_guest_recovery',
    { dropId: 'drop_rec_1' }
  );
  const guestContext = await makeContext();
  const guestHandle = await relay.attachContext(guestContext, [], {
    blockClerk: true
  });
  const clerkChunkHits = await blockClerkChunks(guestContext);

  const guestPage = await openPage(guestContext, `/?join=${code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Join trip' })
    .click();
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');

  guestHandle.setOffline(true);
  await guestContext.setOffline(true);
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, offline');

  await tabOf(guestPage, 'Gear').click();
  await clickGearRow(guestPage, 'Pot 1');
  const sheet = guestPage.getByRole('dialog');
  await sheet.getByLabel('Notes').fill('Offline guest note');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();

  await relay.runMutation(HOST.userId, 'shared:endSession', {
    sessionId,
    opId: 'op_end_guest_rec',
    endedAt: Date.now()
  });
  guestHandle.setOffline(false);
  await guestContext.setOffline(false);
  await expect(guestPage.getByRole('main')).toContainText('Unsent edits · 1', {
    timeout: 10_000
  });
  await expect(crewButton(guestPage)).toHaveCount(0);

  const wsAfterReload: string[] = [];
  guestPage.on('websocket', (ws) => {
    wsAfterReload.push(ws.url());
  });
  await guestPage.reload();
  await waitReady(guestPage);
  await tabOf(guestPage, 'Gear').click();
  await expect(guestPage.getByRole('main')).toContainText('Unsent edits · 1');

  const account = accountDialog(guestPage);
  const unsentItem = account.locator('[data-recovery-item]');
  await guestPage
    .getByRole('main')
    .getByRole('button', { name: 'Review', exact: true })
    .click();
  await expect(account).toContainText('Unsent edits · 1');
  await expect(unsentItem).toHaveCount(1);
  for (const text of ['Pot 1', 'Trip ended', 'Notes', 'Offline guest note']) {
    await expect(unsentItem).toContainText(text);
  }
  expect(wsAfterReload).toEqual([]);

  await guestPage.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          (window as { __copied?: string }).__copied = text;
          return Promise.resolve();
        }
      }
    });
  });
  await unsentItem.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(unsentItem).toContainText('Copied');
  expect(
    await guestPage.evaluate(() => (window as { __copied?: string }).__copied)
  ).toBe('Offline guest note');
  await account.getByRole('button', { name: 'Discard', exact: true }).click();
  const confirm = guestPage.getByRole('alertdialog', {
    name: 'Discard unsent edit?'
  });
  await expect(confirm).toContainText('Offline guest note');
  await confirm.getByRole('button', { name: 'Keep edit' }).click();
  await expect(unsentItem).toContainText('Offline guest note');
  await unsentItem.getByRole('button', { name: 'Discard' }).click();
  await confirm.getByRole('button', { name: 'Discard edit' }).click();
  await expect(unsentItem).toHaveCount(0);
  const undo = account.getByRole('button', { name: 'Undo', exact: true });
  await expect(confirm).toBeHidden();
  await expect(undo).toBeFocused();
  await animationsSettled(guestPage);
  await undo.click();
  await expect(unsentItem).toContainText('Offline guest note');
  await closeSheet(account);

  await guestPage.reload();
  await waitReady(guestPage);
  await tabOf(guestPage, 'Gear').click();
  await expect(guestPage.getByRole('main')).toContainText('Unsent edits · 1');
  await accountButton(guestPage).click();
  await expect(unsentItem).toContainText('Offline guest note');
  await account.getByRole('button', { name: 'Discard', exact: true }).click();
  await confirm.getByRole('button', { name: 'Discard edit' }).click();
  await expect(account.getByRole('button', { name: 'Undo' })).toBeFocused();
  await closeSheet(account);
  await expect(guestPage.getByRole('main')).not.toContainText('Unsent edits');
  expect(wsAfterReload).toEqual([]);
  expect(clerkChunkHits).toEqual([]);
  expect(guestHandle.clerkRequests()).toEqual([]);
});

test('keeps a guest archive strictly read-only after rejoining the same crew without touching live crew gear', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const { sessionId, code } = await seedHostSession(
    relay,
    HOST,
    'sess_rejoin_archive',
    { dropId: 'drop_rejoin_1', bait: 'OriginalBait' }
  );
  const guestContext = await makeContext();
  await relay.attachContext(guestContext, [], { blockClerk: true });

  const guestPage = await openPage(guestContext, `/?join=${code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Join trip' })
    .click();
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');

  await crewButton(guestPage).click();
  await crewDialog(guestPage)
    .getByRole('button', { name: 'Leave trip' })
    .click();
  await guestPage
    .getByRole('alertdialog', { name: 'Leave shared trip?' })
    .getByRole('button', { name: 'Leave trip' })
    .click();
  await expect(crewButton(guestPage)).toHaveCount(0);

  await guestPage.goto(`/?join=${code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Join trip' })
    .click();
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');

  await tabOf(guestPage, 'Past trips').click();
  const pastRow = guestPage
    .locator('button[data-trip^="archive-guest-"]')
    .first();
  await expect(pastRow).toBeVisible();
  await pastRow.click();
  await clickGearRow(guestPage, 'Pot 1');

  const sheet = guestPage.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByRole('button', { name: 'Collect', exact: true })
  ).toHaveCount(0);
  await expect(
    sheet.getByRole('button', { name: 'Bring aboard', exact: true })
  ).toHaveCount(0);
  await expect(
    sheet.getByRole('button', { name: 'Move here', exact: true })
  ).toHaveCount(0);
  await expect(
    sheet.getByRole('button', { name: 'Delete drop', exact: true })
  ).toHaveCount(0);
  await expect(sheet.getByLabel('Label')).toBeDisabled();
  await expect(sheet.getByRole('combobox', { name: 'Bait' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();

  const liveDrop = relay
    .rowsOf('sharedDrops')
    .find(
      (row) =>
        row['sessionId'] === sessionId && row['dropId'] === 'drop_rejoin_1'
    );
  expect(liveDrop?.['bait']).toBe('OriginalBait');
});

test('refuses to lose final drops from an ended source trip when switching crews while catch-up is blocked', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const source = await seedHostSession(relay, HOST, 'sess_switch_end_src', {
    dropId: 'drop_end_src_1',
    bait: 'Chicken'
  });
  const target = await seedHostSession(relay, HOST_TWO, 'sess_switch_end_dst');
  const guestContext = await makeContext();
  await relay.attachContext(guestContext, [], { blockClerk: true });

  const guestPage = await openPage(guestContext, `/?join=${source.code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Join trip' })
    .click();
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');

  relay.setCatchUpBlocked(source.sessionId, true);
  await relay.runMutation(HOST.userId, 'shared:applyOps', {
    sessionId: source.sessionId,
    membershipGen: 1,
    ops: [
      {
        opId: 'op_drop_end_src_2',
        op: {
          type: 'placeDrop',
          dropId: 'drop_end_src_2',
          gearId: 'gear_end_src_2',
          kind: 'pot',
          placedAt: Date.now(),
          position: { lat: -47.1234, lon: -128.6543, accuracyM: 6 },
          noPosition: null,
          label: 'South buoy',
          bait: 'Herring',
          depthFt: 55,
          notes: 'Final pot before end'
        }
      }
    ]
  });
  await relay.runMutation(HOST.userId, 'shared:endSession', {
    sessionId: source.sessionId,
    opId: 'op_end_src_trip',
    endedAt: Date.now()
  });

  await guestPage.goto(`/?join=${target.code}`);
  await expect(joinDialog(guestPage)).toBeVisible();
  await expect(joinDialog(guestPage)).toContainText(
    'Leaves current shared trip'
  );
  await joinDialog(guestPage)
    .getByRole('button', { name: 'Switch trip' })
    .click();

  await expect(joinDialog(guestPage).getByRole('alert')).toBeVisible();
  const srcGuestMembers = relay
    .rowsOf('sharedMembers')
    .filter(
      (row) =>
        row['sessionId'] === source.sessionId &&
        typeof row['userId'] === 'string' &&
        row['userId'].startsWith('guest:')
    );
  expect(srcGuestMembers).toHaveLength(1);
  expect(srcGuestMembers[0]?.['status']).toBe('active');
  expect(
    relay
      .rowsOf('sharedMembers')
      .filter(
        (row) =>
          row['sessionId'] === target.sessionId &&
          typeof row['userId'] === 'string' &&
          row['userId'].startsWith('guest:')
      )
  ).toHaveLength(0);

  relay.setCatchUpBlocked(source.sessionId, false);
  await joinDialog(guestPage)
    .getByRole('button', { name: /^(Switch trip|Join trip)$/ })
    .click();
  await expect(joinDialog(guestPage)).toBeHidden();
  await expect(crewButton(guestPage)).toHaveAccessibleName('Crew 2, live');

  await tabOf(guestPage, 'Past trips').click();
  const archiveRow = guestPage
    .locator(`button[data-trip^="archive-guest-f1-${source.sessionId}-"]`)
    .first();
  await expect(archiveRow).toBeVisible();
  await archiveRow.click();
  await expect(guestPage.getByRole('main')).toContainText('Pot 1');
  await expect(guestPage.getByRole('main')).toContainText('Pot 2');
});

test('immediately dismisses a dirty guest GearSheet on cross-tab account sign-in with zero draft disclosure', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const { code } = await seedHostSession(relay, HOST, 'sess_xtab_sheet', {
    dropId: 'drop_xtab_1',
    bait: 'Chicken'
  });
  const sharedContext = await makeContext();
  await relay.attachContext(sharedContext, [ACCOUNT_A]);

  const tab1 = await openPage(sharedContext, `/?join=${code}`);
  await expect(joinDialog(tab1)).toBeVisible();
  await joinDialog(tab1).getByRole('button', { name: 'Join trip' }).click();
  await expect(crewButton(tab1)).toHaveAccessibleName('Crew 2, live');

  await tabOf(tab1, 'Gear').click();
  await clickGearRow(tab1, 'Pot 1');
  const guestSheet = tab1.getByRole('dialog');
  await expect(guestSheet).toBeVisible();
  await guestSheet
    .getByRole('combobox', { name: 'Bait' })
    .fill('Private crew draft');

  const tab2 = await openPage(sharedContext, '/');
  await accountButton(tab2).click();
  const acct = accountDialog(tab2);
  await expect(acct).toBeVisible();
  await acct.getByRole('textbox', { name: /email/i }).fill(ACCOUNT_A.email);
  await acct.getByRole('button', { name: 'Send code' }).click();
  const leaveGate = tab2.getByRole('alertdialog', {
    name: 'Leave shared trip?'
  });
  if (await leaveGate.isVisible()) {
    await leaveGate.getByRole('button', { name: 'Leave trip' }).click();
  }
  await expect(acct.getByLabel('6-digit code')).toBeVisible();
  await acct.getByLabel('6-digit code').fill(ACCOUNT_A.code ?? '222222');
  await acct.getByRole('button', { name: 'Verify' }).click();
  await expect(acct).toContainText(ACCOUNT_A.email);

  await expect(
    tab1.getByRole('banner').getByRole('button', { name: 'Account, backed up' })
  ).toBeVisible({ timeout: 10_000 });
  await expect(tab1.getByRole('dialog')).toHaveCount(0);
  await expect(tab1.locator('body')).not.toContainText('Private crew draft');
});

test('automatically reconciles an abandoned preparedJoin on reload after tab closes before join response', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const { sessionId, code } = await seedHostSession(
    relay,
    HOST,
    'sess_interrupted_join',
    { dropId: 'drop_interrupted_1', bait: 'Mackerel' }
  );
  const guestContext = await makeContext();
  await relay.attachContext(guestContext, [], { blockClerk: true });

  const tab1 = await openPage(guestContext, `/?join=${code}`);
  await expect(joinDialog(tab1)).toBeVisible();
  await expect(joinDialog(tab1)).toContainText('1 crew');

  const heldJoin = relay.holdNextMutation('shared:joinSession');
  await joinDialog(tab1).getByRole('button', { name: 'Join trip' }).click();
  const { args } = await heldJoin.waitReached;
  const committed = await relay.runMutation<{ readonly kind: string }>(
    null,
    'shared:joinSession',
    args
  );
  expect(committed.kind).toBe('ok');
  const originalGuestId = strOf(
    (args['guestJoin'] as Record<string, unknown> | undefined)?.['guestId']
  );
  expect(originalGuestId).toMatch(/^guest:/);

  await tab1.close();
  heldJoin.release();

  const tab2 = await openPage(guestContext, '/');
  await waitReady(tab2);
  await expect(crewButton(tab2)).toHaveAccessibleName('Crew 2, live', {
    timeout: 10_000
  });
  await tabOf(tab2, 'Gear').click();
  await expect(tab2.getByRole('main')).toContainText('Pot 1');
  await expect(tab2.getByRole('main')).toContainText('Mackerel');

  const idb = await readIdbSyncKeys(tab2);
  expect(idb.guest?.credential?.guestId).toBe(originalGuestId);
  const activeMembers = relay
    .rowsOf('sharedMembers')
    .filter(
      (row) =>
        row['sessionId'] === sessionId &&
        typeof row['userId'] === 'string' &&
        row['userId'].startsWith('guest:') &&
        row['status'] === 'active'
    );
  expect(activeMembers).toHaveLength(1);
  expect(activeMembers[0]?.['userId']).toBe(originalGuestId);
});

test('archives the local solo trip when an interrupted guest join with endSoloTripId recovers on reload', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const { sessionId, code } = await seedHostSession(
    relay,
    HOST,
    'sess_interrupted_solo_end',
    { dropId: 'drop_solo_end_1', bait: 'Anchovy' }
  );
  const guestContext = await makeContext();
  await relay.attachContext(guestContext, [], { blockClerk: true });

  const tab1 = await openPage(guestContext, '/');
  await waitReady(tab1);
  await tab1.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(tab1)).toContainText('Pot 1 dropped');
  const beforeJoinIdb = await readIdbSyncKeys(tab1);
  expect(beforeJoinIdb.tripIds).toHaveLength(1);
  const soloTripId = beforeJoinIdb.tripIds[0] ?? '';
  expect(soloTripId).not.toBe('');

  await tab1.goto(`/?join=${code}`);
  await expect(joinDialog(tab1)).toBeVisible();
  await expect(joinDialog(tab1)).toContainText('1 crew');
  const endAndJoin = joinDialog(tab1).getByRole('button', {
    name: 'End current trip and join'
  });
  await expect(endAndJoin).toBeVisible();

  const heldJoin = relay.holdNextMutation('shared:joinSession');
  await endAndJoin.click();
  const { args } = await heldJoin.waitReached;
  const committed = await relay.runMutation<{ readonly kind: string }>(
    null,
    'shared:joinSession',
    args
  );
  expect(committed.kind).toBe('ok');
  const originalGuestId = strOf(
    (args['guestJoin'] as Record<string, unknown> | undefined)?.['guestId']
  );
  expect(originalGuestId).toMatch(/^guest:/);

  await tab1.close();
  heldJoin.release();

  const tab2 = await openPage(guestContext, '/');
  await waitReady(tab2);
  await expect(crewButton(tab2)).toHaveAccessibleName('Crew 2, live', {
    timeout: 10_000
  });
  await tabOf(tab2, 'Gear').click();
  await expect(tab2.getByRole('main')).toContainText('Anchovy');

  await tabOf(tab2, 'Past trips').click();
  const archivedSoloRow = tab2.locator(`button[data-trip="${soloTripId}"]`);
  await expect(archivedSoloRow).toBeVisible();
  await archivedSoloRow.click();
  await expect(tab2.getByRole('main')).toContainText('Pot 1');
  await expect(tab2.getByRole('main')).not.toContainText('Anchovy');

  await tabOf(tab2, 'Gear').click();
  await crewButton(tab2).click();
  await crewDialog(tab2).getByRole('button', { name: 'Leave trip' }).click();
  await tab2
    .getByRole('alertdialog', { name: 'Leave shared trip?' })
    .getByRole('button', { name: 'Leave trip' })
    .click();
  await expect(crewButton(tab2)).toHaveCount(0);

  await expect(tab2.getByRole('main')).toContainText('Nothing in the water');
  await expect(tab2.getByRole('main')).not.toContainText('Pot 1');

  const afterLeaveIdb = await readIdbSyncKeys(tab2);
  expect(afterLeaveIdb.guest?.credential).toBeNull();
  const activeMembers = relay
    .rowsOf('sharedMembers')
    .filter(
      (row) =>
        row['sessionId'] === sessionId &&
        typeof row['userId'] === 'string' &&
        row['userId'].startsWith('guest:') &&
        row['status'] === 'active'
    );
  expect(activeMembers).toHaveLength(0);
});

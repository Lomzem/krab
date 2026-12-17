import type { BrowserContext, Locator, Page } from '@playwright/test';
import {
  expectAccessibleInBothThemes,
  expectFocusTrapped
} from './accessibility';
import {
  CONVEX_ORIGIN,
  createConvexRelay,
  createRelayContext,
  openPage,
  type RelayContextHandle,
  type RelayUser
} from './convex-relay';
import { expect, positionReady, test as base, toastOf } from './fixtures';
import { animationsSettled } from './settled';

const HOST: RelayUser = {
  userId: 'user_host',
  email: 'host@example.com',
  code: '111111'
};
const CREW: RelayUser = {
  userId: 'user_crew',
  email: 'crew@example.com',
  code: '222222'
};
const OTHER: RelayUser = {
  userId: 'user_other',
  email: 'other@example.com',
  code: '333333'
};
const FOURTH: RelayUser = {
  userId: 'user_fourth',
  email: 'fourth@example.com',
  code: '444444'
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

test.skip(
  process.env.PUBLIC_CONVEX_URL !== CONVEX_ORIGIN,
  'Requires a build with fictional account services'
);

const tabOf = (page: Page, name: 'Map' | 'Gear' | 'Past trips') =>
  page.getByRole('tab', { name, exact: true });

const accountDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Account' });

const crewDialog = (page: Page) => page.getByRole('dialog', { name: 'Crew' });

const joinDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Join trip' });

const crewButton = (page: Page) =>
  page.getByRole('button', { name: /^Crew \d+/ });

const waitReady = async (page: Page) => {
  await expect(page.getByRole('button', { name: 'Drop pot' })).toBeVisible();
  await positionReady(page);
};

const signInEmailInOpenSheet = async (page: Page, user: RelayUser) => {
  const dialog = accountDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: /email/i }).fill(user.email);
  await dialog.getByRole('button', { name: 'Send code' }).click();
  await dialog.getByLabel('6-digit code').fill(user.code ?? '123456');
  await dialog.getByRole('button', { name: 'Verify' }).click();
};

const readCodeFromCrew = async (page: Page): Promise<string> => {
  const raw =
    (await crewDialog(page).locator('[data-invite-code]').textContent()) ?? '';
  return raw.replaceAll(/[^A-Z0-9]/gi, '');
};

const closeSheet = async (dialog: Locator) => {
  await dialog
    .getByRole('button', { name: 'Close' })
    .first()
    .click({ scroll: 'none' });
  await expect(dialog).toBeHidden();
};

const clickGearRow = (page: Page, label: string) =>
  page
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: label })
    .first()
    .click();

const fillNotes = async (sheet: Locator, text: string) => {
  const reveal = sheet.getByRole('button', { name: 'Add notes' });
  if (await reveal.isVisible()) await reveal.click();
  await sheet.getByLabel('Notes').fill(text);
};

const hasDropWithBait = (
  relay: ReturnType<typeof createConvexRelay>,
  bait: string
) => relay.rowsOf('sharedDrops').some((row) => row['bait'] === bait);

const hasDropInSession = (
  relay: ReturnType<typeof createConvexRelay>,
  sessionId: string
) => relay.rowsOf('sharedDrops').some((row) => row['sessionId'] === sessionId);

const flushUpdatesIfShown = async (page: Page) => {
  const updates = page.getByRole('button', { name: 'Show updates' });
  if (await updates.isVisible()) await updates.click();
};

const waitAndFlushUpdates = async (page: Page) => {
  const updates = page.getByRole('button', { name: 'Show updates' });
  await expect(updates).toBeVisible();
  await updates.click();
};

type SharedPair = {
  readonly relay: ReturnType<typeof createConvexRelay>;
  readonly hostContext: BrowserContext;
  readonly crewContext: BrowserContext;
  readonly hostHandle: RelayContextHandle;
  readonly crewHandle: RelayContextHandle;
  readonly hostPage: Page;
  readonly crewPage: Page;
  readonly code: string;
};

const setupSharedPair = async (
  makeContext: ContextFactory,
  options: { dropInitialPot?: boolean } = {}
): Promise<SharedPair> => {
  const relay = createConvexRelay();
  const hostContext = await makeContext();
  const crewContext = await makeContext();
  const hostHandle = await relay.attachContext(hostContext, [HOST], {
    initialSignedIn: HOST.userId
  });
  const crewHandle = await relay.attachContext(crewContext, [CREW, OTHER], {
    initialSignedIn: CREW.userId
  });

  const hostPage = await openPage(hostContext, '/');
  await waitReady(hostPage);
  await expect(
    hostPage
      .getByRole('banner')
      .getByRole('button', { name: 'Account, synced' })
  ).toBeVisible();
  if (options.dropInitialPot) {
    await hostPage.getByRole('button', { name: 'Drop pot' }).click();
    await expect(toastOf(hostPage)).toContainText('Pot 1 dropped');
  }
  await tabOf(hostPage, 'Gear').click();
  await hostPage.getByRole('button', { name: 'Share trip' }).click();
  if (options.dropInitialPot) {
    const confirm = hostPage.getByRole('alertdialog', {
      name: 'Share active trip?'
    });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Share trip' }).click();
  }
  await expect(crewDialog(hostPage)).toBeVisible();
  await expect(crewDialog(hostPage)).toContainText('Live');
  const code = await readCodeFromCrew(hostPage);
  expect(code).toHaveLength(6);
  await closeSheet(crewDialog(hostPage));

  const crewPage = await openPage(crewContext, `/?join=${code}`);
  await expect(joinDialog(crewPage)).toBeVisible();
  await expect(joinDialog(crewPage)).toContainText('1 crew');
  await joinDialog(crewPage).getByRole('button', { name: 'Join trip' }).click();
  await expect(joinDialog(crewPage)).toBeHidden();
  await expect(crewButton(crewPage)).toBeVisible();
  await expect(crewButton(hostPage)).toHaveAccessibleName(/^Crew 2, live$/);
  await expect(crewButton(crewPage)).toHaveAccessibleName(/^Crew 2, live$/);

  return {
    relay,
    hostContext,
    crewContext,
    hostHandle,
    crewHandle,
    hostPage,
    crewPage,
    code
  };
};

test('shares an active solo trip through sign-in, joins via OAuth link with code copy, and reopens Crew when already a member', async ({
  makeContext
}) => {
  const relay = createConvexRelay();
  const hostContext = await makeContext();
  const crewContext = await makeContext();
  await relay.attachContext(hostContext, [HOST]);
  await relay.attachContext(crewContext, [CREW]);

  const hostPage = await openPage(hostContext, '/');
  await waitReady(hostPage);
  await expect(crewButton(hostPage)).toHaveCount(0);

  await hostPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(hostPage)).toContainText('Pot 1 dropped');

  await tabOf(hostPage, 'Gear').click();
  await hostPage.getByRole('button', { name: 'Add gear' }).click();
  await hostPage.getByLabel('Gear name').fill('A1');
  await hostPage.getByRole('button', { name: 'Add pot', exact: true }).click();
  await expect(hostPage.getByRole('main')).toContainText('A1');

  await hostPage.getByRole('button', { name: 'Share trip' }).click();
  await signInEmailInOpenSheet(hostPage, HOST);

  const confirm = hostPage.getByRole('alertdialog', {
    name: 'Share active trip?'
  });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('Crew sees positions and notes');
  await confirm.getByRole('button', { name: 'Share trip' }).click();

  await expect(crewDialog(hostPage)).toBeVisible();
  await expect(crewDialog(hostPage)).toContainText('Live');
  const code = await readCodeFromCrew(hostPage);
  const formatted = `${code.slice(0, 3)}-${code.slice(3)}`;
  await closeSheet(crewDialog(hostPage));

  await tabOf(hostPage, 'Map').click();
  const mapCrew = crewButton(hostPage);
  await expect(mapCrew).toHaveAccessibleName('Crew 1, live');
  const box = await mapCrew.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);

  const crewPage = await crewContext.newPage();
  await crewPage.addInitScript(() => {
    localStorage.setItem('krab.location-explained', 'yes');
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
  await crewPage.goto(`/?join=${code}`);
  await expect(joinDialog(crewPage)).toBeVisible();
  await expect(joinDialog(crewPage)).toContainText(formatted);
  await joinDialog(crewPage).getByRole('button', { name: 'Copy code' }).click();
  await expect(joinDialog(crewPage)).toContainText('Code copied');
  const copied = await crewPage.evaluate(
    () => (window as { __copied?: string }).__copied
  );
  expect(copied).toBe(formatted);

  await joinDialog(crewPage).getByRole('button', { name: 'Sign in' }).click();
  await expect(accountDialog(crewPage)).toBeVisible();
  await accountDialog(crewPage)
    .getByRole('button', { name: 'Continue with Google' })
    .click();
  await crewPage.getByRole('link', { name: 'Return to Krab' }).click();

  await expect(joinDialog(crewPage)).toBeVisible();
  await expect(joinDialog(crewPage)).toContainText(/1 crew · 1 drop(?!s)/);
  await joinDialog(crewPage).getByRole('button', { name: 'Join trip' }).click();
  await expect(joinDialog(crewPage)).toBeHidden();
  await expect(crewButton(crewPage)).toHaveAccessibleName('Crew 2, live');
  await expect(crewButton(hostPage)).toHaveAccessibleName('Crew 2, live');

  await tabOf(crewPage, 'Gear').click();
  await expect(crewPage.getByRole('main')).toContainText('Pot 1');
  await expect(crewPage.getByRole('main')).toContainText('A1');

  await crewButton(crewPage).click();
  await expect(crewDialog(crewPage)).toBeVisible();
  await crewDialog(crewPage).getByLabel('Display name').fill('crew@bad');
  await crewDialog(crewPage).getByRole('button', { name: 'Save name' }).click();
  await expect(crewDialog(crewPage)).toContainText('No @ in name');

  await crewDialog(crewPage).getByLabel('Display name').fill('Skipper B');
  await crewDialog(crewPage).getByRole('button', { name: 'Save name' }).click();
  await expect(crewDialog(crewPage)).toContainText('Name saved');
  await closeSheet(crewDialog(crewPage));

  await crewButton(hostPage).click();
  await expect(crewDialog(hostPage)).toContainText('Skipper B');
  await closeSheet(crewDialog(hostPage));

  await crewPage.goto(`/?join=${code}`);
  await expect(crewDialog(crewPage)).toBeVisible();
  await expect(joinDialog(crewPage)).toBeHidden();
});

test('syncs live drops, roster renames with phone-local prep, catch, disjoint edits, and protects local Undo toast priority', async ({
  makeContext
}) => {
  const { hostPage, crewPage } = await setupSharedPair(makeContext);

  await hostPage.getByRole('button', { name: 'Add gear' }).click();
  await hostPage.getByLabel('Gear name').fill('R1');
  await hostPage.getByRole('button', { name: 'Add pot', exact: true }).click();
  await expect(hostPage.getByRole('main')).toContainText('R1');
  const addAgain = hostPage.getByRole('button', { name: 'Add gear' });
  if (await addAgain.isVisible()) await addAgain.click();
  await hostPage.getByLabel('Gear name').fill('R2');
  await hostPage.getByRole('button', { name: 'Add pot', exact: true }).click();
  await expect(hostPage.getByRole('main')).toContainText('R2');

  await tabOf(crewPage, 'Gear').click();
  await expect(crewPage.getByRole('main')).toContainText('R1');
  await expect(crewPage.getByRole('main')).toContainText('R2');

  await crewPage.getByRole('button', { name: /^R1\b/ }).first().click();
  const nextSheet = crewPage.getByRole('dialog', { name: 'R1' });
  await expect(nextSheet).toBeVisible();
  await nextSheet.getByLabel('Depth').fill('45');
  await nextSheet.getByRole('combobox', { name: 'Bait' }).fill('Squid');
  await nextSheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(nextSheet).toBeHidden();
  await expect(crewPage.getByRole('main')).toContainText('Squid');
  await expect(crewPage.getByRole('main')).toContainText('45 ft');
  await expect(hostPage.getByRole('main')).not.toContainText('Squid');

  await hostPage.getByRole('button', { name: /^R1\b/ }).first().click();
  const hostNextSheet = hostPage.getByRole('dialog', { name: 'R1' });
  await expect(hostNextSheet).toBeVisible();
  await hostNextSheet.getByRole('button', { name: 'Name and type' }).click();
  await hostNextSheet.getByLabel('Gear name', { exact: true }).fill('R10');
  await hostNextSheet
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(hostNextSheet).toBeHidden();
  await expect(hostPage.getByRole('main')).toContainText('R10');

  await expect(
    crewPage.getByRole('button', { name: 'Show updates' })
  ).toBeVisible();
  await crewPage.getByRole('button', { name: 'Show updates' }).click();
  await expect(crewPage.getByRole('main')).toContainText('R10');
  await expect(crewPage.getByRole('main')).toContainText('Squid');
  await expect(crewPage.getByRole('main')).toContainText('45 ft');

  await tabOf(crewPage, 'Map').click();
  await crewPage.getByRole('button', { name: 'Drop R10' }).click();
  await expect(toastOf(crewPage)).toContainText('R10 dropped');

  await tabOf(hostPage, 'Map').click();
  await hostPage.getByRole('button', { name: 'Drop R2' }).click();
  await expect(toastOf(hostPage)).toContainText('R2 dropped');
  await expect(
    toastOf(hostPage).getByRole('button', { name: 'Undo' })
  ).toBeVisible();

  await tabOf(crewPage, 'Gear').click();
  await flushUpdatesIfShown(crewPage);
  await clickGearRow(crewPage, 'R10');
  const crewSheet = crewPage.getByRole('dialog');
  await crewSheet.getByRole('button', { name: 'Collect' }).click();
  await crewSheet
    .getByRole('button', { name: 'One more Dungeness kept' })
    .click();
  await crewSheet
    .getByRole('button', { name: 'One more Dungeness kept' })
    .click();
  await crewSheet.getByRole('button', { name: 'Save catch' }).click();
  await expect(crewSheet).toBeHidden();

  await expect(toastOf(hostPage)).toContainText('R2 dropped');
  await expect(
    toastOf(hostPage).getByRole('button', { name: 'Undo' })
  ).toBeVisible();

  await tabOf(hostPage, 'Gear').click();
  await expect(hostPage.getByRole('main')).toContainText('R10');
  await expect(hostPage.getByRole('main')).toContainText('2 Dungeness kept');

  await clickGearRow(hostPage, 'R2');
  const hostSheet = hostPage.getByRole('dialog');
  await hostSheet.getByRole('combobox', { name: 'Bait' }).fill('Chicken');
  await hostSheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(hostSheet).toBeHidden();

  await waitAndFlushUpdates(crewPage);
  await clickGearRow(crewPage, 'R2');
  const crewPot = crewPage.getByRole('dialog');
  await crewPot.getByLabel('Depth').fill('60');
  await crewPot.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(crewPot).toBeHidden();

  await waitAndFlushUpdates(hostPage);
  await clickGearRow(hostPage, 'R2');
  await expect(
    hostPage.getByRole('dialog').getByRole('combobox', { name: 'Bait' })
  ).toHaveValue('Chicken');
  await expect(hostPage.getByRole('dialog').getByLabel('Depth')).toHaveValue(
    '60'
  );
});

test('handles open and offline conflicts with CAS Reapply/Keep latest, partner delete of dirty/clean sheets, and Undo refusal', async ({
  makeContext
}) => {
  const { relay, hostPage, crewPage, crewHandle, crewContext } =
    await setupSharedPair(makeContext, { dropInitialPot: true });

  await tabOf(hostPage, 'Map').click();
  await hostPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(hostPage)).toContainText('Pot 2 dropped');

  await tabOf(hostPage, 'Gear').click();
  await tabOf(crewPage, 'Gear').click();
  await expect(crewPage.getByRole('main')).toContainText('Pot 2');

  await clickGearRow(crewPage, 'Pot 1');
  const crewSheet = crewPage.getByRole('dialog');
  await fillNotes(crewSheet, 'Crew note');

  await clickGearRow(hostPage, 'Pot 1');
  const hostSheet = hostPage.getByRole('dialog');
  await fillNotes(hostSheet, 'Host note');
  await hostSheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(hostSheet).toBeHidden();

  await expect(crewSheet).toContainText('Updated by crew');
  await expect(crewSheet.getByLabel('Notes')).toHaveValue('Crew note');
  await crewSheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(crewSheet).toBeHidden();

  await expect(crewButton(crewPage)).toHaveAccessibleName(
    'Crew 2, edit conflict'
  );
  await crewPage.reload();
  await tabOf(crewPage, 'Gear').click();
  await expect(crewButton(crewPage)).toHaveAccessibleName(
    'Crew 2, edit conflict'
  );
  await clickGearRow(crewPage, 'Pot 1');
  await expect(crewPage.getByRole('dialog').getByLabel('Notes')).toHaveValue(
    'Host note'
  );
  await closeSheet(crewPage.getByRole('dialog'));

  await crewButton(crewPage).click();
  await expect(crewDialog(crewPage)).toContainText('Edit conflict');
  await crewDialog(crewPage)
    .getByRole('button', { name: 'Reapply', exact: true })
    .click();
  await expect(crewDialog(crewPage)).toContainText('Edit reapplied');
  await closeSheet(crewDialog(crewPage));

  await waitAndFlushUpdates(hostPage);
  await clickGearRow(hostPage, 'Pot 1');
  await expect(hostPage.getByRole('dialog').getByLabel('Notes')).toHaveValue(
    'Crew note'
  );
  await closeSheet(hostPage.getByRole('dialog'));

  crewHandle.setOffline(true);
  await crewContext.setOffline(true);
  await expect(crewButton(crewPage)).toHaveAccessibleName('Crew 2, offline');

  await clickGearRow(crewPage, 'Pot 2');
  await crewPage
    .getByRole('dialog')
    .getByRole('combobox', { name: 'Bait' })
    .fill('Herring');
  await crewPage
    .getByRole('dialog')
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(crewPage.getByRole('dialog')).toBeHidden();

  await clickGearRow(hostPage, 'Pot 2');
  await hostPage
    .getByRole('dialog')
    .getByRole('combobox', { name: 'Bait' })
    .fill('Sardine');
  await hostPage
    .getByRole('dialog')
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(hostPage.getByRole('dialog')).toBeHidden();
  await expect.poll(() => hasDropWithBait(relay, 'Sardine')).toBe(true);

  crewHandle.setOffline(false);
  await crewContext.setOffline(false);
  await expect(crewButton(crewPage)).toHaveAccessibleName(
    'Crew 2, edit conflict',
    { timeout: 10_000 }
  );
  await tabOf(crewPage, 'Map').click();
  await expect(crewButton(crewPage)).toHaveAccessibleName(
    'Crew 2, edit conflict'
  );
  await expect(
    crewButton(crewPage).locator('[data-crew-alert="conflict"]')
  ).toBeVisible();
  await crewButton(crewPage).click();
  const baitConflict = crewDialog(crewPage).locator(
    '[data-conflict-field="bait"]'
  );
  await expect(baitConflict.locator('[data-conflict-draft]')).toHaveText(
    'Herring'
  );
  await expect(baitConflict.locator('[data-conflict-crew]')).toHaveText(
    'Sardine'
  );
  await crewDialog(crewPage)
    .getByRole('button', { name: 'Keep latest', exact: true })
    .click();
  await expect(crewDialog(crewPage)).not.toContainText('Edit conflict');
  await closeSheet(crewDialog(crewPage));

  await tabOf(crewPage, 'Gear').click();
  await flushUpdatesIfShown(crewPage);
  await clickGearRow(crewPage, 'Pot 2');
  await expect(
    crewPage.getByRole('dialog').getByRole('combobox', { name: 'Bait' })
  ).toHaveValue('Sardine');

  await clickGearRow(hostPage, 'Pot 2');
  await hostPage
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete drop' })
    .click();
  await expect(hostPage.getByRole('dialog')).toBeHidden();
  await expect(crewPage.getByRole('dialog')).toBeHidden();

  await flushUpdatesIfShown(crewPage);
  await clickGearRow(crewPage, 'Pot 1');
  const dirtySheet = crewPage.getByRole('dialog');
  await fillNotes(dirtySheet, 'Keep my draft');

  await clickGearRow(hostPage, 'Pot 1');
  await hostPage
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete drop' })
    .click();
  await expect(hostPage.getByRole('dialog')).toBeHidden();

  await expect(dirtySheet.getByRole('alert')).toContainText('Removed by crew');
  await expect(dirtySheet.getByLabel('Notes')).toHaveValue('Keep my draft');
  await dirtySheet
    .getByRole('alert')
    .getByRole('button', { name: 'Close' })
    .click();
  await expect(dirtySheet).toBeHidden();

  await tabOf(hostPage, 'Map').click();
  await hostPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(hostPage)).toContainText('Pot 3 dropped');

  await waitAndFlushUpdates(crewPage);
  await expect(crewPage.getByRole('main')).toContainText('Pot 3');
  await clickGearRow(crewPage, 'Pot 3');
  await crewPage
    .getByRole('dialog')
    .getByRole('combobox', { name: 'Bait' })
    .fill('Mackerel');
  await crewPage
    .getByRole('dialog')
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(crewPage.getByRole('dialog')).toBeHidden();

  await toastOf(hostPage).getByRole('button', { name: 'Undo' }).click();
  await expect(toastOf(hostPage)).toContainText("Couldn't undo, gear changed");
  await tabOf(hostPage, 'Gear').click();
  await expect(hostPage.getByRole('main')).toContainText('Pot 3');
});

test('converges offline bursts, enforces host remove rotation with two-account isolation, member leave/switch, and host end trip', async ({
  makeContext
}) => {
  const {
    relay,
    hostContext,
    crewContext,
    hostHandle,
    crewHandle,
    hostPage,
    crewPage,
    code: initialCode
  } = await setupSharedPair(makeContext, { dropInitialPot: true });

  await tabOf(hostPage, 'Map').click();
  await tabOf(crewPage, 'Map').click();

  hostHandle.setOffline(true);
  crewHandle.setOffline(true);
  await hostContext.setOffline(true);
  await crewContext.setOffline(true);
  await expect(crewButton(hostPage)).toHaveAccessibleName('Crew 2, offline');
  await expect(crewButton(crewPage)).toHaveAccessibleName('Crew 2, offline');

  await hostPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(hostPage)).toContainText('Pot 2 dropped');
  await crewPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(crewPage)).toContainText('dropped');

  hostHandle.setOffline(false);
  crewHandle.setOffline(false);
  await hostContext.setOffline(false);
  await crewContext.setOffline(false);
  await expect(crewButton(hostPage)).toHaveAccessibleName('Crew 2, live', {
    timeout: 10_000
  });
  await expect(crewButton(crewPage)).toHaveAccessibleName('Crew 2, live', {
    timeout: 10_000
  });

  await tabOf(hostPage, 'Gear').click();
  await tabOf(crewPage, 'Gear').click();
  await expect(hostPage.getByRole('main')).toContainText('Pot 3');
  await expect(crewPage.getByRole('main')).toContainText('Pot 3');

  crewHandle.setOffline(true);
  await crewContext.setOffline(true);
  await expect(crewButton(crewPage)).toHaveAccessibleName('Crew 2, offline');
  await clickGearRow(crewPage, 'Pot 1');
  await fillNotes(crewPage.getByRole('dialog'), 'Offline edit');
  await crewPage
    .getByRole('dialog')
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(crewPage.getByRole('dialog')).toBeHidden();

  await crewButton(hostPage).click();
  await expect(crewDialog(hostPage)).toBeVisible();
  await crewDialog(hostPage)
    .getByRole('button', { name: /^Remove / })
    .click();
  const removeConfirm = hostPage.getByRole('alertdialog', {
    name: /^Remove /
  });
  await expect(removeConfirm).toBeVisible();
  await removeConfirm.getByRole('button', { name: 'Remove' }).click();
  await expect(removeConfirm).toBeHidden();
  const rotatedCode = await readCodeFromCrew(hostPage);
  expect(rotatedCode).toHaveLength(6);
  expect(rotatedCode).not.toBe(initialCode);
  await closeSheet(crewDialog(hostPage));

  crewHandle.setOffline(false);
  await crewContext.setOffline(false);
  await expect(crewPage.getByRole('main')).toContainText('Unsent edits', {
    timeout: 10_000
  });
  await expect(crewButton(crewPage)).toHaveCount(0);

  await crewPage.getByRole('button', { name: 'Join trip' }).click();
  await joinDialog(crewPage).getByLabel('Trip code').fill(rotatedCode);
  await joinDialog(crewPage)
    .getByRole('button', { name: 'Check code' })
    .click();
  await expect(joinDialog(crewPage)).toContainText('Removed from trip');
  await closeSheet(joinDialog(crewPage));

  await crewPage
    .getByRole('banner')
    .getByRole('button', { name: /^Account/ })
    .click();
  await accountDialog(crewPage)
    .getByRole('button', { name: 'Sign out' })
    .click();
  await signInEmailInOpenSheet(crewPage, OTHER);
  await expect(accountDialog(crewPage)).toContainText(OTHER.email);
  await expect(accountDialog(crewPage)).not.toContainText('Unsent edits');
  await closeSheet(accountDialog(crewPage));
  await expect(crewPage.getByRole('main')).not.toContainText('Unsent edits');
  await tabOf(crewPage, 'Past trips').click();
  await expect(crewPage.getByRole('main')).not.toContainText('Pot 1');

  await tabOf(crewPage, 'Gear').click();
  await crewPage.getByRole('button', { name: 'Join trip' }).click();
  await joinDialog(crewPage).getByLabel('Trip code').fill(rotatedCode);
  await joinDialog(crewPage)
    .getByRole('button', { name: 'Check code' })
    .click();
  await joinDialog(crewPage).getByRole('button', { name: 'Join trip' }).click();
  await expect(crewButton(crewPage)).toHaveAccessibleName('Crew 2, live');

  await crewButton(crewPage).click();
  await crewDialog(crewPage)
    .getByRole('button', { name: 'Leave trip' })
    .click();
  const leaveConfirm = crewPage.getByRole('alertdialog', {
    name: 'Leave shared trip?'
  });
  await leaveConfirm.getByRole('button', { name: 'Leave trip' }).click();
  await expect(crewButton(crewPage)).toHaveCount(0);
  await expect(crewButton(hostPage)).toHaveAccessibleName('Crew 1, live');

  await crewPage.getByRole('button', { name: 'Join trip' }).click();
  await joinDialog(crewPage).getByLabel('Trip code').fill(rotatedCode);
  await joinDialog(crewPage)
    .getByRole('button', { name: 'Check code' })
    .click();
  await joinDialog(crewPage).getByRole('button', { name: 'Join trip' }).click();
  await expect(crewButton(crewPage)).toHaveAccessibleName('Crew 2, live');

  const second = await relay.runMutation<{
    kind: string;
    snapshot?: { session: { inviteCode: string } };
  }>(FOURTH.userId, 'shared:createSession', {
    opId: 'op_fourth_create',
    sessionId: 'sess_fourth',
    displayName: 'Skipper D'
  });
  const secondCode = second.snapshot?.session.inviteCode ?? '';
  expect(secondCode).toHaveLength(6);

  await crewPage.goto(`/?join=${secondCode}`);
  await expect(joinDialog(crewPage)).toBeVisible();
  await joinDialog(crewPage)
    .getByRole('button', { name: 'Switch trip' })
    .click();
  await expect(joinDialog(crewPage)).toBeHidden();
  await expect(crewButton(crewPage)).toHaveAccessibleName('Crew 2, live');
  await expect(crewButton(hostPage)).toHaveAccessibleName('Crew 1, live');

  await crewButton(hostPage).click();
  await crewDialog(hostPage).getByRole('button', { name: 'End trip' }).click();
  const endDialog = hostPage.getByRole('alertdialog', { name: 'End trip?' });
  await expect(endDialog).toBeVisible();
  await endDialog.getByRole('button', { name: 'End trip' }).click();
  await expect(endDialog).toBeHidden();
  await expect(crewButton(hostPage)).toHaveCount(0);
  await expect(toastOf(hostPage)).toContainText('Trip ended');

  await crewPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(crewPage)).toContainText('Pot 1 dropped');
  await expect.poll(() => hasDropInSession(relay, 'sess_fourth')).toBe(true);

  crewHandle.setOffline(true);
  await crewContext.setOffline(true);
  await expect(crewButton(crewPage)).toHaveAccessibleName('Crew 2, offline');
  await crewPage.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(crewPage)).toContainText('Pot 2 dropped');
  await tabOf(crewPage, 'Gear').click();
  await clickGearRow(crewPage, 'Pot 1');
  await fillNotes(crewPage.getByRole('dialog'), 'Unsent offline note');
  await crewPage
    .getByRole('dialog')
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(crewPage.getByRole('dialog')).toBeHidden();

  await relay.runMutation(FOURTH.userId, 'shared:endSession', {
    sessionId: 'sess_fourth',
    opId: 'op_fourth_end',
    endedAt: Date.now()
  });
  crewHandle.setOffline(false);
  await crewContext.setOffline(false);
  await expect(crewPage.getByRole('main')).toContainText('Unsent edits · 2', {
    timeout: 10_000
  });
  await expect(crewButton(crewPage)).toHaveCount(0);

  await crewPage.getByRole('button', { name: 'Share trip' }).click();
  await expect(crewDialog(crewPage)).toBeVisible();
  await expect(crewDialog(crewPage)).toContainText('Unsent edits');
  await expect(crewDialog(crewPage)).toContainText('2 unsent');
  const recoveryItems = crewDialog(crewPage).locator('[data-recovery-item]');
  await expect(recoveryItems).toHaveCount(2);
  await expect(
    recoveryItems.filter({ hasText: 'Pot 1' }).filter({ hasText: 'Notes' })
  ).toHaveCount(1);
  await expect(
    recoveryItems.filter({ hasText: 'Pot 2' }).filter({ hasText: 'Drop' })
  ).toHaveCount(1);
  await crewDialog(crewPage)
    .getByRole('button', { name: 'Dismiss', exact: true })
    .click();
  await expect(recoveryItems).toHaveCount(0);
  await expect(crewDialog(crewPage)).not.toContainText('Unsent edits');
  await closeSheet(crewDialog(crewPage));
});

test('passes WCAG 2.2 AA, focus trap, and responsive geometry on CrewSheet, JoinTripSheet, and compact viewports', async ({
  makeContext
}) => {
  const { hostPage, crewPage, code } = await setupSharedPair(makeContext, {
    dropInitialPot: true
  });

  await crewButton(hostPage).click();
  await expect(crewDialog(hostPage)).toBeVisible();
  await expectAccessibleInBothThemes(hostPage);
  await expectFocusTrapped(hostPage, crewDialog(hostPage));
  await hostPage.keyboard.press('Escape');
  await expect(crewDialog(hostPage)).toBeHidden();
  await expect(crewButton(hostPage)).toBeFocused();

  await crewPage.setViewportSize({ width: 320, height: 640 });
  await tabOf(crewPage, 'Gear').click();
  await hostPage.getByRole('button', { name: 'Add gear' }).click();
  await hostPage.getByLabel('Gear name').fill('B1');
  await hostPage.getByRole('button', { name: 'Add pot', exact: true }).click();
  const updates = crewPage.getByRole('button', { name: 'Show updates' });
  await expect(updates).toBeVisible();
  const overflow320 = await crewPage.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  );
  expect(overflow320).toBe(false);
  const crewBox = await crewButton(crewPage).boundingBox();
  const updatesBox = await updates.boundingBox();
  expect(crewBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(updatesBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect((crewBox?.x ?? 0) + (crewBox?.width ?? 0)).toBeLessThanOrEqual(
    (updatesBox?.x ?? 0) + 1
  );

  await hostPage.setViewportSize({ width: 852, height: 300 });
  await tabOf(hostPage, 'Map').click();
  const mapCanvas = hostPage.locator('canvas').first();
  await expect(mapCanvas).toBeVisible();
  const canvasBox = await mapCanvas.boundingBox();
  expect(canvasBox?.height ?? 0).toBeGreaterThanOrEqual(120);
  const mapCrewBox = await crewButton(hostPage).boundingBox();
  expect(mapCrewBox?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(mapCrewBox?.height ?? 0).toBeGreaterThanOrEqual(44);

  const soloContext = await makeContext();
  const soloRelay = createConvexRelay();
  await soloRelay.attachContext(soloContext, [OTHER], {
    initialSignedIn: OTHER.userId
  });
  const soloPage = await openPage(soloContext, '/');
  await waitReady(soloPage);
  await soloPage.setViewportSize({ width: 320, height: 640 });
  await tabOf(soloPage, 'Gear').click();
  const shareBtn = soloPage.getByRole('button', { name: 'Share trip' });
  const joinBtn = soloPage.getByRole('button', { name: 'Join trip' });
  await expect(shareBtn).toBeVisible();
  await expect(joinBtn).toBeVisible();
  const soloOverflow = await soloPage.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  );
  expect(soloOverflow).toBe(false);
  const shareBox = await shareBtn.boundingBox();
  const joinBox = await joinBtn.boundingBox();
  expect(shareBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(joinBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect((shareBox?.x ?? 0) + (shareBox?.width ?? 0)).toBeLessThanOrEqual(
    (joinBox?.x ?? 0) + 1
  );

  await joinBtn.click();
  await expect(joinDialog(soloPage)).toBeVisible();
  await joinDialog(soloPage).getByLabel('Trip code').fill(code);
  await expectAccessibleInBothThemes(soloPage);
  await expectFocusTrapped(soloPage, joinDialog(soloPage));
  await soloPage.keyboard.press('Escape');
  await expect(joinDialog(soloPage)).toBeHidden();
  await expect(joinBtn).toBeFocused();

  await soloPage.goto(`/?join=${code}`);
  await expect(joinDialog(soloPage)).toBeVisible();
  await expect(joinDialog(soloPage)).toContainText('Code not found');
  await animationsSettled(soloPage);
  const copyBtn = joinDialog(soloPage).getByRole('button', {
    name: 'Copy code'
  });
  const changeBtn = joinDialog(soloPage).getByRole('button', {
    name: 'Change code'
  });
  await expect(copyBtn).toBeVisible();
  await expect(changeBtn).toBeVisible();
  const copyNarrow = await copyBtn.boundingBox();
  const changeNarrow = await changeBtn.boundingBox();
  expect(copyNarrow?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(copyNarrow?.height ?? 0).toBeLessThanOrEqual(52);
  expect(changeNarrow?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(changeNarrow?.height ?? 0).toBeLessThanOrEqual(52);
  expect((copyNarrow?.y ?? 0) + (copyNarrow?.height ?? 0)).toBeLessThanOrEqual(
    (changeNarrow?.y ?? 0) + 1
  );

  await soloPage.setViewportSize({ width: 393, height: 852 });
  await animationsSettled(soloPage);
  const copyPhone = await copyBtn.boundingBox();
  const changePhone = await changeBtn.boundingBox();
  expect(copyPhone?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(copyPhone?.height ?? 0).toBeLessThanOrEqual(52);
  expect(changePhone?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(changePhone?.height ?? 0).toBeLessThanOrEqual(52);
  expect(
    Math.abs((copyPhone?.y ?? 0) - (changePhone?.y ?? 0))
  ).toBeLessThanOrEqual(1);
  expect((copyPhone?.x ?? 0) + (copyPhone?.width ?? 0)).toBeLessThanOrEqual(
    (changePhone?.x ?? 0) + 1
  );
});

test('guards concurrent crew roster rename with opening revision and handles remote removal while NextDropSheet is open', async ({
  makeContext
}) => {
  const { hostPage, crewPage } = await setupSharedPair(makeContext);

  await hostPage.getByRole('button', { name: 'Add gear' }).click();
  await hostPage.getByRole('button', { name: 'Add several' }).click();
  await hostPage.getByLabel('Gear names', { exact: true }).fill('M1\nM2\nM3');
  await hostPage
    .getByRole('button', { name: 'Add 3 pots', exact: true })
    .click();
  await expect(hostPage.getByRole('main')).toContainText('M3');

  await tabOf(crewPage, 'Gear').click();
  await expect(crewPage.getByRole('main')).toContainText('M3');

  await crewPage.getByRole('button', { name: /^M1\b/ }).first().click();
  const crewNext = crewPage.getByRole('dialog', { name: 'M1' });
  await expect(crewNext).toBeVisible();
  await crewNext.getByRole('button', { name: 'Name and type' }).click();
  await crewNext.getByLabel('Gear name', { exact: true }).fill('M1 crew');

  await hostPage.getByRole('button', { name: /^M1\b/ }).first().click();
  const hostNext = hostPage.getByRole('dialog', { name: 'M1' });
  await expect(hostNext).toBeVisible();
  await hostNext.getByRole('button', { name: 'Name and type' }).click();
  await hostNext.getByLabel('Gear name', { exact: true }).fill('M1 host');
  await hostNext.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(hostNext).toBeHidden();
  await expect(hostPage.getByRole('main')).toContainText('M1 host');

  await expect(crewNext.getByLabel('Gear name', { exact: true })).toHaveValue(
    'M1 crew'
  );
  await crewNext.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(crewNext).toBeHidden();
  await expect(crewButton(crewPage)).toHaveAccessibleName(
    'Crew 2, edit conflict'
  );
  await expect(hostPage.getByRole('main')).toContainText('M1 host');
  await crewButton(crewPage).click();
  await crewDialog(crewPage)
    .getByRole('button', { name: 'Keep latest', exact: true })
    .click();
  await closeSheet(crewDialog(crewPage));

  await flushUpdatesIfShown(crewPage);
  await crewPage.getByRole('button', { name: /^M2\b/ }).first().click();
  const cleanNext = crewPage.getByRole('dialog', { name: 'M2' });
  await expect(cleanNext).toBeVisible();
  await hostPage.getByRole('button', { name: /^M2\b/ }).first().click();
  const hostRemoveM2 = hostPage.getByRole('dialog', { name: 'M2' });
  await hostRemoveM2.getByRole('button', { name: 'Name and type' }).click();
  await hostRemoveM2.getByRole('button', { name: 'Remove M2' }).click();
  await hostPage
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Remove', exact: true })
    .click();
  await expect(hostRemoveM2).toBeHidden();
  await expect(cleanNext).toBeHidden();

  await flushUpdatesIfShown(crewPage);
  await crewPage.getByRole('button', { name: /^M3\b/ }).first().click();
  const dirtyNext = crewPage.getByRole('dialog', { name: 'M3' });
  await expect(dirtyNext).toBeVisible();
  await dirtyNext.getByRole('combobox', { name: 'Bait' }).fill('Squid');
  await hostPage.getByRole('button', { name: /^M3\b/ }).first().click();
  const hostRemoveM3 = hostPage.getByRole('dialog', { name: 'M3' });
  await hostRemoveM3.getByRole('button', { name: 'Name and type' }).click();
  await hostRemoveM3.getByRole('button', { name: 'Remove M3' }).click();
  await hostPage
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Remove', exact: true })
    .click();
  await expect(hostRemoveM3).toBeHidden();
  await expect(dirtyNext.getByRole('alert')).toContainText('Removed by crew');
  await dirtyNext
    .getByRole('alert')
    .getByRole('button', { name: 'Close' })
    .click();
  await expect(dirtyNext).toBeHidden();
});

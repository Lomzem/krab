import { always, eventually, now } from '@antithesishq/bombadil';
import {
  actions,
  extract,
  weighted,
  type ActionTemplate
} from '@antithesishq/bombadil/browser';
import {
  activeDialog,
  fillDialogField,
  invokeRunnerControl,
  revealButton
} from './dom-actions.ts';
import { buttonsIn, clickOf, ui, valueByLabel } from './snapshot.ts';

const water = extract(({ document: doc, window: win }) => {
  const dialog = activeDialog(doc);
  const text = dialog?.innerText.replaceAll(/\s+/g, ' ') ?? '';
  const buttons = buttonsIn(doc, win, dialog ?? doc);
  const has = (name: string) => buttons.some((b) => b.label === name);
  const field = (label: RegExp) =>
    dialog ? valueByLabel(dialog, doc, label) : '';
  const latitude = field(/^Latitude/);
  const scheduled = text.includes('30 min · Alarm');
  return {
    buttons,
    offlineMap:
      !win.navigator.onLine &&
      [...doc.querySelectorAll<HTMLElement>('[role="status"]')].some(
        (element) => element.innerText.trim() === 'Saved map'
      ),
    alarm: has('30 min'),
    due: has('Snooze 10 min') && has('Acknowledge'),
    scheduled,
    snoozed: scheduled && text.includes('30 min in the water'),
    elapsed: text.includes('40 min in the water'),
    acknowledged: text.includes('Acknowledged'),
    corrected:
      latitude === '-47.129' &&
      has('Restore original') &&
      text.includes('Manual position · Moved marker'),
    correcting: has('Save position'),
    latitude,
    reason: field(/^Reason/),
    planned:
      text.includes('1 of 1 selected') &&
      (/\bPick up (?:[A-Z][a-z]{2} \d{1,2}, )?(?:1[0-2]|[1-9]):[0-5]\d [AP]M\b/.test(
        text
      ) ||
        (/\bReady (?:[A-Z][a-z]{2} \d{1,2}, )?(?:1[0-2]|[1-9]):[0-5]\d [AP]M\b/.test(
          text
        ) &&
          /\bWait [1-9]\d* min\b/.test(text))),
    skipped: text.includes('0 of 1 selected') && text.includes('Skipped'),
    recording:
      has('Pause tracking') &&
      text.includes('Launch') &&
      /[1-9]\d* positions?/.test(text),
    paused: has('Resume tracking') && text.includes('Launch'),
    downloaded: has('Show saved map') && text.includes('Saved area'),
    nearby:
      !win.navigator.onLine && has('Save changes') && has('Open crew file'),
    disclosure: text.includes('pending positions and notes'),
    offline: !win.navigator.onLine
  };
});

export const safeWaterTools = always(
  () =>
    ui.current.uncaughtCount === 0 &&
    ui.current.consoleErrorCount === 0 &&
    ui.current.leakedCoordUrls.length === 0 &&
    ui.current.horizontalOverflowPx <= 1
);
export const discloseBeforeSharing = always(
  () => !water.current.nearby || water.current.disclosure
);

const checkAfter = (action: RegExp, condition: () => boolean) =>
  always(() =>
    now(() => action.test(ui.current.lastActionSummary)).implies(
      eventually(condition).within(3, 'seconds')
    )
  );

export const nearbyFilesAvailable = checkAfter(
  /^Click:Nearby sync$/,
  () => water.current.nearby
).and(checkAfter(/^Click:Clear & hide$/, () => !water.current.nearby));
export const trackingKeepsLaunch = checkAfter(
  /^Click:(Start|Resume) tracking$/,
  () => water.current.recording
).and(checkAfter(/^Click:Pause tracking$/, () => water.current.paused));
export const areaStored = checkAfter(
  /^Click:Download area$/,
  () => water.current.downloaded
).and(checkAfter(/^Click:Map$/, () => water.current.offlineMap));
export const plannerRecounts = checkAfter(
  /^Click:1 · Pot 1/,
  () => water.current.skipped
);
export const dueAlarm = checkAfter(/waitForAlarm/, () => water.current.due)
  .and(
    checkAfter(
      /^Click:Snooze 10 min$/,
      () => water.current.snoozed && !water.current.due
    )
  )
  .and(
    checkAfter(
      /^Click:Acknowledge$/,
      () => water.current.acknowledged && !water.current.due
    )
  );
export const correctionPreservesSoak = checkAfter(
  /^Click:Save position$/,
  () =>
    water.current.corrected &&
    water.current.acknowledged &&
    water.current.elapsed
);

const press = (name: RegExp): ActionTemplate => {
  const button = water.current.buttons.find((b) => name.test(b.label));
  if (!button) return 'Wait';
  return button.target ? clickOf(button.target) : revealButton(button.label);
};

const milestones = [
  'skipped',
  'paused',
  'downloaded',
  'snoozed',
  'corrected',
  'nearby',
  'offlineMap'
] as const;
const visited = new Set<(typeof milestones)[number]>();
let disconnecting = false;
const mapTools = (): ActionTemplate[] => {
  const state = water.current;
  switch (ui.current.topDialogTitle) {
    case 'Map tools': {
      const options: ActionTemplate[] = [];
      if (!visited.has('skipped') || state.offline)
        options.push(press(/^Pickup planner/));
      if (!visited.has('paused') || state.offline)
        options.push(press(/^Boat tracking/));
      if (!visited.has('downloaded') || state.offline)
        options.push(press(/^Offline maps/));
      return options.length ? options : [press(/^Close$/)];
    }
    case 'Pickup planner':
      if (state.skipped) return [press(/^Back to map tools$/)];
      return [state.planned ? press(/^1 · Pot 1/) : 'Wait'];
    case 'Boat tracking':
      if (state.recording) return [press(/^Pause tracking$/)];
      if (state.paused && state.offline)
        return [press(/^Back to map tools$/), press(/^Resume tracking$/)];
      if (state.paused) return [press(/^Back to map tools$/)];
      return [press(/^Start tracking$/)];
    case 'Offline maps':
      if (state.downloaded) return [press(/^Back to map tools$/)];
      return [state.offline ? 'Wait' : press(/^Download area$/)];
    default:
      return [press(/^Map tools/)];
  }
};

const gearDetails = (): ActionTemplate => {
  const state = water.current;
  if (state.corrected) return press(/^Close$/);
  if (state.acknowledged) {
    if (!state.correcting) return press(/^Correct position$/);
    if (state.latitude !== '-47.129')
      return fillDialogField('Latitude', '-47.129', true);
    if (state.reason !== 'Moved marker')
      return fillDialogField('Reason', 'Moved marker', true);
    return press(/^Save position$/);
  }
  if (state.due)
    return visited.has('snoozed')
      ? press(/^Acknowledge$/)
      : press(/^Snooze 10 min$/);
  if (state.scheduled) return invokeRunnerControl('waitForAlarm');
  return state.alarm ? press(/^30 min$/) : press(/^Soak alarm$/);
};

const switchTab = (name: string): ActionTemplate => {
  const target = ui.current.targets.tabs.find((tab) => tab.label === name);
  return target ? clickOf(target) : 'Wait';
};

const nextActions = (): ActionTemplate[] => {
  const snap = ui.current;
  if (snap.dialogAnimating) return ['Wait'];
  const state = water.current;
  for (const key of milestones) {
    if (state[key]) visited.add(key);
  }
  if (snap.activeTab === 'Map') {
    if (state.offline && !visited.has('offlineMap')) return ['Wait'];
    if (
      !state.offline &&
      snap.dialogCount === 0 &&
      visited.has('skipped') &&
      visited.has('paused') &&
      visited.has('downloaded')
    )
      return [switchTab('Gear')];
    return mapTools();
  }
  if (snap.gearSheetOpen) return [gearDetails()];
  if (!visited.has('corrected')) {
    const pot = snap.targets.inWaterRows.at(0);
    return [pot ? clickOf(pot) : 'Wait'];
  }
  if (!state.offline) {
    if (disconnecting) return ['Wait'];
    disconnecting = true;
    return [invokeRunnerControl('goOffline')];
  }
  if (snap.crewSheetOpen) {
    if (state.nearby) return [press(/^Clear & hide$/)];
    return [visited.has('nearby') ? press(/^Close$/) : press(/^Nearby sync$/)];
  }
  if (visited.has('nearby')) return [switchTab('Map')];
  return [snap.targets.crewButton ? clickOf(snap.targets.crewButton) : 'Wait'];
};

export const waterExplorer = actions(() =>
  weighted(
    nextActions().map((action): [number, ActionTemplate] => [1, action])
  ).generate()
);

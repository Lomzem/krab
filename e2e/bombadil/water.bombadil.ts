import { always, eventually, now } from '@antithesishq/bombadil';
import {
  actions,
  extract,
  weighted,
  type ActionTemplate
} from '@antithesishq/bombadil/browser';
import {
  activeDialog,
  invokeRunnerControl,
  revealButton
} from './dom-actions.ts';
import { buttonsIn, clickOf, ui } from './snapshot.ts';

const water = extract(({ document: doc, window: win }) => {
  const dialog = activeDialog(doc);
  const text = dialog?.innerText.replaceAll(/\s+/g, ' ') ?? '';
  const buttons = buttonsIn(doc, win, dialog ?? doc);
  const has = (name: string) => buttons.some((b) => b.label === name);
  return {
    buttons,
    offlineMap:
      !win.navigator.onLine &&
      [...doc.querySelectorAll<HTMLElement>('[role="status"]')].some(
        (element) => element.innerText.trim() === 'Saved map'
      ),
    planned:
      text.includes('1 of 1 selected') &&
      /\bPick up (?:[A-Z][a-z]{2} \d{1,2}, )?(?:1[0-2]|[1-9]):[0-5]\d [AP]M\b/.test(
        text
      ),
    skipped: text.includes('0 of 1 selected') && text.includes('Skipped'),
    recording:
      has('Pause tracking') &&
      text.includes('Launch') &&
      /[1-9]\d* positions?/.test(text),
    paused: has('Resume tracking') && text.includes('Launch'),
    downloaded: has('Show saved map') && text.includes('Saved area'),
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

const checkAfter = (action: RegExp, condition: () => boolean) =>
  always(() =>
    now(() => action.test(ui.current.lastActionSummary)).implies(
      eventually(condition).within(3, 'seconds')
    )
  );

export const trackingKeepsLaunch = checkAfter(
  /^Click:(Start|Resume) tracking$/,
  () => water.current.recording
).and(checkAfter(/^Click:Pause tracking$/, () => water.current.paused));
export const areaStored = checkAfter(
  /^Click:Download area$/,
  () => water.current.downloaded
).and(checkAfter(/goOffline/, () => water.current.offlineMap));
export const plannerRecounts = checkAfter(
  /^Click:1 · Pot 1/,
  () => water.current.skipped
);

const press = (name: RegExp): ActionTemplate => {
  const button = water.current.buttons.find((b) => name.test(b.label));
  if (!button) return 'Wait';
  return button.target ? clickOf(button.target) : revealButton(button.label);
};

const milestones = ['skipped', 'paused', 'downloaded', 'offlineMap'] as const;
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

const nextActions = (): ActionTemplate[] => {
  const snap = ui.current;
  if (snap.dialogAnimating) return ['Wait'];
  const state = water.current;
  for (const key of milestones) {
    if (state[key]) visited.add(key);
  }
  if (state.offline && !visited.has('offlineMap')) return ['Wait'];
  if (
    !state.offline &&
    snap.dialogCount === 0 &&
    visited.has('skipped') &&
    visited.has('paused') &&
    visited.has('downloaded')
  ) {
    if (disconnecting) return ['Wait'];
    disconnecting = true;
    return [invokeRunnerControl('goOffline')];
  }
  return mapTools();
};

export const waterExplorer = actions(() =>
  weighted(
    nextActions().map((action): [number, ActionTemplate] => [1, action])
  ).generate()
);

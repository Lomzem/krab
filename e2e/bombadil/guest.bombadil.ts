import { always, eventually, next, now } from '@antithesishq/bombadil';
import {
  actions,
  weighted,
  type ActionTemplate
} from '@antithesishq/bombadil/browser';
import { fillDialogField } from './dom-actions.ts';
import { clickOf, ui, type UiSnapshot } from './snapshot.ts';

const GUEST_DISPLAY_NAME = 'Guest Deck';
const GUEST_DIRTY_NOTE = 'Guest draft note';

type GuestProgress = {
  joinedAsGuest: boolean;
  nextDropChecked: boolean;
  droppedAsGuest: boolean;
  dirtyEdited: boolean;
  keptEditing: boolean;
  discardedDraft: boolean;
  renamedAsGuest: boolean;
  reloadedAsGuest: boolean;
  resumedAfterReload: boolean;
  leftTrip: boolean;
  pastArchiveInspected: boolean;
  pastDropOpened: boolean;
};

const progress: GuestProgress = {
  joinedAsGuest: false,
  nextDropChecked: false,
  droppedAsGuest: false,
  dirtyEdited: false,
  keptEditing: false,
  discardedDraft: false,
  renamedAsGuest: false,
  reloadedAsGuest: false,
  resumedAfterReload: false,
  leftTrip: false,
  pastArchiveInspected: false,
  pastDropOpened: false
};

const isCrewLive = (snap: UiSnapshot): boolean =>
  snap.crewButtonLabel?.includes('live') ?? false;

const updateProgress = (snap: UiSnapshot): void => {
  if (isCrewLive(snap)) {
    progress.joinedAsGuest = true;
    if (progress.reloadedAsGuest) progress.resumedAfterReload = true;
  }
  if (snap.nextDropOpen) progress.nextDropChecked = true;
  if (
    progress.joinedAsGuest &&
    !progress.leftTrip &&
    /dropped/i.test(snap.toastText)
  ) {
    progress.droppedAsGuest = true;
  }
  if (
    snap.gearSheetOpen &&
    !snap.pastTripDetailOpen &&
    snap.gearSheetValues.notes === GUEST_DIRTY_NOTE
  ) {
    progress.dirtyEdited = true;
  }
  if (snap.lastActionSummary === 'Click:Keep editing') {
    progress.keptEditing = true;
  }
  if (snap.lastActionSummary === 'Click:Discard changes') {
    progress.discardedDraft = true;
  }
  if (snap.crewNameSaved) progress.renamedAsGuest = true;
  if (snap.lastActionSummary === 'Reload' && progress.renamedAsGuest) {
    progress.reloadedAsGuest = true;
  }
  if (
    progress.resumedAfterReload &&
    snap.lastActionSummary === 'Click:Leave trip' &&
    snap.dialogCount === 0
  ) {
    progress.leftTrip = true;
  }
  if (
    progress.resumedAfterReload &&
    snap.crewButtonLabel === null &&
    snap.dialogCount === 0 &&
    snap.activeTab === 'Past trips' &&
    snap.pastTripListCount > 0
  ) {
    progress.leftTrip = true;
  }
  if (progress.leftTrip && snap.pastTripDetailOpen && snap.gearSheetOpen) {
    progress.pastArchiveInspected = true;
    progress.pastDropOpened = true;
  }
};

const isExplicitDraftTransition = (summary: string): boolean =>
  summary.startsWith('Custom:fillDialogField') ||
  summary.startsWith('TypeText:') ||
  summary === 'Click:Save' ||
  summary === 'Click:Save catch' ||
  summary === 'Click:Retry save' ||
  summary === 'Click:Done' ||
  summary === 'Click:Close' ||
  summary === 'Click:Discard changes' ||
  summary === 'Click:Delete drop' ||
  summary === 'Click:Collect' ||
  summary === 'Click:Undo collect' ||
  summary === 'Click:Refresh' ||
  summary === 'PressKey:27' ||
  summary === 'Back' ||
  summary === 'Reload' ||
  /drop .* again/i.test(summary);

const isSubmitTransition = (summary: string): boolean =>
  summary === 'Click:Save' ||
  summary === 'Click:Save catch' ||
  summary === 'Click:Retry save' ||
  summary === 'Click:Done' ||
  summary === 'Click:Discard changes' ||
  summary === 'Click:Delete drop' ||
  /drop .* again/i.test(summary);

export const noUncaughtErrors = always(
  () => ui.current.uncaughtCount === 0 && ui.current.consoleErrorCount === 0
);

export const noCoordinateLeakage = always(
  () => ui.current.leakedCoordUrls.length === 0
);

export const noClerkLoadedDuringGuest = always(
  () => ui.current.clerkResourceUrls.length === 0
);

export const sheetFocusAndNarrowGeometry = always(
  () => ui.current.horizontalOverflowPx <= 1
).and(
  always(() =>
    now(() => ui.current.dialogCount > 0).implies(
      eventually(
        () =>
          ui.current.dialogCount === 0 ||
          (ui.current.focusInDialogStack &&
            ui.current.topDialogHasExit &&
            ui.current.clippedSheetControls.length === 0)
      ).within(1500, 'milliseconds')
    )
  )
);

export const preparationSingleFullWidthSave = always(() =>
  now(() => ui.current.nextDropOpen && !ui.current.dialogAnimating).implies(
    now(
      () =>
        ui.current.nextDropSaveCount === 1 &&
        ui.current.nextDropSaveWidthDeltaPx <= 2 &&
        ui.current.nextDropDepthShortcutsValid
    )
  )
);

const draftNotSilentlyWiped = always(() => {
  const before = ui.current;
  const sheetStable =
    before.gearSheetOpen &&
    !before.pastTripDetailOpen &&
    !before.unsavedConfirmOpen &&
    !isSubmitTransition(before.lastActionSummary);
  const frozenTitle = before.gearSheetTitle;
  const frozenNotes = before.gearSheetValues.notes;
  return now(() => sheetStable).implies(
    next(() => {
      const after = ui.current;
      if (isExplicitDraftTransition(after.lastActionSummary)) return true;
      return (
        after.gearSheetOpen &&
        after.gearSheetTitle === frozenTitle &&
        after.gearSheetValues.notes === frozenNotes
      );
    })
  );
});

const dirtyCloseRequiresDecision = always(() => {
  const before = ui.current;
  const dirtyOpen =
    before.gearSheetOpen &&
    !before.pastTripDetailOpen &&
    before.gearSheetDirty &&
    !before.unsavedConfirmOpen &&
    !before.gearSheetHasInvalidCatch &&
    !before.gearSheetHasInvalidDepth &&
    !isSubmitTransition(before.lastActionSummary);
  return now(() => dirtyOpen).implies(
    next(() => {
      const after = ui.current;
      const attemptedClose =
        after.lastActionSummary === 'Click:Close' ||
        after.lastActionSummary === 'PressKey:27';
      if (!attemptedClose) return true;
      return after.unsavedConfirmOpen || after.gearSheetOpen;
    })
  );
});

export const dirtyDraftRequiresDecision = draftNotSilentlyWiped.and(
  dirtyCloseRequiresDecision
);

export const pastGuestArchiveReadOnly = always(
  () =>
    !ui.current.pastTripDetailOpen ||
    (!ui.current.pastTripHasActiveOnlyControls &&
      !ui.current.pastDropHasDeleteDrop)
);

const confirmActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (snap.unsavedConfirmOpen) {
    if (snap.targets.confirmKeepEditing && !progress.keptEditing) {
      choices.push([20, clickOf(snap.targets.confirmKeepEditing)]);
      return choices;
    }
    if (snap.targets.confirmDiscardChanges) {
      choices.push([20, clickOf(snap.targets.confirmDiscardChanges)]);
      return choices;
    }
  }
  if (snap.targets.confirmGo && progress.resumedAfterReload) {
    choices.push([20, clickOf(snap.targets.confirmGo)]);
    return choices;
  }
  if (snap.targets.confirmKeep) {
    choices.push([10, clickOf(snap.targets.confirmKeep)]);
  }
  return choices;
};

const joinSheetActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  if (snap.targets.joinConfirm) {
    return [
      [24, clickOf(snap.targets.joinConfirm)],
      [1, 'Wait']
    ];
  }
  return [[4, 'Wait']];
};

const crewSheetActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (!progress.renamedAsGuest) {
    if (snap.crewDisplayNameValue !== GUEST_DISPLAY_NAME) {
      choices.push([
        22,
        fillDialogField('Display name', GUEST_DISPLAY_NAME, false)
      ]);
      return choices;
    }
    if (snap.targets.crewSaveName) {
      choices.push([22, clickOf(snap.targets.crewSaveName)]);
      return choices;
    }
  }
  if (
    progress.resumedAfterReload &&
    !progress.leftTrip &&
    snap.targets.crewLeaveTrip
  ) {
    choices.push([22, clickOf(snap.targets.crewLeaveTrip)]);
    return choices;
  }
  if (snap.targets.dialogClose) {
    choices.push([18, clickOf(snap.targets.dialogClose)]);
  }
  return choices;
};

const nextDropActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (snap.nextDropValues.bait === '') {
    choices.push([16, fillDialogField('Bait', 'Squid', false)]);
  }
  if (snap.nextDropValues.depth === '') {
    choices.push([16, fillDialogField('Depth', '45', false)]);
  }
  if (snap.targets.dialogSave) {
    choices.push([18, clickOf(snap.targets.dialogSave)]);
  }
  if (snap.targets.dialogClose) {
    choices.push([4, clickOf(snap.targets.dialogClose)]);
  }
  return choices;
};

const gearSheetActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (snap.pastTripDetailOpen) {
    if (snap.targets.dialogSave) {
      choices.push([16, clickOf(snap.targets.dialogSave)]);
    }
    if (snap.targets.dialogClose) {
      choices.push([12, clickOf(snap.targets.dialogClose)]);
    }
    return choices;
  }
  if (!progress.keptEditing || !progress.discardedDraft) {
    if (snap.gearSheetValues.notes !== GUEST_DIRTY_NOTE) {
      choices.push([20, fillDialogField('Notes', GUEST_DIRTY_NOTE, false)]);
      return choices;
    }
    if (snap.targets.dialogClose) {
      choices.push([20, clickOf(snap.targets.dialogClose)]);
      return choices;
    }
  }
  if (snap.targets.dialogClose) {
    choices.push([14, clickOf(snap.targets.dialogClose)]);
  }
  return choices;
};

const postLeaveActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (snap.activeTab !== 'Past trips') {
    const pastTab = snap.targets.tabs.find((t) => t.label === 'Past trips');
    if (pastTab) {
      choices.push([22, clickOf(pastTab)]);
      return choices;
    }
  }
  if (!snap.pastTripDetailOpen) {
    const firstPast = snap.targets.pastTripRows.at(0) ?? null;
    if (firstPast) {
      choices.push([22, clickOf(firstPast)]);
      return choices;
    }
  }
  if (snap.pastTripDetailOpen && !progress.pastDropOpened) {
    const firstDrop = snap.targets.pastDropRows.at(0) ?? null;
    if (firstDrop) {
      choices.push([22, clickOf(firstDrop)]);
      return choices;
    }
  }
  for (const tab of snap.targets.tabs) {
    if (tab.label !== snap.activeTab) choices.push([4, clickOf(tab)]);
  }
  if (snap.targets.backToPastList) {
    choices.push([4, clickOf(snap.targets.backToPastList)]);
  }
  return choices;
};

const activeGuestActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (!progress.nextDropChecked) {
    if (snap.activeTab !== 'Map') {
      const mapTab = snap.targets.tabs.find((t) => t.label === 'Map');
      if (mapTab) return [[20, clickOf(mapTab)]];
    }
    if (snap.targets.nextDropButton) {
      return [[22, clickOf(snap.targets.nextDropButton)]];
    }
  }
  if (!progress.droppedAsGuest) {
    if (snap.activeTab !== 'Map') {
      const mapTab = snap.targets.tabs.find((t) => t.label === 'Map');
      if (mapTab) return [[20, clickOf(mapTab)]];
    }
    if (snap.targets.dropButton) {
      return [[22, clickOf(snap.targets.dropButton)]];
    }
  }
  if (!progress.keptEditing || !progress.discardedDraft) {
    if (snap.activeTab !== 'Gear') {
      const gearTab = snap.targets.tabs.find((t) => t.label === 'Gear');
      if (gearTab) return [[20, clickOf(gearTab)]];
    }
    const row = snap.targets.inWaterRows.at(0) ?? null;
    if (row) return [[22, clickOf(row)]];
  }
  if (!progress.renamedAsGuest && snap.targets.crewButton) {
    return [[22, clickOf(snap.targets.crewButton)]];
  }
  if (progress.renamedAsGuest && !progress.reloadedAsGuest) {
    return [[22, 'Reload']];
  }
  if (
    progress.resumedAfterReload &&
    !progress.leftTrip &&
    snap.targets.crewButton
  ) {
    return [[22, clickOf(snap.targets.crewButton)]];
  }
  for (const tab of snap.targets.tabs) {
    if (tab.label !== snap.activeTab) choices.push([4, clickOf(tab)]);
  }
  return choices;
};

const screenActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  if (snap.targets.turnOnLocation) {
    return [
      [20, clickOf(snap.targets.turnOnLocation)],
      [1, 'Wait']
    ];
  }
  if (snap.targets.saveWithoutPosition) {
    return [
      [10, clickOf(snap.targets.saveWithoutPosition)],
      [4, 'Wait']
    ];
  }
  if (progress.leftTrip || (progress.resumedAfterReload && !isCrewLive(snap))) {
    return postLeaveActions(snap);
  }
  if (isCrewLive(snap)) return activeGuestActions(snap);
  return [[4, 'Wait']];
};

export const guestExplorer = actions(() => {
  const snap = ui.current;
  updateProgress(snap);
  if (snap.dialogAnimating) return weighted([[1, 'Wait']]).generate();
  if (snap.topDialogRole === 'alertdialog') {
    return weighted(confirmActions(snap)).generate();
  }
  if (snap.joinSheetOpen) return weighted(joinSheetActions(snap)).generate();
  if (snap.crewSheetOpen) return weighted(crewSheetActions(snap)).generate();
  if (snap.nextDropOpen) return weighted(nextDropActions(snap)).generate();
  if (snap.gearSheetOpen) return weighted(gearSheetActions(snap)).generate();
  if (snap.dialogCount > 0 && snap.targets.dialogClose) {
    return weighted([
      [14, clickOf(snap.targets.dialogClose)],
      [2, 'Wait']
    ]).generate();
  }
  return weighted(screenActions(snap)).generate();
});

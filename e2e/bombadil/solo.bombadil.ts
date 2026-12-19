import { always, eventually, next, now } from '@antithesishq/bombadil';
import {
  actions,
  weighted,
  type ActionTemplate
} from '@antithesishq/bombadil/browser';
import { fillDialogField } from './dom-actions.ts';
import { clickOf, ui, type FormValues, type UiSnapshot } from './snapshot.ts';

type SoloProgress = {
  visitedMap: boolean;
  visitedGear: boolean;
  visitedPast: boolean;
  nextDropOpened: boolean;
  nextDropSaved: boolean;
  droppedCount: number;
  gearSheetOpened: boolean;
  dirtyEdited: boolean;
  unsavedSeen: boolean;
  keptEditing: boolean;
  discarded: boolean;
  collected: boolean;
  invalidCatchEntered: boolean;
  invalidCatchSaveBlocked: boolean;
  validCatchSaved: boolean;
  endedTrip: boolean;
  pastTripInspected: boolean;
  pastDropOpened: boolean;
  undoUsed: boolean;
  lastToast: string;
};

const progress: SoloProgress = {
  visitedMap: false,
  visitedGear: false,
  visitedPast: false,
  nextDropOpened: false,
  nextDropSaved: false,
  droppedCount: 0,
  gearSheetOpened: false,
  dirtyEdited: false,
  unsavedSeen: false,
  keptEditing: false,
  discarded: false,
  collected: false,
  invalidCatchEntered: false,
  invalidCatchSaveBlocked: false,
  validCatchSaved: false,
  endedTrip: false,
  pastTripInspected: false,
  pastDropOpened: false,
  undoUsed: false,
  lastToast: ''
};

const updateProgress = (snap: UiSnapshot): void => {
  if (snap.activeTab === 'Map') progress.visitedMap = true;
  if (snap.activeTab === 'Gear') progress.visitedGear = true;
  if (snap.activeTab === 'Past trips') progress.visitedPast = true;
  if (snap.nextDropOpen) progress.nextDropOpened = true;
  if (snap.nextDropReady) progress.nextDropSaved = true;
  if (snap.toastText !== '' && snap.toastText !== progress.lastToast) {
    progress.lastToast = snap.toastText;
    if (/dropped/i.test(snap.toastText)) progress.droppedCount += 1;
    if (/Trip ended/i.test(snap.toastText)) progress.endedTrip = true;
    if (/removed/i.test(snap.toastText)) progress.undoUsed = true;
  }
  if (snap.gearSheetOpen) {
    progress.gearSheetOpened = true;
    if (snap.gearSheetDirty) progress.dirtyEdited = true;
    if (!snap.gearSheetHasCollect && !snap.pastTripDetailOpen) {
      progress.collected = true;
    }
    if (snap.gearSheetHasInvalidCatch) progress.invalidCatchEntered = true;
    if (
      snap.gearSheetHasInvalidCatch &&
      (snap.lastActionSummary === 'Click:Save catch' ||
        snap.lastActionSummary === 'Click:Save')
    ) {
      progress.invalidCatchSaveBlocked = true;
    }
    if (snap.pastTripDetailOpen) progress.pastDropOpened = true;
  }
  if (snap.unsavedConfirmOpen) progress.unsavedSeen = true;
  if (
    snap.lastActionSummary === 'Click:Keep editing' &&
    snap.gearSheetOpen &&
    snap.gearSheetValues.bait !== ''
  ) {
    progress.keptEditing = true;
  }
  if (snap.lastActionSummary === 'Click:Discard changes') {
    progress.discarded = true;
  }
  if (
    snap.lastActionSummary === 'Click:Save catch' &&
    !snap.gearSheetHasInvalidCatch &&
    progress.collected
  ) {
    progress.validCatchSaved = true;
  }
  if (snap.pastTripDetailOpen) progress.pastTripInspected = true;
  if (snap.pastTripListCount > 0) progress.endedTrip = true;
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
  summary === 'Click:Clear preparation' ||
  summary === 'Click:Clear catch' ||
  summary === 'Click:Nothing caught' ||
  summary === 'Click:One more Dungeness kept' ||
  summary === 'Click:One fewer Dungeness kept' ||
  summary === 'Click:Add notes' ||
  summary === 'Click:Refresh' ||
  summary === 'PressKey:27' ||
  summary === 'Back' ||
  summary === 'Reload' ||
  /^Click:(Details|Last soak)\b/.test(summary) ||
  /^Click:-?\d+(?:\.\d+)? ft$/.test(summary) ||
  /drop .* again/i.test(summary);

const mapTarget = (snap: UiSnapshot) =>
  snap.targets.tabs.find((tab) => tab.label === 'Map');

const dropReady = () =>
  ui.current.dialogCount === 0 &&
  ui.current.activeTab === 'Map' &&
  ui.current.dropAvailable;

export const returnToDrop = always(() =>
  now(
    () => ui.current.dialogCount === 0 && ui.current.activeTab !== null
  ).implies(
    eventually(() => {
      const snap = ui.current;
      if (snap.dialogCount > 0) return true;
      if (!snap.panelExplained) return false;
      return snap.activeTab === 'Map'
        ? snap.dropAvailable || snap.savingDrop
        : mapTarget(snap) !== undefined;
    }).within(1500, 'milliseconds')
  )
)
  .and(
    always(() =>
      now(
        () => ui.current.lastActionSummary === 'Click:Discard changes'
      ).implies(eventually(dropReady).within(3, 'seconds'))
    )
  )
  .and(
    always(() =>
      now(() => ui.current.savingDrop).implies(
        eventually(() => !ui.current.savingDrop).within(5, 'seconds')
      )
    )
  );

const tabContentReady = (snap: UiSnapshot, targetTab: string): boolean =>
  snap.activeTab === targetTab && snap.appUsable;

export const noUncaughtErrors = always(
  () => ui.current.uncaughtCount === 0 && ui.current.consoleErrorCount === 0
);

export const noCoordinateLeakage = always(
  () => ui.current.leakedCoordUrls.length === 0
);

export const appUsableAndSingleTabPanel = eventually(() => ui.current.appUsable)
  .within(5, 'seconds')
  .and(always(() => ui.current.visibleTabPanelCount <= 1))
  .and(
    always(() => {
      const summary = ui.current.lastActionSummary;
      const chosen =
        summary === 'Click:Map' ||
        summary === 'Click:Gear' ||
        summary === 'Click:Past trips'
          ? summary.slice(6)
          : null;
      return now(() => chosen !== null && ui.current.dialogCount === 0).implies(
        eventually(
          () => chosen === null || tabContentReady(ui.current, chosen)
        ).within(3, 'seconds')
      );
    })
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
    !before.unsavedConfirmOpen &&
    !isSubmitTransition(before.lastActionSummary);
  const frozenTitle = before.gearSheetTitle;
  const frozenLabel = before.gearSheetValues.label;
  const frozenBait = before.gearSheetValues.bait;
  const frozenDepth = before.gearSheetValues.depth;
  const frozenNotes = before.gearSheetValues.notes;
  const wasInWater =
    before.gearSheetHasCollect && !before.gearSheetHasDropAgain;
  const wasCollected =
    before.gearSheetHasDropAgain && !before.gearSheetHasCollect;
  return now(() => sheetStable).implies(
    next(() => {
      const after = ui.current;
      if (isExplicitDraftTransition(after.lastActionSummary)) return true;
      const collectLanded =
        wasInWater && after.gearSheetHasDropAgain && !after.gearSheetHasCollect;
      const undoCollectLanded =
        wasCollected &&
        after.gearSheetHasCollect &&
        !after.gearSheetHasDropAgain;
      if (collectLanded || undoCollectLanded) return true;
      return (
        after.gearSheetOpen &&
        after.gearSheetTitle === frozenTitle &&
        after.gearSheetValues.label === frozenLabel &&
        after.gearSheetValues.bait === frozenBait &&
        after.gearSheetValues.depth === frozenDepth &&
        after.gearSheetValues.notes === frozenNotes
      );
    })
  );
});

const isSubmitTransition = (summary: string): boolean =>
  summary === 'Click:Save' ||
  summary === 'Click:Save catch' ||
  summary === 'Click:Retry save' ||
  summary === 'Click:Done' ||
  summary === 'Click:Discard changes' ||
  summary === 'Click:Delete drop' ||
  /drop .* again/i.test(summary);

const dirtyCloseRequiresDecision = always(() => {
  const before = ui.current;
  const dirtyOpen =
    before.gearSheetOpen &&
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
      return after.unsavedConfirmOpen;
    })
  );
});

const waitForRestoredDraft = (frozenTitle: string, frozenValues: FormValues) =>
  eventually(
    () =>
      ui.current.gearSheetOpen &&
      !ui.current.unsavedConfirmOpen &&
      ui.current.gearSheetTitle === frozenTitle &&
      ui.current.gearSheetValues.label === frozenValues.label &&
      ui.current.gearSheetValues.bait === frozenValues.bait &&
      ui.current.gearSheetValues.depth === frozenValues.depth &&
      ui.current.gearSheetValues.notes === frozenValues.notes
  ).within(2, 'seconds');

const checkKeepEditingNext = (frozenTitle: string, frozenValues: FormValues) =>
  now(() => ui.current.lastActionSummary === 'Click:Keep editing').implies(
    waitForRestoredDraft(frozenTitle, frozenValues)
  );

const keepEditingRestoresDraft = always(() => {
  const before = ui.current;
  const confirmingGear = before.unsavedConfirmOpen && before.gearSheetOpen;
  const frozenTitle = before.gearSheetTitle;
  const frozenValues: FormValues = { ...before.gearSheetValues };
  return now(() => confirmingGear).implies(
    next(() => checkKeepEditingNext(frozenTitle, frozenValues))
  );
});

const waitForDiscardedDraft = () =>
  eventually(
    () =>
      !ui.current.unsavedConfirmOpen &&
      (!ui.current.gearSheetOpen || !ui.current.gearSheetDirty) &&
      !ui.current.nextDropOpen
  ).within(2, 'seconds');

const checkDiscardNext = () =>
  now(() => ui.current.lastActionSummary === 'Click:Discard changes').implies(
    waitForDiscardedDraft()
  );

const discardDropsDraft = always(() => {
  const before = ui.current;
  const confirmingAny =
    before.unsavedConfirmOpen && (before.gearSheetOpen || before.nextDropOpen);
  return now(() => confirmingAny).implies(next(checkDiscardNext));
});

const typedDraftMatches = always(() => {
  const snap = ui.current;
  if (!snap.gearSheetOpen || snap.pastTripDetailOpen) return true;
  if (
    snap.lastActionSummary ===
    'Custom:fillDialogField:["Label","Red marker",false]'
  ) {
    return snap.gearSheetValues.label === 'Red marker';
  }
  if (
    snap.lastActionSummary ===
    'Custom:fillDialogField:["Notes","Draft soak note",false]'
  ) {
    return snap.gearSheetValues.notes === 'Draft soak note';
  }
  return true;
});

export const dirtyDraftRequiresDecision = typedDraftMatches
  .and(draftNotSilentlyWiped)
  .and(dirtyCloseRequiresDecision)
  .and(keepEditingRestoresDraft)
  .and(discardDropsDraft);

export const catchValidationCoherent = always(() => {
  const before = ui.current;
  const invalidOpen = before.gearSheetOpen && before.gearSheetHasInvalidCatch;
  return now(() => invalidOpen).implies(
    now(() => before.gearSheetValidationText !== '').and(
      next(() => {
        const after = ui.current;
        const triedSave =
          after.lastActionSummary === 'Click:Save catch' ||
          after.lastActionSummary === 'Click:Save';
        if (!triedSave) return true;
        return after.gearSheetOpen && after.gearSheetValidationText !== '';
      })
    )
  );
});

export const singleActiveDeploymentPerGear = always(
  () =>
    !(ui.current.activeTab === 'Gear' && ui.current.gearFilterAll) ||
    ui.current.duplicateActiveGearNames.length === 0
);

export const pastTripsIsolated = always(
  () =>
    !ui.current.pastTripDetailOpen || !ui.current.pastTripHasActiveOnlyControls
);

const confirmActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (snap.unsavedConfirmOpen) {
    if (snap.targets.confirmKeepEditing) {
      choices.push([
        progress.keptEditing ? 3 : 14,
        clickOf(snap.targets.confirmKeepEditing)
      ]);
    }
    if (snap.targets.confirmDiscardChanges) {
      choices.push([
        progress.keptEditing && !progress.discarded ? 14 : 4,
        clickOf(snap.targets.confirmDiscardChanges)
      ]);
    }
    return choices;
  }
  if (snap.targets.confirmGo) {
    choices.push([
      progress.endedTrip ? 4 : 14,
      clickOf(snap.targets.confirmGo)
    ]);
  }
  if (snap.targets.confirmKeep) {
    choices.push([2, clickOf(snap.targets.confirmKeep)]);
  }
  return choices;
};

const nextDropActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  const vals = snap.nextDropValues;
  if (vals.label === '') {
    choices.push([8, fillDialogField('Label', 'Red float', false)]);
    choices.push([2, fillDialogField('Label', 'constructor', false)]);
  }
  if (vals.bait === '') {
    choices.push([8, fillDialogField('Bait', 'Squid', false)]);
    choices.push([3, fillDialogField('Bait', 'Herring', false)]);
  }
  if (vals.depth === '') {
    choices.push([7, fillDialogField('Depth', '45', false)]);
    choices.push([5, fillDialogField('Depth', '0', false)]);
    choices.push([3, fillDialogField('Depth', '60', false)]);
  }
  if (vals.notes === '') {
    choices.push([3, fillDialogField('Notes', 'North kelp edge', false)]);
  }
  for (const shortcut of snap.targets.dialogDepthShortcuts) {
    choices.push([3, clickOf(shortcut)]);
  }
  if (snap.targets.dialogSave) {
    const ready = vals.bait !== '' || vals.depth !== '' || vals.label !== '';
    choices.push([ready ? 14 : 3, clickOf(snap.targets.dialogSave)]);
  }
  if (snap.targets.dialogClearPrep) {
    choices.push([
      progress.nextDropSaved ? 2 : 1,
      clickOf(snap.targets.dialogClearPrep)
    ]);
  }
  if (snap.targets.dialogClose) {
    choices.push([2, clickOf(snap.targets.dialogClose)]);
  }
  return choices;
};

const gearSheetActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (snap.pastTripDetailOpen) {
    if (snap.targets.dialogClose) {
      choices.push([10, clickOf(snap.targets.dialogClose)]);
    }
    choices.push([4, { PressKey: { code: 27 } }]);
    return choices;
  }
  if (snap.gearSheetHasCollect) {
    const needDirty = !progress.keptEditing || !progress.discarded;
    if (needDirty && !snap.gearSheetDirty) {
      if (snap.gearSheetValues.bait === '') {
        choices.push([14, fillDialogField('Bait', 'Squid', false)]);
      } else {
        choices.push([8, fillDialogField('Label', 'Red marker', false)]);
        choices.push([4, fillDialogField('Notes', 'Draft soak note', false)]);
      }
    } else if (needDirty && snap.gearSheetDirty) {
      if (snap.targets.dialogClose) {
        choices.push([14, clickOf(snap.targets.dialogClose)]);
      }
      choices.push([8, { PressKey: { code: 27 } }]);
    } else if (snap.targets.dialogCollect) {
      choices.push([
        progress.collected ? 4 : 16,
        clickOf(snap.targets.dialogCollect)
      ]);
    }
    if (snap.targets.dialogSave && snap.gearSheetDirty) {
      choices.push([4, clickOf(snap.targets.dialogSave)]);
    }
    if (snap.targets.dialogClose) {
      choices.push([2, clickOf(snap.targets.dialogClose)]);
    }
    return choices;
  }
  if (!progress.invalidCatchSaveBlocked) {
    if (!snap.gearSheetHasInvalidCatch) {
      choices.push([16, fillDialogField('Dungeness kept', '1.5', true)]);
      choices.push([6, fillDialogField('Dungeness kept', '-2', true)]);
    } else if (snap.targets.dialogSave) {
      choices.push([18, clickOf(snap.targets.dialogSave)]);
    }
  } else if (snap.gearSheetHasInvalidCatch) {
    choices.push([16, fillDialogField('Dungeness kept', '2', true)]);
  } else if (!progress.validCatchSaved) {
    if (snap.gearSheetCatch.dungenessKept === '') {
      if (snap.targets.dialogMoreDungeness) {
        choices.push([14, clickOf(snap.targets.dialogMoreDungeness)]);
      }
      choices.push([10, fillDialogField('Dungeness kept', '2', true)]);
    } else if (snap.targets.dialogSave) {
      choices.push([16, clickOf(snap.targets.dialogSave)]);
    }
  } else {
    if (snap.targets.dialogMoreDungeness) {
      choices.push([4, clickOf(snap.targets.dialogMoreDungeness)]);
    }
    if (snap.targets.dialogNothingCaught) {
      choices.push([3, clickOf(snap.targets.dialogNothingCaught)]);
    }
    if (snap.targets.dialogDropAgain) {
      choices.push([4, clickOf(snap.targets.dialogDropAgain)]);
    }
    if (snap.targets.dialogSave) {
      choices.push([6, clickOf(snap.targets.dialogSave)]);
    }
    if (snap.targets.dialogClose) {
      choices.push([5, clickOf(snap.targets.dialogClose)]);
    }
  }
  if (snap.targets.dialogReleasedToggle) {
    choices.push([2, clickOf(snap.targets.dialogReleasedToggle)]);
  }
  if (snap.targets.dialogUndoCollect) {
    choices.push([
      progress.validCatchSaved ? 2 : 1,
      clickOf(snap.targets.dialogUndoCollect)
    ]);
  }
  return choices;
};

const tabChoices = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [];
  const needGear =
    progress.droppedCount >= 1 &&
    (!progress.keptEditing ||
      !progress.discarded ||
      !progress.validCatchSaved ||
      !progress.endedTrip);
  const needPast = progress.endedTrip && !progress.pastTripInspected;
  const needMap =
    !progress.nextDropSaved || progress.droppedCount < 2 || !progress.undoUsed;
  for (const tab of snap.targets.tabs) {
    if (tab.label === snap.activeTab) continue;
    let weight = 2;
    if (tab.label === 'Gear' && needGear) weight = 12;
    if (tab.label === 'Past trips' && needPast) weight = 14;
    if (tab.label === 'Map' && needMap && !needGear && !needPast) weight = 10;
    choices.push([weight, clickOf(tab)]);
  }
  return choices;
};

const screenActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [
    [1, 'Wait'],
    ...tabChoices(snap)
  ];
  if (snap.targets.turnOnLocation) {
    return [
      [20, clickOf(snap.targets.turnOnLocation)],
      [1, 'Wait']
    ];
  }
  if (snap.targets.saveWithoutPosition) {
    if (snap.targets.cancelPosition) {
      choices.push([2, clickOf(snap.targets.cancelPosition)]);
    }
    choices.push([6, clickOf(snap.targets.saveWithoutPosition)]);
    choices.push([4, 'Wait']);
    return choices;
  }
  if (snap.activeTab === 'Map') {
    if (snap.targets.nextDropButton) {
      choices.push([
        progress.nextDropSaved ? 3 : 16,
        clickOf(snap.targets.nextDropButton)
      ]);
    }
    if (snap.targets.dropButton) {
      const dropWeight =
        progress.nextDropSaved && progress.droppedCount < 2 ? 14 : 5;
      choices.push([dropWeight, clickOf(snap.targets.dropButton)]);
    }
    if (snap.targets.undoButton) {
      const undoWeight =
        progress.droppedCount >= 2 && !progress.undoUsed ? 12 : 1;
      choices.push([undoWeight, clickOf(snap.targets.undoButton)]);
    }
    if (snap.targets.kindNet) choices.push([2, clickOf(snap.targets.kindNet)]);
    if (snap.targets.kindPot) choices.push([2, clickOf(snap.targets.kindPot)]);
    return choices;
  }
  if (snap.activeTab === 'Gear') {
    const firstInWater = snap.targets.inWaterRows.at(0) ?? null;
    if (firstInWater) {
      const openWeight =
        !progress.keptEditing || !progress.discarded || !progress.collected
          ? 16
          : 5;
      choices.push([openWeight, clickOf(firstInWater)]);
    }
    const collectedTarget =
      snap.targets.revealCollected ?? snap.targets.collectedRows.at(0);
    if (collectedTarget) {
      const colWeight =
        progress.collected && !progress.validCatchSaved ? 16 : 4;
      choices.push([colWeight, clickOf(collectedTarget)]);
    }
    if (snap.targets.endTrip) {
      const readyToEnd =
        progress.keptEditing &&
        progress.discarded &&
        progress.invalidCatchSaveBlocked &&
        progress.validCatchSaved &&
        !progress.endedTrip;
      choices.push([readyToEnd ? 18 : 2, clickOf(snap.targets.endTrip)]);
    }
    return choices;
  }
  if (snap.activeTab === 'Past trips') {
    const firstPastTrip = snap.targets.pastTripRows.at(0) ?? null;
    if (firstPastTrip) {
      choices.push([
        progress.pastTripInspected ? 4 : 16,
        clickOf(firstPastTrip)
      ]);
    }
    const firstPastDrop = snap.targets.pastDropRows.at(0) ?? null;
    if (firstPastDrop) {
      choices.push([progress.pastDropOpened ? 4 : 16, clickOf(firstPastDrop)]);
    }
    if (snap.targets.backToPastList) {
      choices.push([
        progress.pastDropOpened ? 5 : 1,
        clickOf(snap.targets.backToPastList)
      ]);
    }
  }
  return choices;
};

const targetAfterDiscard = (snap: UiSnapshot) => {
  if (snap.dialogCount === 0) {
    return snap.activeTab === 'Map' ? null : mapTarget(snap);
  }
  const keep = snap.targets.confirmKeep;
  if (keep?.label === 'Keep catch') return keep;
  if (snap.dialogCount === 1 && snap.gearSheetOpen && !snap.gearSheetDirty) {
    return snap.targets.dialogClose;
  }
  return null;
};

let returningToMap = false;
export const soloExplorer = actions(() => {
  const snap = ui.current;
  updateProgress(snap);
  if (snap.lastActionSummary === 'Click:Discard changes') returningToMap = true;
  if (snap.dialogAnimating) return weighted([[1, 'Wait']]).generate();
  if (returningToMap) {
    if (dropReady()) returningToMap = false;
    else {
      const target = targetAfterDiscard(snap);
      return weighted([[1, target ? clickOf(target) : 'Wait']]).generate();
    }
  }
  if (snap.topDialogRole === 'alertdialog') {
    return weighted(confirmActions(snap)).generate();
  }
  if (snap.nextDropOpen) return weighted(nextDropActions(snap)).generate();
  if (snap.gearSheetOpen) return weighted(gearSheetActions(snap)).generate();
  if (snap.dialogCount > 0 && snap.targets.dialogClose) {
    return weighted([
      [8, clickOf(snap.targets.dialogClose)],
      [2, 'Wait']
    ]).generate();
  }
  return weighted(screenActions(snap)).generate();
});

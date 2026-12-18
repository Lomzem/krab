import { always, eventually, next, now } from '@antithesishq/bombadil';
import {
  actions,
  weighted,
  type ActionTemplate
} from '@antithesishq/bombadil/browser';
import { fillDialogField, invokeRunnerControl } from './dom-actions.ts';
import { clickOf, ui, type UiSnapshot } from './snapshot.ts';

const LOCAL_DIRTY_NOTE = 'HOST_NOTE_MARKER';
const OFFLINE_BAIT_DRAFT = 'OFFLINE_LOCAL_DRAFT';
const UNHELD_UNDO_MS = 8000;
const HEAL_AFTER_BURST_MS = 3000;
const SETTLE_AFTER_HEAL_MS = 10_000;

type SharedProgress = {
  startedAtMs: number;
  visitedMap: boolean;
  visitedGear: boolean;
  visitedPast: boolean;
  crewLiveSeen: boolean;
  dirtyPartnerTested: boolean;
  undoPartnerTested: boolean;
  offlineStarted: boolean;
  offlineEditSaved: boolean;
  offlineHealed: boolean;
  offlineDraftVerified: boolean;
  conflictAlertSeen: boolean;
  conflictSheetSeen: boolean;
  conflictResolved: boolean;
  switchedToAccountB: boolean;
  accountBDropped: boolean;
};

const progress: SharedProgress = {
  startedAtMs: 0,
  visitedMap: false,
  visitedGear: false,
  visitedPast: false,
  crewLiveSeen: false,
  dirtyPartnerTested: false,
  undoPartnerTested: false,
  offlineStarted: false,
  offlineEditSaved: false,
  offlineHealed: false,
  offlineDraftVerified: false,
  conflictAlertSeen: false,
  conflictSheetSeen: false,
  conflictResolved: false,
  switchedToAccountB: false,
  accountBDropped: false
};

const isOfflineState = (snap: UiSnapshot): boolean =>
  snap.crewButtonLabel?.includes('offline') ?? false;

const offlineDraftPreserved = (
  snap: UiSnapshot,
  savedDraft: string
): boolean => {
  if (isOfflineState(snap) || snap.accountBVisible) return false;
  const expected = savedDraft.trim();
  const convergedInDrop =
    (snap.crewButtonLabel?.includes('live') ?? false) &&
    (snap.inWaterRowBaitValues.some((bait) => bait === expected) ||
      (snap.gearSheetOpen &&
        !snap.gearSheetDirty &&
        snap.gearSheetValues.bait.trim() === expected));
  const preservedInConflict =
    snap.crewSheetOpen &&
    (snap.conflictBaitDrafts.some((draft) => draft === expected) ||
      snap.recoveryItems.some((item) => item.includes(expected)));
  return convergedInDrop || preservedInConflict;
};

const updateProgress = (snap: UiSnapshot): void => {
  if (progress.startedAtMs === 0) progress.startedAtMs = snap.nowMs;
  if (snap.activeTab === 'Map') progress.visitedMap = true;
  if (snap.activeTab === 'Gear') progress.visitedGear = true;
  if (snap.activeTab === 'Past trips') progress.visitedPast = true;
  if (snap.crewButtonLabel?.includes('live')) progress.crewLiveSeen = true;
  if (
    snap.gearSheetOpen &&
    snap.gearSheetRemoteBanner === 'updated' &&
    snap.gearSheetValues.notes === LOCAL_DIRTY_NOTE
  ) {
    progress.dirtyPartnerTested = true;
  }
  if (snap.lastActionSummary.includes('partnerDrop') && snap.hasUndoButton) {
    progress.undoPartnerTested = true;
  }
  if (
    isOfflineState(snap) ||
    snap.lastActionSummary.includes('startOfflineBurst')
  ) {
    progress.offlineStarted = true;
  }
  if (
    progress.offlineStarted &&
    !snap.gearSheetOpen &&
    snap.lastActionSummary === 'Click:Save'
  ) {
    progress.offlineEditSaved = true;
  }
  if (
    progress.offlineStarted &&
    progress.offlineEditSaved &&
    snap.crewButtonLabel !== null &&
    !isOfflineState(snap)
  ) {
    progress.offlineHealed = true;
    if (offlineDraftPreserved(snap, OFFLINE_BAIT_DRAFT)) {
      progress.offlineDraftVerified = true;
    }
  }
  if (snap.crewAlertAttr === 'conflict' || snap.crewAlertAttr === 'unsent') {
    progress.conflictAlertSeen = true;
  }
  if (snap.crewSheetOpen && snap.conflictDrafts.length > 0) {
    progress.conflictSheetSeen = true;
  }
  if (
    snap.lastActionSummary === 'Click:Keep latest' ||
    snap.lastActionSummary === 'Click:Reapply'
  ) {
    progress.conflictResolved = true;
  }
  if (snap.accountBVisible) progress.switchedToAccountB = true;
  if (
    progress.switchedToAccountB &&
    /dropped/i.test(snap.toastText) &&
    snap.dialogCount === 0
  ) {
    progress.accountBDropped = true;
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
  summary.includes('switchToAccountB') ||
  /drop .* again/i.test(summary);

export const noUncaughtErrors = always(
  () => ui.current.uncaughtCount === 0 && ui.current.consoleErrorCount === 0
);

export const noCoordinateLeakage = always(
  () => ui.current.leakedCoordUrls.length === 0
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
            ui.current.clippedSheetControls.length === 0)
      ).within(1500, 'milliseconds')
    )
  )
);

export const crewAlertNonColorAccessible = always(() => {
  const label = ui.current.crewButtonLabel ?? '';
  const labelSignalsAlert = /(edit conflict|unsent edits)/i.test(label);
  const attrSignalsAlert = ui.current.crewAlertAttr !== null;
  if (attrSignalsAlert && !labelSignalsAlert) return false;
  if (labelSignalsAlert && !attrSignalsAlert) return false;
  if (ui.current.crewSheetOpen && ui.current.conflictDrafts.length > 0) {
    return ui.current.hasConflictResolutionButtons;
  }
  return true;
});

export const dirtySheetSurvivesPartnerEdit = always(() => {
  const before = ui.current;
  const dirtyNoteOpen =
    before.gearSheetOpen &&
    before.gearSheetDirty &&
    !before.unsavedConfirmOpen &&
    before.gearSheetValues.notes !== '';
  const frozenNotes = before.gearSheetValues.notes;
  const frozenTitle = before.gearSheetTitle;
  return now(() => dirtyNoteOpen).implies(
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

const liveUndoText = (snap: UiSnapshot): string =>
  snap.hasUndoButton ? snap.toastText : '';

const isRemoteEvent = (snap: UiSnapshot): boolean =>
  snap.lastActionSummary.includes('partnerEditPot1') ||
  snap.lastActionSummary.includes('partnerDrop');

const remoteEventKeepsUndo = () => {
  const text = liveUndoText(ui.current);
  return now(() => text !== '').implies(
    next(() => !isRemoteEvent(ui.current) || liveUndoText(ui.current) === text)
  );
};

export const localUndoNotStolenByRemote = always(() =>
  now(() => liveUndoText(ui.current) === '').implies(
    always(remoteEventKeepsUndo).within(UNHELD_UNDO_MS, 'milliseconds')
  )
);

const offlineSaveSettlesBy = (deadlineMs: number) => () => {
  const before = ui.current;
  const editingOfflineDraft =
    isOfflineState(before) &&
    before.gearSheetOpen &&
    before.gearSheetValues.bait === OFFLINE_BAIT_DRAFT;
  return now(() => editingOfflineDraft).implies(
    next(() => {
      const saved = ui.current;
      if (
        saved.lastActionSummary !== 'Click:Save' ||
        saved.gearSheetValidationText !== ''
      )
        return true;
      return eventually(() =>
        offlineDraftPreserved(ui.current, OFFLINE_BAIT_DRAFT)
      ).within(Math.max(deadlineMs - saved.nowMs, 1), 'milliseconds');
    })
  );
};

export const offlineBurstSettlesWithoutLoss = always(() => {
  const burst = ui.current;
  return now(() =>
    burst.lastActionSummary.includes('startOfflineBurst')
  ).implies(
    always(
      offlineSaveSettlesBy(
        burst.nowMs + HEAL_AFTER_BURST_MS + SETTLE_AFTER_HEAL_MS
      )
    )
  );
});

const noStaleUndoOnAccountBEntry = () =>
  now(() => ui.current.accountBVisible).implies(
    now(() => !ui.current.hasUndoButton)
  );

const accountBDataIsolated = () =>
  always(
    () =>
      ui.current.visibleAccountAMarkers.length === 0 &&
      ui.current.crewButtonLabel === null &&
      !ui.current.unsentBannerText.includes('Unsent edits') &&
      !ui.current.toastText.includes('Edit conflict') &&
      !ui.current.toastText.includes('Unsent edits')
  ).and(eventually(() => ui.current.appUsable).within(5, 'seconds'));

export const accountSwitchHidesPriorOwnerData = always(() => {
  const wasAccountB = ui.current.accountBVisible;
  return now(() => !wasAccountB).implies(next(noStaleUndoOnAccountBEntry));
}).and(
  always(() =>
    now(() => ui.current.accountBVisible).implies(accountBDataIsolated())
  )
);

const readyForAccountSwitch = (snap: UiSnapshot): boolean => {
  if (progress.switchedToAccountB) return false;
  if (progress.offlineEditSaved && !progress.offlineDraftVerified) return false;
  const elapsedMs = snap.nowMs - progress.startedAtMs;
  if (elapsedMs >= 21_000) return true;
  return (
    progress.dirtyPartnerTested &&
    progress.undoPartnerTested &&
    progress.offlineEditSaved &&
    progress.offlineHealed &&
    progress.offlineDraftVerified &&
    progress.conflictResolved &&
    snap.crewAlertAttr === null
  );
};

const sharedConfirmActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (snap.targets.confirmDiscardChanges) {
    choices.push([12, clickOf(snap.targets.confirmDiscardChanges)]);
  }
  if (snap.targets.confirmKeepEditing) {
    choices.push([3, clickOf(snap.targets.confirmKeepEditing)]);
  }
  if (snap.targets.confirmKeep) {
    choices.push([10, clickOf(snap.targets.confirmKeep)]);
  }
  return choices;
};

const sharedCrewSheetActions = (
  snap: UiSnapshot
): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (snap.conflictDrafts.length > 0) {
    if (snap.targets.crewKeepLatest) {
      choices.push([14, clickOf(snap.targets.crewKeepLatest)]);
    }
    if (snap.targets.crewReapply) {
      choices.push([10, clickOf(snap.targets.crewReapply)]);
    }
    if (!snap.targets.crewKeepLatest && !snap.targets.crewReapply) {
      choices.push([
        18,
        {
          ScrollDown: {
            origin: {
              x: Math.round(snap.innerWidth / 2),
              y: Math.round(snap.innerHeight / 2)
            },
            distance: 360
          }
        }
      ]);
    }
    return choices;
  }
  if (snap.targets.crewDismissRecovery) {
    choices.push([10, clickOf(snap.targets.crewDismissRecovery)]);
  }
  if (snap.targets.dialogClose) {
    choices.push([14, clickOf(snap.targets.dialogClose)]);
  }
  return choices;
};

const sharedGearSheetActions = (
  snap: UiSnapshot
): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (isOfflineState(snap) && !progress.offlineEditSaved) {
    if (snap.gearSheetValues.bait !== OFFLINE_BAIT_DRAFT) {
      choices.push([18, fillDialogField('Bait', OFFLINE_BAIT_DRAFT, false)]);
      return choices;
    }
    if (snap.targets.dialogSave) {
      choices.push([20, clickOf(snap.targets.dialogSave)]);
      return choices;
    }
    return [[10, 'Wait']];
  }
  const needConflict =
    !progress.dirtyPartnerTested || !progress.conflictResolved;
  if (needConflict && !progress.conflictAlertSeen) {
    if (snap.gearSheetValues.notes !== LOCAL_DIRTY_NOTE) {
      choices.push([20, fillDialogField('Notes', LOCAL_DIRTY_NOTE, false)]);
      return choices;
    }
    if (snap.gearSheetRemoteBanner !== 'updated') {
      choices.push([20, invokeRunnerControl('partnerEditPot1')]);
      return choices;
    }
    if (snap.gearSheetDirty && snap.targets.dialogSave) {
      choices.push([24, clickOf(snap.targets.dialogSave)]);
      return choices;
    }
  }
  if (snap.gearSheetDirty && snap.targets.dialogSave) {
    choices.push([12, clickOf(snap.targets.dialogSave)]);
  }
  if (snap.targets.dialogClose) {
    choices.push([10, clickOf(snap.targets.dialogClose)]);
  }
  return choices;
};

const sharedScreenActions = (snap: UiSnapshot): [number, ActionTemplate][] => {
  const choices: [number, ActionTemplate][] = [[1, 'Wait']];
  if (snap.targets.turnOnLocation) {
    return [
      [20, clickOf(snap.targets.turnOnLocation)],
      [1, 'Wait']
    ];
  }
  if (snap.targets.saveWithoutPosition) {
    choices.push([10, clickOf(snap.targets.saveWithoutPosition)]);
    choices.push([4, 'Wait']);
    return choices;
  }
  if (readyForAccountSwitch(snap) && !isOfflineState(snap)) {
    choices.push([24, invokeRunnerControl('switchToAccountB')]);
    return choices;
  }
  if (progress.switchedToAccountB) {
    for (const tab of snap.targets.tabs) {
      if (tab.label !== snap.activeTab) choices.push([6, clickOf(tab)]);
    }
    if (snap.activeTab === 'Map' && snap.targets.dropButton) {
      choices.push([
        progress.accountBDropped ? 4 : 16,
        clickOf(snap.targets.dropButton)
      ]);
    }
    return choices;
  }
  if (
    progress.offlineEditSaved &&
    !isOfflineState(snap) &&
    !progress.offlineDraftVerified
  ) {
    if (snap.crewAlertAttr !== null && snap.targets.crewButton) {
      return [[26, clickOf(snap.targets.crewButton)]];
    }
    if (snap.activeTab !== 'Gear') {
      const gearTab = snap.targets.tabs.find((t) => t.label === 'Gear');
      if (gearTab) return [[24, clickOf(gearTab)]];
    }
  }
  if (snap.crewAlertAttr !== null && snap.targets.crewButton) {
    choices.push([20, clickOf(snap.targets.crewButton)]);
  }
  if (!progress.undoPartnerTested) {
    if (snap.hasUndoButton) {
      choices.push([20, invokeRunnerControl('partnerDrop')]);
      return choices;
    }
    if (snap.activeTab !== 'Map') {
      const mapTab = snap.targets.tabs.find((t) => t.label === 'Map');
      if (mapTab) choices.push([16, clickOf(mapTab)]);
    } else if (snap.targets.dropButton) {
      choices.push([18, clickOf(snap.targets.dropButton)]);
    }
    return choices;
  }
  if (
    progress.dirtyPartnerTested &&
    progress.conflictResolved &&
    !progress.offlineStarted &&
    snap.activeTab === 'Gear' &&
    snap.crewAlertAttr === null
  ) {
    choices.push([18, invokeRunnerControl('startOfflineBurst')]);
    return choices;
  }
  if (isOfflineState(snap) && !progress.offlineEditSaved) {
    const firstRow = snap.targets.inWaterRows.at(0) ?? null;
    if (firstRow) {
      choices.push([20, clickOf(firstRow)]);
      return choices;
    }
    const gearTab = snap.targets.tabs.find((t) => t.label === 'Gear');
    if (gearTab && snap.activeTab !== 'Gear') {
      choices.push([18, clickOf(gearTab)]);
      return choices;
    }
  }
  if (snap.activeTab === 'Gear') {
    const firstRow = snap.targets.inWaterRows.at(0) ?? null;
    if (firstRow) {
      const needSheet =
        !progress.dirtyPartnerTested || !progress.conflictResolved;
      choices.push([needSheet ? 18 : 6, clickOf(firstRow)]);
    }
  }
  if (snap.activeTab === 'Map' && snap.targets.dropButton) {
    choices.push([4, clickOf(snap.targets.dropButton)]);
  }
  for (const tab of snap.targets.tabs) {
    if (tab.label === snap.activeTab) continue;
    let weight = 3;
    if (tab.label === 'Gear' && !progress.dirtyPartnerTested) weight = 16;
    if (
      tab.label === 'Gear' &&
      !progress.offlineStarted &&
      progress.dirtyPartnerTested
    ) {
      weight = 16;
    }
    if (
      tab.label === 'Past trips' &&
      !progress.visitedPast &&
      progress.conflictResolved
    ) {
      weight = 12;
    }
    choices.push([weight, clickOf(tab)]);
  }
  if (snap.targets.crewButton) {
    choices.push([3, clickOf(snap.targets.crewButton)]);
  }
  return choices;
};

export const sharedExplorer = actions(() => {
  const snap = ui.current;
  updateProgress(snap);
  if (snap.dialogAnimating) return weighted([[1, 'Wait']]).generate();
  if (snap.topDialogRole === 'alertdialog') {
    return weighted(sharedConfirmActions(snap)).generate();
  }
  if (snap.crewSheetOpen)
    return weighted(sharedCrewSheetActions(snap)).generate();
  if (snap.gearSheetOpen)
    return weighted(sharedGearSheetActions(snap)).generate();
  if (snap.dialogCount > 0 && snap.targets.dialogClose) {
    return weighted([
      [14, clickOf(snap.targets.dialogClose)],
      [2, 'Wait']
    ]).generate();
  }
  return weighted(sharedScreenActions(snap)).generate();
});

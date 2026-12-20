import {
  extract,
  getFingerprint,
  type ActionTemplate,
  type Fingerprint,
  type State
} from '@antithesishq/bombadil/browser';

export const FICTIONAL_COORDS = {
  latitude: -47.1234,
  longitude: -128.6543,
  latText: '-47.1234',
  lngText: '-128.6543'
} as const;

export const ALLOWED_PREPARED_DEPTHS = ['0 ft', '45 ft', '60 ft'] as const;

export const ACCOUNT_A_MARKERS = [
  'host@example.com',
  'HOST_NOTE_MARKER',
  'OFFLINE_LOCAL_DRAFT'
] as const;

export const ACCOUNT_B_EMAIL = 'other@example.com';

export type ClickTarget = {
  label: string;
  fingerprint: Fingerprint;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
};

export type FormValues = {
  label: string;
  bait: string;
  depth: string;
  notes: string;
};

export type CatchValues = {
  dungenessKept: string;
  dungenessReleased: string;
  rockKept: string;
  rockReleased: string;
};

export type ActionTargets = {
  tabs: ClickTarget[];
  turnOnLocation: ClickTarget | null;
  dropButton: ClickTarget | null;
  nextDropButton: ClickTarget | null;
  kindPot: ClickTarget | null;
  kindNet: ClickTarget | null;
  saveWithoutPosition: ClickTarget | null;
  cancelPosition: ClickTarget | null;
  undoButton: ClickTarget | null;
  crewButton: ClickTarget | null;
  endTrip: ClickTarget | null;
  inWaterRows: ClickTarget[];
  revealCollected: ClickTarget | null;
  collectedRows: ClickTarget[];
  pastTripRows: ClickTarget[];
  pastDropRows: ClickTarget[];
  backToPastList: ClickTarget | null;
  dialogClose: ClickTarget | null;
  dialogSave: ClickTarget | null;
  dialogCollect: ClickTarget | null;
  dialogUndoCollect: ClickTarget | null;
  dialogDropAgain: ClickTarget | null;
  dialogDetailsToggle: ClickTarget | null;
  dialogDeleteDrop: ClickTarget | null;
  dialogAddNotes: ClickTarget | null;
  dialogClearPrep: ClickTarget | null;
  dialogNothingCaught: ClickTarget | null;
  dialogMoreDungeness: ClickTarget | null;
  dialogFewerDungeness: ClickTarget | null;
  dialogReleasedToggle: ClickTarget | null;
  dialogDepthShortcuts: ClickTarget[];
  confirmKeepEditing: ClickTarget | null;
  confirmDiscardChanges: ClickTarget | null;
  confirmGo: ClickTarget | null;
  confirmKeep: ClickTarget | null;
  crewReapply: ClickTarget | null;
  crewKeepLatest: ClickTarget | null;
  crewDiscardRecovery: ClickTarget | null;
  crewSaveName: ClickTarget | null;
  crewLeaveTrip: ClickTarget | null;
  joinConfirm: ClickTarget | null;
  accountButton: ClickTarget | null;
};

export type UiSnapshot = {
  nowMs: number;
  url: string;
  uncaughtCount: number;
  uncaughtMessages: string[];
  consoleErrorCount: number;
  consoleErrors: string[];
  leakedCoordUrls: string[];
  clerkResourceUrls: string[];
  activeTab: string | null;
  visibleTabPanelCount: number;
  appUsable: boolean;
  hasLocationIntro: boolean;
  gettingPosition: boolean;
  innerWidth: number;
  innerHeight: number;
  scrollWidth: number;
  horizontalOverflowPx: number;
  dialogCount: number;
  topDialogRole: string | null;
  topDialogTitle: string;
  dialogAnimating: boolean;
  focusInDialogStack: boolean;
  topDialogHasExit: boolean;
  dropAvailable: boolean;
  savingDrop: boolean;
  panelExplained: boolean;
  clippedSheetControls: string[];
  nextDropOpen: boolean;
  nextDropSaveCount: number;
  nextDropSaveWidthDeltaPx: number;
  nextDropDepthShortcuts: string[];
  nextDropDepthShortcutsValid: boolean;
  nextDropValues: FormValues;
  nextDropReady: boolean;
  gearSheetOpen: boolean;
  gearSheetTitle: string;
  gearSheetDirty: boolean;
  gearSheetSaveLabel: string;
  gearSheetValues: FormValues;
  gearSheetCatch: CatchValues;
  gearSheetHasCollect: boolean;
  gearSheetHasDropAgain: boolean;
  gearSheetValidationText: string;
  gearSheetHasInvalidCatch: boolean;
  gearSheetHasInvalidDepth: boolean;
  gearSheetRemoteBanner: string | null;
  unsavedConfirmOpen: boolean;
  gearFilterAll: boolean;
  activeDeployedGearNames: string[];
  inWaterRowTexts: string[];
  inWaterRowBaitValues: string[];
  duplicateActiveGearNames: string[];
  inWaterRowCount: number;
  collectedRowCount: number;
  pastTripListCount: number;
  pastTripDetailOpen: boolean;
  pastTripHasActiveOnlyControls: boolean;
  pastDropHasDeleteDrop: boolean;
  toastText: string;
  hasUndoButton: boolean;
  crewButtonLabel: string | null;
  crewAlertAttr: string | null;
  crewSheetOpen: boolean;
  crewNameSaved: boolean;
  crewDisplayNameValue: string;
  joinSheetOpen: boolean;
  hasConflictResolutionButtons: boolean;
  conflictDrafts: string[];
  conflictBaitDrafts: string[];
  conflictCrewValues: string[];
  recoveryItems: string[];
  unsentBannerText: string;
  visibleAccountAMarkers: string[];
  accountBVisible: boolean;
  lastActionSummary: string;
  targets: ActionTargets;
};

const cleanText = (value: string | null | undefined): string =>
  (value ?? '').replaceAll(/\s+/g, ' ').trim();

const isVisibleElement = (
  win: Window,
  el: Element | null
): el is HTMLElement => {
  if (!(el instanceof HTMLElement)) return false;
  if (el.hidden) return false;
  if (el.closest('[hidden]') !== null) return false;
  const style = win.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    Number(style.opacity) === 0
  ) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};

const isDisabledControl = (el: HTMLElement): boolean =>
  el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';

const visibleTextOf = (node: Node): string => {
  if (node.nodeType === 3) return node.textContent ?? '';
  if (!(node instanceof HTMLElement)) return '';
  if (node.getAttribute('aria-hidden') === 'true') return '';
  const parts: string[] = [];
  for (const child of node.childNodes) {
    const piece = visibleTextOf(child).trim();
    if (piece !== '') parts.push(piece);
  }
  return parts.join(' ');
};

const accessibleLabel = (doc: Document, el: HTMLElement): string => {
  const ariaLabel = cleanText(el.getAttribute('aria-label'));
  if (ariaLabel !== '') return ariaLabel;
  const labelledBy = cleanText(el.getAttribute('aria-labelledby'));
  if (labelledBy !== '') {
    const parts = labelledBy
      .split(' ')
      .map((id) => cleanText(doc.getElementById(id)?.textContent))
      .filter((part) => part !== '');
    if (parts.length > 0) return parts.join(' ');
  }
  return cleanText(visibleTextOf(el));
};

const makeTarget = (
  doc: Document,
  win: Window,
  el: Element | null
): ClickTarget | null => {
  if (!isVisibleElement(win, el) || isDisabledControl(el)) return null;
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  if (cx < 0 || cy < 0 || cx > win.innerWidth || cy > win.innerHeight) {
    return null;
  }
  const hit = doc.elementFromPoint(cx, cy);
  if (hit !== null && hit !== el && !el.contains(hit)) return null;
  const halfW = Math.min(rect.width * 0.35, 16);
  const halfH = Math.min(rect.height * 0.35, 14);
  const xMin = Math.max(0, Math.round((cx - halfW) * 10) / 10);
  const xMax = Math.min(win.innerWidth, Math.round((cx + halfW) * 10) / 10);
  const yMin = Math.max(0, Math.round((cy - halfH) * 10) / 10);
  const yMax = Math.min(win.innerHeight, Math.round((cy + halfH) * 10) / 10);
  return {
    label: accessibleLabel(doc, el),
    fingerprint: getFingerprint(el),
    xMin,
    xMax: Math.max(xMin, xMax),
    yMin,
    yMax: Math.max(yMin, yMax)
  };
};

const visibleButtonsIn = (root: ParentNode, win: Window): HTMLElement[] =>
  [...root.querySelectorAll('button, [role="button"], [role="radio"]')].filter(
    (el): el is HTMLElement => isVisibleElement(win, el)
  );

const findButton = (
  root: ParentNode,
  doc: Document,
  win: Window,
  match: (label: string, el: HTMLElement) => boolean
): HTMLElement | null => {
  for (const el of visibleButtonsIn(root, win)) {
    if (match(accessibleLabel(doc, el), el)) return el;
  }
  return null;
};

const findTarget = (
  root: ParentNode,
  doc: Document,
  win: Window,
  match: (label: string, el: HTMLElement) => boolean
): ClickTarget | null =>
  makeTarget(doc, win, findButton(root, doc, win, match));

export const buttonsIn = (doc: Document, win: Window, root: ParentNode) =>
  visibleButtonsIn(root, win)
    .filter((el) => !isDisabledControl(el))
    .map((el) => ({
      label: accessibleLabel(doc, el),
      target: makeTarget(doc, win, el)
    }));

const labelTextOf = (labelEl: HTMLElement): string => {
  const parts: string[] = [];
  for (const child of labelEl.childNodes) {
    const text = cleanText(child.textContent);
    if (text !== '') parts.push(text);
  }
  return parts.join(' ');
};

export const valueByLabel = (
  root: ParentNode,
  doc: Document,
  labelPattern: RegExp
): string => {
  const labels = [...root.querySelectorAll('label')];
  for (const labelEl of labels) {
    if (!labelPattern.test(labelTextOf(labelEl))) continue;
    const forId = labelEl.getAttribute('for');
    const control = forId
      ? doc.getElementById(forId)
      : labelEl.querySelector('input, textarea');
    if (
      control instanceof HTMLInputElement ||
      control instanceof HTMLTextAreaElement
    ) {
      return control.value;
    }
  }
  return '';
};

const readFormValues = (root: ParentNode, doc: Document): FormValues => ({
  label: valueByLabel(root, doc, /^Label$/i),
  bait: valueByLabel(root, doc, /^Bait$/i),
  depth: valueByLabel(root, doc, /^Depth\b/i),
  notes: valueByLabel(root, doc, /^Notes$/i)
});

const readCatchValues = (root: ParentNode, doc: Document): CatchValues => ({
  dungenessKept: valueByLabel(root, doc, /^Dungeness kept$/i),
  dungenessReleased: valueByLabel(root, doc, /^Dungeness released$/i),
  rockKept: valueByLabel(root, doc, /^Rock kept$/i),
  rockReleased: valueByLabel(root, doc, /^Rock released$/i)
});

const isExpectedOfflineConsoleError = (text: string): boolean =>
  /ERR_INTERNET_DISCONNECTED|WebSocket|net::ERR_FAILED|Failed to fetch/i.test(
    text
  );

const readConsoleErrors = (state: State, offlineActive: boolean): string[] => {
  const out: string[] = [];
  for (const entry of state.console) {
    if (entry.level !== 'error') continue;
    const text = entry.args
      .map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
      .join(' ');
    if (offlineActive && isExpectedOfflineConsoleError(text)) continue;
    out.push(text);
  }
  return out;
};

const readLeakedCoordUrls = (win: Window): string[] => {
  const entries = win.performance.getEntriesByType('resource');
  const leaked: string[] = [];
  for (const entry of entries) {
    const url = entry.name;
    if (
      url.includes(FICTIONAL_COORDS.latText) ||
      url.includes(FICTIONAL_COORDS.lngText)
    ) {
      leaked.push(url);
    }
  }
  return leaked;
};

const readClerkResourceUrls = (win: Window): string[] => {
  const entries = win.performance.getEntriesByType('resource');
  const rawChunks: unknown = Reflect.get(win, '__krabClerkChunks');
  const chunks = Array.isArray(rawChunks)
    ? rawChunks.filter((item): item is string => typeof item === 'string')
    : [];
  const hits: string[] = [];
  for (const entry of entries) {
    const url = entry.name;
    if (/clerk/i.test(url) || chunks.some((chunk) => url.includes(chunk))) {
      hits.push(url);
    }
  }
  return hits;
};

const isRunningAnimation = (doc: Document, el: Element): boolean =>
  el
    .getAnimations()
    .some(
      (anim) => anim.timeline === doc.timeline && anim.playState === 'running'
    );

const collectClippedControls = (
  top: HTMLElement | null,
  doc: Document,
  win: Window
): string[] => {
  if (!top) return [];
  const clipped: string[] = [];
  const buttons = visibleButtonsIn(top, win);
  for (const button of buttons) {
    const label = accessibleLabel(doc, button);
    const isKeyAction =
      /^(Close|Save|Save catch|Save name|Retry save|Done|Keep editing|Discard changes|Collect|Reapply|Keep latest|End trip|Leave trip|Join trip|Check code)$/.test(
        label
      );
    if (!isKeyAction) continue;
    const rect = button.getBoundingClientRect();
    if (rect.left < -1 || rect.right > win.innerWidth + 1) {
      clipped.push(
        `${label}(${String(Math.round(rect.left))}..${String(Math.round(rect.right))}/${String(win.innerWidth)})`
      );
    }
  }
  return clipped;
};

const measureNextDrop = (
  dialog: HTMLElement | null,
  doc: Document,
  win: Window
) => {
  if (!dialog) {
    return {
      open: false,
      saveCount: 0,
      saveWidthDeltaPx: 0,
      depthShortcuts: [] as string[],
      depthShortcutsValid: true,
      values: { label: '', bait: '', depth: '', notes: '' }
    };
  }
  const saveButtons = visibleButtonsIn(dialog, win).filter(
    (el) => accessibleLabel(doc, el) === 'Save'
  );
  const firstSave = saveButtons.at(0) ?? null;
  let widthDelta = 0;
  if (firstSave && firstSave.parentElement) {
    const saveRect = firstSave.getBoundingClientRect();
    const footerEl = firstSave.parentElement;
    const footerRect = footerEl.getBoundingClientRect();
    const footerStyle = win.getComputedStyle(footerEl);
    const padLeft = Number.parseFloat(footerStyle.paddingLeft) || 0;
    const padRight = Number.parseFloat(footerStyle.paddingRight) || 0;
    const expectedWidth = footerRect.width - padLeft - padRight;
    widthDelta = Math.abs(saveRect.width - expectedWidth);
  }
  const shortcuts = visibleButtonsIn(dialog, win)
    .map((el) => accessibleLabel(doc, el))
    .filter((label) => /^-?\d+(?:\.\d+)? ft$/.test(label));
  const allowedSet = new Set<string>(ALLOWED_PREPARED_DEPTHS);
  const valid =
    shortcuts.length <= 2 && shortcuts.every((label) => allowedSet.has(label));
  return {
    open: true,
    saveCount: saveButtons.length,
    saveWidthDeltaPx: Math.round(widthDelta * 10) / 10,
    depthShortcuts: shortcuts,
    depthShortcutsValid: valid,
    values: readFormValues(dialog, doc)
  };
};

const extractRowBaitValue = (btn: Element): string | null => {
  const summaryEl = [...btn.querySelectorAll('span')].find(
    (el) => el.className.trim() === 'block'
  );
  if (!summaryEl) return null;
  const text = cleanText(summaryEl.textContent);
  if (text === '') return null;
  const parts = text
    .split(' · ')
    .map((part) => part.trim())
    .filter((part) => part !== '' && part !== 'Next');
  const bait = parts.find((part) => !/^-?\d+(?:\.\d+)? ft$/.test(part));
  return bait ?? null;
};

const readGearList = (
  main: HTMLElement | null,
  activeTab: string | null,
  doc: Document,
  win: Window
) => {
  if (!main || activeTab !== 'Gear') {
    return {
      filterAll: false,
      activeNames: [] as string[],
      inWaterRowTexts: [] as string[],
      inWaterRowBaitValues: [] as string[],
      duplicates: [] as string[],
      inWaterRows: [] as ClickTarget[],
      collectedRows: [] as ClickTarget[],
      inWaterCount: 0,
      collectedCount: 0
    };
  }
  const searchInput = main.querySelector<HTMLInputElement>('#gear-search');
  const hasSearch = searchInput !== null && cleanText(searchInput.value) !== '';
  const allBtn = findButton(
    main,
    doc,
    win,
    (label, el) => el.hasAttribute('aria-pressed') && /^All\b/.test(label)
  );
  const filterAll =
    !hasSearch &&
    (allBtn === null || allBtn.getAttribute('aria-pressed') === 'true');
  const collectedSection = main.querySelector(
    'section[aria-labelledby="collected-title"]'
  );
  const aboardSection = main.querySelector(
    'section[aria-labelledby="aboard-title"]'
  );
  const activeNames: string[] = [];
  const inWaterRowTexts: string[] = [];
  const inWaterRowBaitValues: string[] = [];
  const inWaterRows: ClickTarget[] = [];
  const collectedRows: ClickTarget[] = [];
  const buttons = main.querySelectorAll('button[data-drop]');
  for (const btn of buttons) {
    if (!isVisibleElement(win, btn)) continue;
    const target = makeTarget(doc, win, btn);
    if (collectedSection?.contains(btn)) {
      if (target && collectedRows.length < 4) collectedRows.push(target);
      continue;
    }
    if (aboardSection?.contains(btn)) continue;
    const text = cleanText(btn.textContent);
    if (!text.toLowerCase().includes('in the water')) continue;
    inWaterRowTexts.push(text);
    const baitValue = extractRowBaitValue(btn);
    if (baitValue !== null) inWaterRowBaitValues.push(baitValue);
    const nameEl = btn.querySelector('.whitespace-pre-wrap');
    const gearName = cleanText(nameEl?.textContent);
    if (gearName !== '') activeNames.push(gearName);
    if (target && inWaterRows.length < 4) inWaterRows.push(target);
  }
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const name of activeNames) {
    const key = name.toLowerCase();
    if (seen.has(key) && !duplicates.includes(name)) duplicates.push(name);
    seen.add(key);
  }
  return {
    filterAll,
    activeNames,
    inWaterRowTexts,
    inWaterRowBaitValues,
    duplicates,
    inWaterRows,
    collectedRows,
    inWaterCount: activeNames.length,
    collectedCount: collectedRows.length
  };
};

const stringProp = (target: object, key: string): string | null => {
  const value: unknown = Reflect.get(target, key);
  return typeof value === 'string' && value.trim() !== '' ? value : null;
};

const summarizeAction = (action: State['lastAction']): string => {
  if (action === null) return 'none';
  if (typeof action === 'string') return action;
  if ('Custom' in action) {
    const customObj = action.Custom as unknown as object;
    const rawArgs: unknown =
      Reflect.get(customObj, 'arguments') ?? action.Custom.args;
    return `Custom:${action.Custom.name}:${JSON.stringify(rawArgs ?? [])}`;
  }
  if ('Click' in action) {
    const fp = action.Click.fingerprint as unknown as object;
    const name =
      stringProp(fp, 'accessible_name') ??
      stringProp(fp, 'accessibleName') ??
      stringProp(fp, 'text_content') ??
      stringProp(fp, 'textContent') ??
      stringProp(fp, 'tag') ??
      'element';
    const normalized = cleanText(name)
      .replace(/\s*Saving…/g, '')
      .trim();
    return `Click:${normalized}`;
  }
  if ('PressKey' in action) return `PressKey:${String(action.PressKey.code)}`;
  if ('TypeText' in action) return `TypeText:${action.TypeText.text}`;
  return Object.keys(action).join(',');
};

const readSheetDetails = (
  gearDialog: HTMLElement | null,
  doc: Document,
  win: Window
) => {
  if (!gearDialog) {
    return {
      open: false,
      title: '',
      dirty: false,
      saveLabel: '',
      values: { label: '', bait: '', depth: '', notes: '' },
      catchValues: {
        dungenessKept: '',
        dungenessReleased: '',
        rockKept: '',
        rockReleased: ''
      },
      hasCollect: false,
      hasDropAgain: false,
      validationText: '',
      hasInvalidCatch: false,
      hasInvalidDepth: false,
      remoteBanner: null as string | null
    };
  }
  const headingEl = gearDialog.querySelector('h2, [id$="-title"]');
  const rawTitle = cleanText(headingEl?.textContent);
  const title = rawTitle.replace(/\bSaving\b/g, '').trim();
  const submitBtn = gearDialog.querySelector<HTMLElement>(
    'button[type="submit"]'
  );
  const saveLabel = submitBtn ? accessibleLabel(doc, submitBtn) : '';
  const dirty =
    saveLabel === 'Save' ||
    saveLabel === 'Save catch' ||
    saveLabel === 'Retry save';
  const hasCollect =
    findButton(gearDialog, doc, win, (l) => l === 'Collect') !== null;
  const hasDropAgain =
    findButton(gearDialog, doc, win, (l) => /drop .* again/i.test(l)) !== null;
  const invalidCatchInputs = [
    ...gearDialog.querySelectorAll('input[id$="-count"][aria-invalid="true"]')
  ];
  const depthErrEl = gearDialog.querySelector('[id$="-depth-error"]');
  const catchNoteEl = gearDialog.querySelector('[id$="-catch-note"]');
  const alertEl = gearDialog.querySelector('p[role="alert"]');
  const validationParts = [
    cleanText(depthErrEl?.textContent),
    invalidCatchInputs.length > 0 ? cleanText(catchNoteEl?.textContent) : '',
    cleanText(alertEl?.textContent)
  ].filter((part) => part !== '');
  const dialogText = cleanText(gearDialog.textContent);
  let remoteBanner: string | null = null;
  if (dialogText.includes('Removed by crew')) remoteBanner = 'removed';
  else if (dialogText.includes('Updated by crew')) remoteBanner = 'updated';
  return {
    open: true,
    title,
    dirty,
    saveLabel,
    values: readFormValues(gearDialog, doc),
    catchValues: readCatchValues(gearDialog, doc),
    hasCollect,
    hasDropAgain,
    validationText: validationParts.join(' | '),
    hasInvalidCatch: invalidCatchInputs.length > 0,
    hasInvalidDepth: depthErrEl !== null && isVisibleElement(win, depthErrEl),
    remoteBanner
  };
};

const readPastTrips = (
  main: HTMLElement | null,
  activeTab: string | null,
  gearDialog: HTMLElement | null,
  doc: Document,
  win: Window
) => {
  if (!main || activeTab !== 'Past trips') {
    return {
      listCount: 0,
      detailOpen: false,
      hasActiveOnlyControls: false,
      pastDropHasDeleteDrop: false,
      tripRows: [] as ClickTarget[],
      dropRows: [] as ClickTarget[],
      backButton: null as ClickTarget | null
    };
  }
  const tripButtons = [...main.querySelectorAll('button[data-trip]')].filter(
    (el): el is HTMLElement => isVisibleElement(win, el)
  );
  const tripRows = tripButtons
    .slice(0, 3)
    .map((el) => makeTarget(doc, win, el))
    .filter((t): t is ClickTarget => t !== null);
  const detailTitle = doc.getElementById('past-trip-title');
  const detailOpen = isVisibleElement(win, detailTitle);
  const dropButtons = detailOpen
    ? [...main.querySelectorAll('button[data-drop]')].filter(
        (el): el is HTMLElement => isVisibleElement(win, el)
      )
    : [];
  const dropRows = dropButtons
    .slice(0, 3)
    .map((el) => makeTarget(doc, win, el))
    .filter((t): t is ClickTarget => t !== null);
  const backButton = detailOpen
    ? findTarget(main, doc, win, (l) => l === 'All past trips')
    : null;
  const activeOnlyPattern = /^(Collect|Bring aboard|Move here)$|drop .* again/i;
  const activeInMain =
    detailOpen &&
    findButton(main, doc, win, (l) => activeOnlyPattern.test(l)) !== null;
  const activeInDialog =
    detailOpen &&
    gearDialog !== null &&
    findButton(gearDialog, doc, win, (l) => activeOnlyPattern.test(l)) !== null;
  const pastDropHasDeleteDrop =
    detailOpen &&
    gearDialog !== null &&
    findButton(gearDialog, doc, win, (l) => l === 'Delete drop') !== null;
  return {
    listCount: tripButtons.length,
    detailOpen,
    hasActiveOnlyControls: activeInMain || activeInDialog,
    pastDropHasDeleteDrop,
    tripRows,
    dropRows,
    backButton
  };
};

const readCrewAndConflicts = (doc: Document, win: Window) => {
  const crewBtn = findButton(doc, doc, win, (l) => /^Crew \d+/.test(l));
  const crewButtonLabel = crewBtn ? accessibleLabel(doc, crewBtn) : null;
  const alertEl = crewBtn?.querySelector('[data-crew-alert]') ?? null;
  const crewAlertAttr =
    alertEl && isVisibleElement(win, alertEl)
      ? alertEl.getAttribute('data-crew-alert')
      : null;
  const dialogs = [
    ...doc.querySelectorAll('[role="dialog"], [role="alertdialog"]')
  ].filter((el): el is HTMLElement => isVisibleElement(win, el));
  const crewDialog =
    dialogs.find(
      (d) =>
        d.getAttribute('role') === 'dialog' &&
        accessibleLabel(doc, d) === 'Crew'
    ) ?? null;
  const joinDialog =
    dialogs.find(
      (d) =>
        d.getAttribute('role') === 'dialog' &&
        accessibleLabel(doc, d) === 'Join trip'
    ) ?? null;
  const crewNameSaved =
    crewDialog !== null &&
    cleanText(crewDialog.textContent).includes('Name saved');
  const crewDisplayNameValue = crewDialog
    ? valueByLabel(crewDialog, doc, /^Display name$/i)
    : '';
  const conflictDrafts = crewDialog
    ? [...crewDialog.querySelectorAll('[data-conflict-draft]')].map((el) =>
        cleanText(el.textContent)
      )
    : [];
  const conflictBaitDrafts = crewDialog
    ? [
        ...crewDialog.querySelectorAll(
          '[data-conflict-field="bait"] [data-conflict-draft]'
        )
      ].map((el) => cleanText(el.textContent))
    : [];
  const conflictCrewValues = crewDialog
    ? [...crewDialog.querySelectorAll('[data-conflict-crew]')].map((el) =>
        cleanText(el.textContent)
      )
    : [];
  const recoveryItems = crewDialog
    ? [...crewDialog.querySelectorAll('[data-recovery-item]')].map((el) =>
        cleanText(el.textContent)
      )
    : [];
  const hasConflictResolutionButtons =
    crewDialog !== null &&
    findButton(crewDialog, doc, win, (l) => l === 'Reapply') !== null &&
    findButton(crewDialog, doc, win, (l) => l === 'Keep latest') !== null;
  const main = doc.querySelector('main');
  const unsentEl = main
    ? [...main.querySelectorAll('[role="status"]')].find((el) =>
        cleanText(el.textContent).includes('Unsent edits')
      )
    : undefined;
  return {
    crewBtn,
    crewButtonLabel,
    crewAlertAttr,
    crewDialog,
    crewNameSaved,
    crewDisplayNameValue,
    joinDialog,
    hasConflictResolutionButtons,
    conflictDrafts,
    conflictBaitDrafts,
    conflictCrewValues,
    recoveryItems,
    unsentBannerText: cleanText(unsentEl?.textContent)
  };
};

const collectDialogTargets = (
  topDialog: HTMLElement | null,
  confirmDialog: HTMLElement | null,
  crewDialog: HTMLElement | null,
  joinDialog: HTMLElement | null,
  doc: Document,
  win: Window
) => {
  const root = topDialog ?? doc;
  const hasDialog = topDialog !== null;
  const shortcutEls = hasDialog
    ? visibleButtonsIn(topDialog, win).filter((el) =>
        /^-?\d+(?:\.\d+)? ft$/.test(accessibleLabel(doc, el))
      )
    : [];
  return {
    dialogClose: hasDialog
      ? findTarget(topDialog, doc, win, (l) => l === 'Close')
      : null,
    dialogSave: hasDialog
      ? findTarget(
          topDialog,
          doc,
          win,
          (l) =>
            l === 'Save' ||
            l === 'Save catch' ||
            l === 'Done' ||
            l === 'Retry save'
        )
      : null,
    dialogCollect: hasDialog
      ? findTarget(topDialog, doc, win, (l) => l === 'Collect')
      : null,
    dialogUndoCollect: hasDialog
      ? findTarget(topDialog, doc, win, (l) => l === 'Undo collect')
      : null,
    dialogDropAgain: hasDialog
      ? findTarget(topDialog, doc, win, (l) => /drop .* again/i.test(l))
      : null,
    dialogDetailsToggle: hasDialog
      ? findTarget(topDialog, doc, win, (l) => /^(Details|Last soak)\b/.test(l))
      : null,
    dialogDeleteDrop: hasDialog
      ? findTarget(topDialog, doc, win, (l) => l === 'Delete drop')
      : null,
    dialogAddNotes: hasDialog
      ? findTarget(topDialog, doc, win, (l) => l === 'Add notes')
      : null,
    dialogClearPrep: hasDialog
      ? findTarget(topDialog, doc, win, (l) => l === 'Clear preparation')
      : null,
    dialogNothingCaught: hasDialog
      ? findTarget(topDialog, doc, win, (l) => l === 'Nothing caught')
      : null,
    dialogMoreDungeness: hasDialog
      ? findTarget(topDialog, doc, win, (l) => l === 'One more Dungeness kept')
      : null,
    dialogFewerDungeness: hasDialog
      ? findTarget(topDialog, doc, win, (l) => l === 'One fewer Dungeness kept')
      : null,
    dialogReleasedToggle: hasDialog
      ? findTarget(topDialog, doc, win, (l) => l === 'Released')
      : null,
    dialogDepthShortcuts: shortcutEls
      .slice(0, 2)
      .map((el) => makeTarget(doc, win, el))
      .filter((t): t is ClickTarget => t !== null),
    confirmKeepEditing: confirmDialog
      ? findTarget(confirmDialog, doc, win, (l) => l === 'Keep editing')
      : null,
    confirmDiscardChanges: confirmDialog
      ? findTarget(confirmDialog, doc, win, (l) => l === 'Discard changes')
      : null,
    confirmGo:
      confirmDialog !== null
        ? findTarget(
            confirmDialog,
            doc,
            win,
            (l) =>
              l === 'End trip' ||
              l === 'Discard edit' ||
              l === 'Discard changes' ||
              l === 'Leave trip' ||
              l === 'Remove' ||
              l === 'Share trip' ||
              l === 'Undo collect'
          )
        : null,
    confirmKeep:
      confirmDialog !== null
        ? findTarget(confirmDialog, doc, win, (l) =>
            /^(Keep |Stay |Cancel$)/.test(l)
          )
        : null,
    crewReapply: crewDialog
      ? findTarget(crewDialog, doc, win, (l) => l === 'Reapply')
      : null,
    crewKeepLatest: crewDialog
      ? findTarget(crewDialog, doc, win, (l) => l === 'Keep latest')
      : null,
    crewDiscardRecovery: crewDialog
      ? findTarget(crewDialog, doc, win, (l) => l === 'Discard')
      : null,
    crewSaveName: crewDialog
      ? findTarget(crewDialog, doc, win, (l) => l === 'Save name')
      : null,
    crewLeaveTrip: crewDialog
      ? findTarget(crewDialog, doc, win, (l) => l === 'Leave trip')
      : null,
    joinConfirm: joinDialog
      ? findTarget(
          joinDialog,
          doc,
          win,
          (l) =>
            l === 'Join trip' ||
            l === 'Switch trip' ||
            l === 'End current trip and join'
        )
      : null,
    accountButton: findTarget(root, doc, win, (l) => /^Account/.test(l))
  };
};

export const clickOf = (target: ClickTarget): ActionTemplate => ({
  Click: {
    fingerprint: target.fingerprint,
    point: {
      x: [target.xMin, target.xMax],
      y: [target.yMin, target.yMax]
    }
  }
});

export const ui = extract((state: State): UiSnapshot => {
  const doc = state.document;
  const win = state.window;
  const main = doc.querySelector('main');
  const tabs = [...doc.querySelectorAll('[role="tab"]')].filter(
    (el): el is HTMLElement => isVisibleElement(win, el)
  );
  const selectedTab = tabs.find(
    (el) => el.getAttribute('aria-selected') === 'true'
  );
  const activeTab = selectedTab ? cleanText(selectedTab.textContent) : null;
  const visiblePanels = [...doc.querySelectorAll('[role="tabpanel"]')].filter(
    (el) => isVisibleElement(win, el)
  );
  const dialogs = [
    ...doc.querySelectorAll('[role="dialog"], [role="alertdialog"]')
  ].filter((el): el is HTMLElement => isVisibleElement(win, el));
  const topDialog =
    dialogs.findLast((dialog) => {
      const rect = dialog.getBoundingClientRect();
      const hit = doc.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2
      );
      return hit?.closest('[role="dialog"], [role="alertdialog"]') === dialog;
    }) ?? null;
  const nextDropDialog =
    dialogs.find((d) => d.querySelector('form#next-drop-form') !== null) ??
    null;
  const gearDialog =
    dialogs.find((d) => d.querySelector('form#gear-sheet-form') !== null) ??
    null;
  const confirmDialog =
    topDialog?.getAttribute('role') === 'alertdialog' ? topDialog : null;
  const activeEl = doc.activeElement;
  const focusInDialogStack =
    dialogs.length === 0 ||
    (topDialog !== null &&
      activeEl?.closest('[role="dialog"], [role="alertdialog"]') === topDialog);
  const dialogAnimating = dialogs.some((d) => isRunningAnimation(doc, d));
  const crew = readCrewAndConflicts(doc, win);
  const offlineActive =
    !win.navigator.onLine ||
    (crew.crewButtonLabel?.includes('offline') ?? false);
  const consoleErrors = readConsoleErrors(state, offlineActive);
  const nextDrop = measureNextDrop(nextDropDialog, doc, win);
  const sheet = readSheetDetails(gearDialog, doc, win);
  const gearList = readGearList(main, activeTab, doc, win);
  const pastTrips = readPastTrips(main, activeTab, gearDialog, doc, win);
  const messages = doc.querySelector('[aria-label="Messages"]');
  const toastItem = messages?.querySelector('li, [role="listitem"]') ?? null;
  const toastText = isVisibleElement(win, toastItem)
    ? cleanText(toastItem.textContent)
    : '';
  const undoTarget = messages
    ? findTarget(messages, doc, win, (l) => l === 'Undo')
    : null;
  const turnOnLocation = findTarget(
    doc,
    doc,
    win,
    (l) => l === 'Turn on location'
  );
  const dropButton = findTarget(doc, doc, win, (l) => /^Drop /.test(l));
  const nextDropButton = findTarget(doc, doc, win, (l) =>
    /^Next drop\b/.test(l)
  );
  const kindGroup = doc.querySelector(
    '[role="radiogroup"][aria-label="Gear to drop"]'
  );
  const saveWithoutPosition = findTarget(
    doc,
    doc,
    win,
    (l) => l === 'Save without position'
  );
  const bodyText = cleanText(doc.body.innerText);
  const cancelPosition = findTarget(doc, doc, win, (l) => l === 'Cancel');
  const dropAvailable =
    dropButton !== null ||
    turnOnLocation !== null ||
    (saveWithoutPosition !== null && cancelPosition !== null) ||
    (bodyText.includes('All gear in water') &&
      findTarget(doc, doc, win, (l) => l === 'Gear') !== null);
  const savingDrop =
    bodyText.includes('Saving drop') ||
    findButton(
      doc,
      doc,
      win,
      (label, el) =>
        /^Drop /.test(label) && el.getAttribute('aria-busy') === 'true'
    ) !== null;
  const panelText = main ? cleanText(main.innerText) : '';
  const panelExplained = panelText.includes("Couldn't load")
    ? main !== null && findTarget(main, doc, win, (l) => l === 'Retry') !== null
    : activeTab === 'Map' || panelText !== '';
  const visibleAccountAMarkers = ACCOUNT_A_MARKERS.filter((marker) =>
    bodyText.includes(marker)
  );
  const appUsable =
    dropButton !== null ||
    turnOnLocation !== null ||
    saveWithoutPosition !== null ||
    dialogs.length > 0 ||
    (activeTab === 'Gear' &&
      main !== null &&
      cleanText(main.textContent).includes('Gear')) ||
    (activeTab === 'Past trips' &&
      main !== null &&
      (cleanText(main.textContent).includes('Past trips') ||
        pastTrips.detailOpen));
  const dialogTargets = collectDialogTargets(
    topDialog,
    confirmDialog,
    crew.crewDialog,
    crew.joinDialog,
    doc,
    win
  );
  const banner = doc.querySelector('header');
  const accountBtn = banner
    ? findTarget(banner, doc, win, (l) => /^Account/.test(l))
    : dialogTargets.accountButton;

  return {
    nowMs: Date.now(),
    url: win.location.href,
    uncaughtCount: state.errors.uncaughtExceptions.length,
    uncaughtMessages: state.errors.uncaughtExceptions.slice(0, 3).map((e) => {
      const desc = e.remote_object?.description ?? e.text;
      const topFrame = e.stacktrace?.[0];
      return topFrame
        ? `${desc} @ ${topFrame.url}:${String(topFrame.line)}:${String(topFrame.column)}`
        : desc;
    }),
    consoleErrorCount: consoleErrors.length,
    consoleErrors: consoleErrors.slice(0, 3),
    leakedCoordUrls: readLeakedCoordUrls(win),
    clerkResourceUrls: readClerkResourceUrls(win),
    activeTab,
    visibleTabPanelCount: visiblePanels.length,
    appUsable,
    hasLocationIntro: turnOnLocation !== null,
    gettingPosition: saveWithoutPosition !== null,
    innerWidth: win.innerWidth,
    innerHeight: win.innerHeight,
    scrollWidth: doc.documentElement.scrollWidth,
    horizontalOverflowPx: Math.max(
      0,
      doc.documentElement.scrollWidth - win.innerWidth
    ),
    dialogCount: dialogs.length,
    topDialogRole: topDialog?.getAttribute('role') ?? null,
    topDialogTitle: topDialog ? accessibleLabel(doc, topDialog) : '',
    dialogAnimating,
    focusInDialogStack,
    topDialogHasExit: confirmDialog
      ? dialogTargets.confirmKeep !== null
      : dialogTargets.dialogClose !== null,
    dropAvailable,
    savingDrop,
    panelExplained,
    clippedSheetControls: collectClippedControls(topDialog, doc, win),
    nextDropOpen: nextDrop.open,
    nextDropSaveCount: nextDrop.saveCount,
    nextDropSaveWidthDeltaPx: nextDrop.saveWidthDeltaPx,
    nextDropDepthShortcuts: nextDrop.depthShortcuts,
    nextDropDepthShortcutsValid: nextDrop.depthShortcutsValid,
    nextDropValues: nextDrop.values,
    nextDropReady: nextDropButton?.label === 'Next drop ready',
    gearSheetOpen: sheet.open,
    gearSheetTitle: sheet.title,
    gearSheetDirty: sheet.dirty,
    gearSheetSaveLabel: sheet.saveLabel,
    gearSheetValues: sheet.values,
    gearSheetCatch: sheet.catchValues,
    gearSheetHasCollect: sheet.hasCollect,
    gearSheetHasDropAgain: sheet.hasDropAgain,
    gearSheetValidationText: sheet.validationText,
    gearSheetHasInvalidCatch: sheet.hasInvalidCatch,
    gearSheetHasInvalidDepth: sheet.hasInvalidDepth,
    gearSheetRemoteBanner: sheet.remoteBanner,
    unsavedConfirmOpen:
      confirmDialog !== null &&
      accessibleLabel(doc, confirmDialog) === 'Unsaved changes',
    gearFilterAll: gearList.filterAll,
    activeDeployedGearNames: gearList.activeNames,
    inWaterRowTexts: gearList.inWaterRowTexts,
    inWaterRowBaitValues: gearList.inWaterRowBaitValues,
    duplicateActiveGearNames: gearList.duplicates,
    inWaterRowCount: gearList.inWaterCount,
    collectedRowCount: gearList.collectedCount,
    pastTripListCount: pastTrips.listCount,
    pastTripDetailOpen: pastTrips.detailOpen,
    pastTripHasActiveOnlyControls: pastTrips.hasActiveOnlyControls,
    pastDropHasDeleteDrop: pastTrips.pastDropHasDeleteDrop,
    toastText,
    hasUndoButton: undoTarget !== null,
    crewButtonLabel: crew.crewButtonLabel,
    crewAlertAttr: crew.crewAlertAttr,
    crewSheetOpen: crew.crewDialog !== null,
    crewNameSaved: crew.crewNameSaved,
    crewDisplayNameValue: crew.crewDisplayNameValue,
    joinSheetOpen: crew.joinDialog !== null,
    hasConflictResolutionButtons: crew.hasConflictResolutionButtons,
    conflictDrafts: crew.conflictDrafts,
    conflictBaitDrafts: crew.conflictBaitDrafts,
    conflictCrewValues: crew.conflictCrewValues,
    recoveryItems: crew.recoveryItems,
    unsentBannerText: crew.unsentBannerText,
    visibleAccountAMarkers,
    accountBVisible: bodyText.includes(ACCOUNT_B_EMAIL),
    lastActionSummary: summarizeAction(state.lastAction),
    targets: {
      tabs: tabs
        .map((el) => makeTarget(doc, win, el))
        .filter((t): t is ClickTarget => t !== null),
      turnOnLocation,
      dropButton,
      nextDropButton,
      kindPot: kindGroup
        ? findTarget(kindGroup, doc, win, (l) => l === 'Pot')
        : null,
      kindNet: kindGroup
        ? findTarget(kindGroup, doc, win, (l) => l === 'Net')
        : null,
      saveWithoutPosition,
      cancelPosition,
      undoButton: undoTarget,
      crewButton: makeTarget(doc, win, crew.crewBtn),
      endTrip: main
        ? findTarget(main, doc, win, (l) => l === 'End trip')
        : null,
      inWaterRows: gearList.inWaterRows,
      revealCollected: main
        ? findTarget(
            main,
            doc,
            win,
            (label, element) =>
              /^Collected\b/.test(label) &&
              element.getAttribute('aria-expanded') === 'false'
          )
        : null,
      collectedRows: gearList.collectedRows,
      pastTripRows: pastTrips.tripRows,
      pastDropRows: pastTrips.dropRows,
      backToPastList: pastTrips.backButton,
      ...dialogTargets,
      accountButton: accountBtn
    }
  };
});

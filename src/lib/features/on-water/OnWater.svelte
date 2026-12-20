<script lang="ts">
  import { Result } from 'effect';
  import { Button } from '@ui-sdk/svelte/button';
  import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/svelte/tabs';
  import { elementRef } from '#lib/shared/element-ref.js';
  import { onMount, tick } from 'svelte';
  import {
    keepScreenAwakeWhile,
    OfflineAccess
  } from '#lib/features/app-shell/index.js';
  import {
    capturePendingJoin,
    CloudSync,
    loadSharedController,
    type SharedSessionController
  } from '#lib/features/cloud-sync/index.js';
  import {
    Compass,
    compassChoice,
    compassSupported,
    deviceCompass
  } from '#lib/features/compass/index.js';
  import {
    PositionWatch,
    readiness as watchReadiness
  } from '#lib/features/location/index.js';
  import type { Camera } from '#lib/features/map/index.js';
  import {
    activeGear,
    alarmTime,
    gearName,
    inWaterCount,
    isInWater,
    loadSharedRuntime,
    type Drop,
    type DropAttempt,
    type DropDetails,
    type Kind
  } from '#lib/features/trip/index.js';
  import { FOCUS_SHELL, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import { lazyView } from '#lib/shared/lazy-view.svelte.js';
  import LazySheet from './LazySheet.svelte';
  import Confirm from './Confirm.svelte';
  import { crewAlertOf } from './controls';
  import DirectionCue from './DirectionCue.svelte';
  import AlarmSoundControl from './AlarmSoundControl.svelte';
  import DockRow from './DockRow.svelte';
  import DockStatus from './DockStatus.svelte';
  import DropControl from './DropControl.svelte';
  import {
    GearSheetSession,
    openerFocus,
    type SheetOrigin,
    type SheetSubject
  } from './gear-sheet.svelte';
  import { pastPinId } from './gear-here';
  import GearSheet from './GearSheet.svelte';
  import GettingPosition from './GettingPosition.svelte';
  import SavingDrop from './SavingDrop.svelte';
  import LocationIntro from './LocationIntro.svelte';
  import LoadFailed from './LoadFailed.svelte';
  import LoadWaiting from './LoadWaiting.svelte';
  import LocationSteps from './LocationSteps.svelte';
  import { setupChoices } from './setup-options';
  import { DEFAULT_MAP_FILTER, filterToShow } from './map-filter';
  import MapTab from './MapTab.svelte';
  import NextDropSheet, {
    type NextDropSaveInput
  } from './NextDropSheet.svelte';
  import {
    latestDropSetup,
    priorSetup,
    repeatableSetup,
    setupOf,
    type PrepSetup
  } from './next-drop-prep';
  import { OnWater, type Undo } from './on-water.svelte';
  import {
    locationExplained,
    rememberLocationExplained,
    saveKind,
    savedKind
  } from './preferences';
  import type { BoardSlot, RosterGear, SaveGearOutcome } from './roster.svelte';
  import { TABS, tabOf, type Tab } from './tabs';

  const TICK_MS = 15_000;
  const DROP_PANEL_AFTER_MS = 500;
  const FONT_WAIT_MS = 120;
  const PREFETCH_MS = 1500;
  const INTER = 'Inter Variable Web';
  const OFFLINE_FAILURE = 'Offline unavailable · Retry in Account';
  const TRIP_LOAD_FAILED = "Couldn't load the trip";
  const DAMAGED_TRIP = 'Set aside in Past trips';

  const gearListView = lazyView(() => import('./GearList.svelte'));
  const pastTripsView = lazyView(() => import('./PastTrips.svelte'));
  const endTripView = lazyView(() => import('./EndTripSheet.svelte'));
  const accountView = lazyView(() => import('./AccountSheet.svelte'));
  const crewView = lazyView(() => import('./CrewSheet.svelte'));
  const joinTripView = lazyView(() => import('./JoinTripSheet.svelte'));

  const initialPendingJoin = capturePendingJoin();
  const offline = new OfflineAccess();
  const watch = new PositionWatch();
  const water = new OnWater(watch);
  const damagedDetail = $derived(water.damaged ? DAMAGED_TRIP : undefined);
  const roster = water.roster;
  const cloud = CloudSync.fromEnv(water.sync);
  let endedTripId = $state<string | null>(null);
  let shared = $state.raw<SharedSessionController | null>(null);
  let sharedLoading: Promise<SharedSessionController | null> | null = null;
  let disconnectShared: (() => void) | null = null;
  let mounted = false;
  let destroyed = false;

  const ensureShared = (): Promise<SharedSessionController | null> => {
    if (!cloud.canJoin) return Promise.resolve(null);
    if (shared !== null) return Promise.resolve(shared);
    sharedLoading ??= Promise.all([
      loadSharedController(),
      loadSharedRuntime(),
      import('./shared-actions')
    ])
      .then(([Controller, runtime, { createSharedOnWaterActions }]) => {
        if (destroyed) return null;
        const controller = Controller.fromCloud(water.sharedStore, cloud, {
          onUndoChanged: () => {
            water.sharedUndoChanged();
          },
          onRenumbered: ({ dropId, number }) => {
            water.sharedRenumbered(dropId, number);
          },
          onRemoteEvent: (event) => {
            water.handleSharedRemoteEvent(event);
            if (
              event.kind === 'finalized' &&
              event.reason === 'ended' &&
              event.archivedTripId !== null
            ) {
              endedTripId = event.archivedTripId;
            }
          }
        });
        if (!controller) return null;
        shared = controller;
        water.attachSharedActions(
          createSharedOnWaterActions(water.sharedHost, controller, runtime)
        );
        if (mounted && !disconnectShared) {
          disconnectShared = controller.connect();
        }
        return controller;
      })
      .finally(() => {
        sharedLoading = null;
      });
    return sharedLoading;
  };
  const unsubSignInBarrier = cloud.onBeforeSignIn(async (userId) => {
    const summary = await water.peekGuestSummary();
    if (Result.isFailure(summary)) {
      return Promise.reject(new Error('guest-summary-read-failed'));
    }
    if (!summary.success.hasGuestWork) return;
    const controller = shared ?? (await ensureShared());
    if (!controller) {
      return Promise.reject(new Error('shared-controller-unavailable'));
    }
    await controller.displaceGuestForSignIn(userId);
    water.clearNotice();
    endedTripId = null;
    dismissPrincipalSheets();
  });
  water.observeQueued((pending) => {
    cloud.wrote(pending);
  });
  const readiness = watchReadiness(watch);
  keepScreenAwakeWhile(() => water.trip !== null);
  const compassShown = compassSupported();
  const compass = new Compass({
    sensor: deviceCompass,
    choice: compassChoice,
    position: watch.latest,
    now: Date.now
  });

  let painted = $state(false);
  let fontProbe = $state<HTMLSpanElement | null>(null);
  let systemProbe = $state<HTMLSpanElement | null>(null);
  const fonts = document.fonts as FontFaceSet | undefined;
  const showShell = (font: 'inter' | 'fallback') => {
    if (destroyed || painted) return;
    clearTimeout(fontDeadline);
    document.documentElement.dataset.font = font;
    painted = true;
    performance.mark('krab-shell-painted');
  };
  const fontDeadline = setTimeout(() => {
    showShell('fallback');
  }, FONT_WAIT_MS);
  const interLoaded = (set: FontFaceSet) => {
    let loaded = false;
    set.forEach((face) => {
      if (face.status === 'loaded' && face.family.replaceAll('"', '') === INTER)
        loaded = true;
    });
    return loaded;
  };
  const interRendered = () => {
    if (destroyed || painted || !fontProbe || !systemProbe) return false;
    return (
      fontProbe.getBoundingClientRect().width !==
      systemProbe.getBoundingClientRect().width
    );
  };
  if (fonts && interLoaded(fonts)) showShell('inter');
  else
    void fonts?.load(`1em "${INTER}"`).then(
      () => {
        if (destroyed || painted) return;
        if (interRendered()) showShell('inter');
      },
      () => undefined
    );

  $effect(() => {
    const probe = fontProbe;
    if (!probe || painted) return;
    const settled = new ResizeObserver(() => {
      if (interRendered()) showShell('inter');
    });
    settled.observe(probe);
    return () => {
      settled.disconnect();
    };
  });

  let tab = $state<Tab>('map');
  let mapKept = $state(false);
  let gearKept = $state(false);
  let wide = $state(false);
  let kind = $state(savedKind());
  let locationMode = $state<'intro' | 'skipped' | 'enabled'>(
    locationExplained() || watch.off === 'unsupported' ? 'enabled' : 'intro'
  );
  const locationOff = $derived.by(() => {
    if (locationMode === 'skipped') return 'skipped';
    return readiness.fix ? null : watch.off;
  });
  let now = $state(Date.now());
  let acquireNow = $state(Date.now());
  let dropButton = $state<HTMLButtonElement>();
  let prepareButton = $state<HTMLButtonElement>();
  let nextOpen = $state(false);
  let nextTarget = $state.raw<RosterGear | null>(null);
  let nextTargetRev = $state<number | undefined>(undefined);
  let nextOpener: HTMLElement | null = null;
  let nextFromDock = false;
  let nextFocusCode: string | null = null;
  let nextRemoved = false;
  let nextRemovedNeighborCode: string | null = null;
  let nextRemovedNeighborDropId: string | null = null;
  let gearList = $state<{
    revealRenamed: (code: string) => void;
    neighborAfterRemove: (target: RosterGear) => BoardSlot | null;
    clearEmptyFilters: () => void;
    liveFocusTarget: (
      code: string | null,
      opener: HTMLElement | null
    ) => HTMLElement | null;
  }>();
  let lastPrepared = $state.raw<{
    setup: PrepSetup;
    at: number;
    code: string | null;
  } | null>(null);
  let camera = $state.raw<Camera | null>(null);
  let main = $state<HTMLElement>();
  const scrolls: Record<Tab, number> = { map: 0, gear: 0, trips: 0 };
  let gearHeading = $state<HTMLHeadingElement>();
  let stepsOpen = $state(false);
  let stepsOpener: HTMLElement | null = null;
  let showOnMap = $state<string | null>(null);
  let mapSelection = $state.raw<Drop | { id: string; past: true } | null>(null);
  let dropNoticeOnShow = $state<number | null>(null);
  let mapFilter = $state({ ...DEFAULT_MAP_FILTER });
  let mapTabButton = $state<HTMLButtonElement>();
  let endButton = $state<HTMLButtonElement>();
  let endOpen = $state(false);
  let ending = $state(false);
  let accountOpen = $state(cloud.returningProvider !== null);
  let accountButton = $state<HTMLButtonElement>();
  let crewOpen = $state(false);
  let autoOpenedJoin =
    initialPendingJoin !== null &&
    cloud.canJoin &&
    cloud.returningProvider === null;
  let joinOpen = $state(autoOpenedJoin);
  let shareConfirmOpen = $state(false);
  let shareBusy = $state(false);
  let pendingIntent = $state<'share' | 'join' | null>(
    initialPendingJoin !== null && cloud.returningProvider !== null
      ? 'join'
      : null
  );
  let mapCrewButton = $state<HTMLButtonElement>();
  let gearCrewButton = $state<HTMLButtonElement>();
  let shareButton = $state<HTMLButtonElement>();
  let joinButton = $state<HTMLButtonElement>();
  let pastTripId = $state<string | null>(null);
  let pastTrips = $state<{ heading: () => HTMLElement | null }>();
  let pastShow = $state<string | null>(null);
  let droppingAgain = $state(false);
  let slowAttempt = $state.raw<DropAttempt | null>(null);
  let dropReplaced = false;
  const busy = $derived(water.pending !== null || water.retrying);
  let skippedAttempt = $state.raw<DropAttempt | null>(null);
  const savingAttempt = $derived(water.pending?.attempt ?? null);
  const waitedForPosition = $derived(
    water.pending?.waited && water.pending.attempt !== skippedAttempt
  );
  const acquiringAttempt = $derived(
    waitedForPosition && water.pending?.phase === 'acquiring'
      ? water.pending.attempt
      : null
  );
  const acquiring = $derived(acquiringAttempt !== null);
  const showDropPanel = $derived(
    savingAttempt !== null && slowAttempt === savingAttempt
  );
  const pendingLabel = $derived.by(() => {
    if (acquiring) return 'Getting position';
    return water.pending ? 'Saving drop' : null;
  });

  const gearSheet = new GearSheetSession({
    trips: () => allTrips,
    prepared: () => preparedSetups,
    adjustSoak: (tripId, op) => water.adjustSoak(tripId, op),
    save: (dropId, edit, nextKind, sharedBase, tripId) =>
      water.save(dropId, edit, nextKind, sharedBase, tripId),
    reassign: (dropId, code, swapId, tripId) =>
      water.reassign(dropId, code, swapId, tripId),
    collect: (dropId, tripId) => water.collect(dropId, tripId),
    lift: (dropId, tripId) => water.lift(dropId, tripId),
    undoLift: (dropId, name, tripId) =>
      water.undoLift(dropId, name, undefined, tripId),
    move: async (dropId, tripId) => {
      const moved = await water.move(dropId, tripId);
      now = Date.now();
      return moved;
    },
    remove: (dropId, tripId) => water.remove(dropId, tripId),
    undoCollect: (dropId, name, tripId) =>
      water.undoCollect(dropId, name, undefined, tripId),
    saving: (dropId) => water.saving(dropId),
    placementBlocked: (code, id) => water.placementBlocked(code, id),
    observeStored: (observer) => {
      water.observeStored(observer);
    },
    dropAgain: (dropId) => {
      if (busy) return;
      now = Date.now();
      droppingAgain = true;
      void water.dropAgain(dropId).then((saved) => {
        droppingAgain = false;
        return focusDropAfterSave(saved);
      });
      skipIfOff();
    },
    saveLost: (name) => {
      water.saveLost(name);
    },
    showOnMap: (target) => {
      show(target);
    },
    isSharedDrop: (dropId, tripId) => water.isSharedDrop(dropId, tripId),
    sharedRevOf: (dropId, tripId) => water.sharedRevOf(dropId, tripId)
  });
  const rowStatus = $derived(
    locationMode === 'intro' ? null : readiness.status
  );
  const dockStatus = $derived(
    acquiring && rowStatus?.kind === 'finding' ? null : rowStatus
  );
  const gear = $derived(
    water.trip
      ? activeGear(water.trip, readiness.fix, now, mapFilter.days)
      : null
  );
  const board = $derived(roster.board(gear));
  const selectedRow = $derived(
    mapSelection && !('past' in mapSelection) && isInWater(mapSelection)
      ? gear?.inWater.find((row) => row.drop.id === mapSelection?.id)
      : null
  );
  const panelShown = $derived(
    tab === 'map' || (tab === 'gear' && (waitedForPosition || showDropPanel))
  );
  const rowShown = $derived(
    tab === 'map' ||
      water.notice !== null ||
      water.unsaved.length > 0 ||
      (tab === 'gear' && locationOff !== null)
  );
  const alarms = $derived.by(() => {
    const trip = water.trip;
    if (!trip) return [];
    return trip.drops
      .flatMap((drop) => {
        const at = isInWater(drop) ? alarmTime(drop) : null;
        return at === null ? [] : [{ at, drop }];
      })
      .sort((a, b) => a.at - b.at);
  });
  const due = $derived(alarms.filter((item) => item.at <= now));
  const dueKeys = $derived(
    due.length
      ? JSON.stringify(due.map(({ drop, at }) => [drop.id, drop.alarm?.id, at]))
      : null
  );
  $effect(() => {
    if (dueKeys) return gearSheet.alarmSound.repeatWhileDue();
  });
  const dueDrop = $derived(due.at(0)?.drop);
  const dueGear = $derived(
    dueDrop ? water.trip?.gear.find((item) => item.id === dueDrop.gearId) : null
  );
  const dockShown = $derived(rowShown || panelShown || dueDrop !== undefined);
  const sheetDirection = $derived.by(() => {
    const shown = gearSheet.subject;
    if (!shown || !gear || shown.trip.endedAt !== null) return null;
    return (
      gear.inWater.find((row) => row.drop.id === shown.drop.id)?.direction ??
      null
    );
  });

  const endedTrip = $derived(
    !water.trip && endedTripId
      ? (water.past.find((item) => item.id === endedTripId) ?? null)
      : null
  );

  const clearMapSelection = () => {
    showOnMap = null;
    mapSelection = null;
  };

  const dismissPrincipalSheets = () => {
    gearSheet.forceClose();
    nextOpen = false;
    nextTarget = null;
    nextTargetRev = undefined;
    crewOpen = false;
    joinOpen = false;
    autoOpenedJoin = false;
    endOpen = false;
    shareConfirmOpen = false;
    clearMapSelection();
  };

  $effect(() => {
    if (!mapSelection) return;
    if ('past' in mapSelection) {
      if (!mapFilter.past) clearMapSelection();
      return;
    }
    const visible = isInWater(mapSelection)
      ? Boolean(selectedRow?.drop.position)
      : mapSelection.collectedAt !== null && mapFilter.collected;
    if (!visible || !gear?.inDays.has(mapSelection.id)) clearMapSelection();
  });

  $effect(() => {
    if (water.trip) endedTripId = null;
  });

  $effect(() => {
    if (tab === 'map' && water.load === 'ready') mapKept = true;
  });

  $effect(() => {
    const update = () => {
      now = Date.now();
    };
    document.addEventListener('visibilitychange', update);
    const timer = setInterval(update, TICK_MS);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  });

  $effect(() => {
    const next = alarms.find((alarm) => alarm.at > now);
    if (!next || next.at - now > TICK_MS) return;
    const timer = setTimeout(
      () => {
        now = Date.now();
      },
      Math.max(0, next.at - Date.now())
    );
    return () => {
      clearTimeout(timer);
    };
  });

  $effect(() => {
    if (!acquiring) return;
    acquireNow = Date.now();
    const timer = setInterval(() => {
      acquireNow = Date.now();
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  });

  $effect(() => {
    const attempt = savingAttempt;
    if (!attempt) return;
    const timer = setTimeout(() => {
      slowAttempt = attempt;
    }, DROP_PANEL_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  });

  $effect(() => {
    if (showDropPanel) dropReplaced = true;
  });

  $effect(() => {
    if (locationMode !== 'enabled') return;
    watch.start();
    return () => {
      watch.stop();
    };
  });

  onMount(() => {
    mounted = true;
    const prefetch = () => {
      void gearListView.request();
    };
    const idle =
      typeof window.requestIdleCallback === 'function'
        ? window.requestIdleCallback(prefetch, { timeout: PREFETCH_MS })
        : null;
    const prefetchTimer =
      idle === null ? setTimeout(prefetch, PREFETCH_MS) : undefined;
    const stopOffline = offline.start(() => {
      if (
        destroyed ||
        accountOpen ||
        water.notice ||
        water.pending ||
        water.unsaved.length
      )
        return;
      water.sayPassive(OFFLINE_FAILURE);
    });
    const disconnectCloud = cloud.connect();
    if (shared && !disconnectShared) {
      disconnectShared = shared.connect();
    }
    return () => {
      destroyed = true;
      gearSheet.alarmSound.disable();
      mounted = false;
      clearTimeout(fontDeadline);
      if (idle !== null) window.cancelIdleCallback(idle);
      clearTimeout(prefetchTimer);
      disconnectShared?.();
      disconnectShared = null;
      unsubSignInBarrier();
      stopOffline?.();
      disconnectCloud();
    };
  });

  let guestBootChecked = false;
  $effect(() => {
    if (
      !cloud.canJoin ||
      shared !== null ||
      cloud.hasPendingAccountBoot ||
      guestBootChecked
    ) {
      return;
    }
    guestBootChecked = true;
    void water.peekGuestSummary().then((summary) => {
      if (destroyed || shared !== null || cloud.hasPendingAccountBoot) return;
      if (
        Result.isSuccess(summary) &&
        (summary.success.hasGuestWork || summary.success.hasGuestRecovery)
      ) {
        void ensureShared();
      }
    });
  });

  $effect(() => {
    if (
      cloud.canJoin &&
      shared === null &&
      (initialPendingJoin !== null ||
        cloud.rememberedUserId !== null ||
        cloud.verified ||
        cloud.checking ||
        cloud.returningProvider !== null ||
        joinOpen ||
        crewOpen ||
        (accountOpen && cloud.status.kind === 'signed-in'))
    ) {
      void ensureShared();
    }
  });

  $effect.pre(() => {
    water.syncSharedRoster();
  });

  $effect(() => {
    if (shared && !shared.active && crewOpen) crewOpen = false;
  });

  let seenPreparedRecovery = 0;
  $effect(() => {
    const tickCount = shared?.preparedRecoveryTick ?? 0;
    if (tickCount === seenPreparedRecovery) return;
    seenPreparedRecovery = tickCount;
    if (autoOpenedJoin && joinOpen) {
      joinOpen = false;
      autoOpenedJoin = false;
    }
  });

  const activePrincipalKey = $derived.by((): string | null => {
    const account = cloud.userId ?? cloud.rememberedUserId;
    if (account !== null) return `account:${account}`;
    const principal = shared?.activePrincipal ?? null;
    if (principal === null) return null;
    return principal.kind === 'account'
      ? `account:${principal.userId}`
      : `guest:${principal.guestId}`;
  });

  let previousPrincipal: string | null = null;
  let lastNonNullPrincipal: string | null = null;
  $effect(() => {
    const current = activePrincipalKey;
    const fencing = cloud.fencing;
    if (previousPrincipal === current) return;
    const accountSignedOut =
      previousPrincipal !== null &&
      previousPrincipal.startsWith('account:') &&
      current === null;
    const guestDisplaced =
      previousPrincipal !== null &&
      previousPrincipal.startsWith('guest:') &&
      current === null &&
      fencing;
    const crossPrincipalSwitch =
      current !== null &&
      lastNonNullPrincipal !== null &&
      lastNonNullPrincipal !== current;
    if (accountSignedOut || guestDisplaced || crossPrincipalSwitch) {
      water.clearNotice();
      endedTripId = null;
      dismissPrincipalSheets();
    }
    previousPrincipal = current;
    if (current !== null) lastNonNullPrincipal = current;
    else if (accountSignedOut || guestDisplaced) lastNonNullPrincipal = null;
  });

  $effect(() => {
    if (!cloud.verified || !shared) return;
    if (pendingIntent === 'share') {
      pendingIntent = null;
      accountOpen = false;
      requestShareTrip();
      return;
    }
    if (
      pendingIntent === 'join' ||
      (shared.pendingJoin !== null && accountOpen && !joinOpen)
    ) {
      pendingIntent = null;
      accountOpen = false;
      joinOpen = true;
    }
  });

  $effect(() => {
    if (tab === 'trips') void pastTripsView.request();
  });

  $effect(() => {
    if (!accountOpen || !accountView.ready) return;
    const notice = water.notice;
    if (notice?.offer.action === 'none' && notice.text === OFFLINE_FAILURE)
      notice.dismiss();
  });

  $effect(() => {
    const query = matchMedia('(min-width: 48rem)');
    const update = () => {
      wide = query.matches;
    };
    update();
    query.addEventListener('change', update);
    return () => {
      query.removeEventListener('change', update);
    };
  });

  $effect(() => {
    if (compassShown) compass.start();
    return () => {
      compass.stop();
    };
  });

  $effect(() => {
    saveKind(kind);
  });

  const reload = () => water.reload();

  const switchTo = async (next: Tab) => {
    if (next === tab) return;
    if (main) scrolls[tab] = main.scrollTop;
    if (next !== 'map') clearMapSelection();
    if (next === 'gear') {
      gearKept = true;
      void gearListView.request();
    }
    tab = next;
    await tick();
    if (main && tab === next) main.scrollTop = scrolls[next];
  };

  const toggleCompass = () => {
    compass.toggle();
  };

  const leaveIntro = async (mode: 'enabled' | 'skipped') => {
    if (mode === 'enabled') rememberLocationExplained();
    locationMode = mode;
    if (mode === 'skipped' && !board.configured) drop();
    await tick();
    restingFocus()?.focus();
  };

  const retryLocation = () =>
    watch.retry().then((outcome) => {
      if (outcome === 'needs-fresh-page' && reloadSafe()) location.reload();
    });

  const focusDropAfterSave = async (saved: boolean) => {
    skippedAttempt = null;
    if (!saved || !dropReplaced) return;
    dropReplaced = false;
    await tick();
    restingFocus()?.focus();
  };

  const skipIfOff = () => {
    if (!locationOff || water.pending?.phase !== 'acquiring') return;
    skippedAttempt = water.pending.attempt;
    skippedAttempt.saveWithoutPosition();
  };

  const drop = (repeat = false) => {
    if (busy || board.allInWater || (repeat && !quickSetup)) return;
    const { selected } = board;
    now = Date.now();
    void water
      .drop(
        selected?.kind ?? kind,
        selected?.code,
        repeat ? (quickSetup ?? undefined) : undefined
      )
      .then(focusDropAfterSave);
    skipIfOff();
  };

  const restingFocus = () => {
    if (tab === 'trips') return pastTrips?.heading();
    if (tab === 'gear') return gearHeading;
    return dropButton;
  };

  const undo = (target: Undo) =>
    water.undo(target).then(async (undone) => {
      if (!undone) return;
      await tick();
      restingFocus()?.focus();
    });

  const showSheet = (origin: SheetOrigin) => {
    droppingAgain = false;
    gearSheet.show(origin);
  };

  const opensFrom =
    (from: SheetOrigin['from']) => (dropId: string, opener: HTMLElement) => {
      const original = openerFocus(dropId, opener);
      showSheet({
        dropId,
        tripId: water.trip?.id,
        from,
        returnFocus: () =>
          original() ??
          (from === 'list' &&
          gear?.collected.some((row) => row.drop.id === dropId)
            ? document.getElementById('collected-toggle')
            : null)
      });
    };

  const sheetReturnFocus = $derived(
    pastShow !== null || (droppingAgain && showDropPanel)
      ? 'none'
      : () =>
          showOnMap === null
            ? (gearSheet.returnFocus() ?? restingFocus())
            : mapTabButton
  );

  const show = ({ trip, drop: target }: SheetSubject) => {
    if (trip.endedAt !== null) {
      if (tab === 'map') {
        const id = pastPinId(trip.id, target.id);
        mapSelection = { id, past: true };
        showOnMap = id;
      } else pastShow = target.id;
      return;
    }
    now = Date.now();
    if (!gear) return;
    mapFilter = filterToShow(mapFilter, gear.inDays, target);
    mapSelection = target;
    dropNoticeOnShow =
      isInWater(target) && water.notice?.offer.action === 'undo-drop'
        ? water.notice.key
        : null;
    showOnMap = target.id;
    void switchTo('map');
  };

  const performShareTrip = async () => {
    if (shareBusy) return;
    const controller = shared ?? (await ensureShared());
    if (!controller) return;
    shareBusy = true;
    const initialRoster = roster.items.map((item) => ({
      gearId: crypto.randomUUID(),
      code: item.code,
      kind: item.kind
    }));
    const res = await controller.createSession({
      ...(water.trip ? { initialTrip: water.trip } : {}),
      ...(initialRoster.length > 0 ? { initialRoster } : {})
    });
    shareBusy = false;
    shareConfirmOpen = false;
    if (res.kind === 'ok') {
      crewOpen = true;
      return;
    }
    if (res.kind === 'already-in-session') {
      void controller.syncNow();
      crewOpen = true;
      return;
    }
    water.sayNotice(
      res.kind === 'offline' ? 'Offline, retry later' : "Couldn't share trip"
    );
  };

  const requestShareTrip = () => {
    if (!cloud.canShare || shareBusy) return;
    if (!cloud.verified) {
      pendingIntent = 'share';
      accountOpen = true;
      return;
    }
    if (water.unsaved.length > 0 || busy) {
      water.sayNotice('Save drops first');
      return;
    }
    if (water.trip !== null && water.trip.drops.length > 0) {
      void ensureShared();
      shareConfirmOpen = true;
      return;
    }
    void performShareTrip();
  };

  const requestJoinTrip = () => {
    if (!cloud.canJoin) return;
    if (!cloud.verified && !cloud.guestEligible) {
      if (!cloud.canShare) return;
      pendingIntent = 'join';
      accountOpen = true;
      return;
    }
    void ensureShared();
    autoOpenedJoin = false;
    joinOpen = true;
  };

  const crewReturnFocus = () => {
    if (tab === 'map' && mapCrewButton?.isConnected) return mapCrewButton;
    if (tab === 'gear' && gearCrewButton?.isConnected) return gearCrewButton;
    return restingFocus();
  };

  const shareReturnFocus = () =>
    shareButton?.isConnected ? shareButton : restingFocus();

  const joinReturnFocus = () =>
    joinButton?.isConnected ? joinButton : restingFocus();

  const mapCrew = $derived(
    shared?.active && shared.session
      ? {
          count: shared.session.memberCount,
          status: shared.status,
          alert: crewAlertOf(shared.conflicts.length, shared.recovery.length),
          onopen: () => {
            crewOpen = true;
          },
          attachButton: elementRef<HTMLButtonElement>((element) => {
            mapCrewButton = element;
          })
        }
      : null
  );

  const endTrip = async (choice: 'keep' | 'discard') => {
    const trip = water.trip;
    if (!trip || ending) return;
    const wasShared = shared?.active === true;
    ending = true;
    const ended = await water.endTrip(trip.id, choice);
    ending = false;
    if (ended) {
      if (!wasShared) endedTripId = trip.id;
      endOpen = false;
      cloud.tripEnded();
    }
  };

  const viewEndedTrip = async () => {
    if (!endedTrip) return;
    pastTripId = endedTrip.id;
    await switchTo('trips');
    await pastTripsView.request();
    if (tab === 'trips' && document.activeElement === document.body)
      pastTrips?.heading()?.focus();
  };

  const allTrips = $derived(
    water.trip ? [water.trip, ...water.past] : water.past
  );

  const preparedSetups = $derived.by(() => {
    const saved = [
      water.next.details,
      ...roster.items.map((item) => water.next.detailsFor(item.code))
    ];
    const latest = lastPrepared?.setup;
    if (
      latest &&
      saved.some(
        ({ bait, depthFt }) =>
          bait === latest.bait && depthFt === latest.depthFt
      )
    )
      return [latest, ...saved];
    return saved;
  });

  const suggestions = $derived(
    setupChoices(allTrips, water.trip?.id ?? '', preparedSetups)
  );

  const nextLiveTarget = $derived.by(() => {
    const target = nextTarget;
    if (!target) return null;
    return roster.findCurrent(target);
  });

  const nextPrep = $derived(
    roster.prepare(nextLiveTarget ?? nextTarget, board.selected)
  );

  const nextPrior = $derived(
    priorSetup(lastPrepared, latestDropSetup(allTrips))
  );

  const quickSetup = $derived(
    board.configured ||
      board.prepared ||
      water.next.sharedMode ||
      water.unsaved.length
      ? null
      : repeatableSetup(water.trip, kind, nextPrior)
  );

  const openPrepare = (
    target: RosterGear | null,
    opener: HTMLElement | null,
    fromDock = false
  ) => {
    let resolvedTarget: RosterGear | null = null;
    let resolvedRev: number | undefined;
    if (target !== null) {
      const snapshot = roster.snapshotOf(target);
      if (!snapshot) return;
      resolvedTarget = snapshot.item;
      resolvedRev = snapshot.expectedRev;
    }
    nextTarget = resolvedTarget;
    nextTargetRev = resolvedRev;
    nextOpener = opener;
    nextFromDock = fromDock;
    nextFocusCode = resolvedTarget?.code ?? null;
    nextRemoved = false;
    nextRemovedNeighborCode = null;
    nextRemovedNeighborDropId = null;
    nextOpen = true;
  };

  const rememberSetup = (setup: PrepSetup, code: string | null = null) => {
    lastPrepared = { setup, at: Date.now(), code };
  };

  const savePrepare = async (
    input: NextDropSaveInput
  ): Promise<SaveGearOutcome> => {
    const target = nextTarget;
    if (target === null) {
      if (!input.details || !nextPrep.onsave(input.details)) {
        return { kind: 'prep-failed' };
      }
      kind = input.kind;
      const setup = setupOf(input.details);
      if (setup) rememberSetup(setup, null);
      return { kind: 'saved', code: '' };
    }
    const outcome = await roster.saveGear({
      item: target,
      code: input.code,
      kind: input.kind,
      identityChanged: input.identityChanged,
      also: input.also,
      details: input.details,
      select: !board.prepared,
      currentSelected: board.selected,
      gear,
      expectedRev: nextTargetRev
    });
    if (outcome.kind !== 'saved') {
      if (outcome.kind === 'rename-failed' && outcome.prepSaved) {
        const setup = setupOf(outcome.prepSaved);
        if (setup) rememberSetup(setup, target.code);
      }
      return outcome;
    }
    nextFocusCode = outcome.code;
    if (input.identityChanged) gearList?.revealRenamed(outcome.code);
    if (input.details) {
      const setup = setupOf(input.details);
      if (setup) rememberSetup(setup, outcome.code);
    } else if (lastPrepared?.code === target.code) {
      lastPrepared = { ...lastPrepared, code: outcome.code };
    }
    return outcome;
  };

  const clearPrepare = () => {
    const targetCode = nextTarget?.code ?? null;
    if (!nextPrep.onclear()) return false;
    if (lastPrepared?.code === targetCode) lastPrepared = null;
    water.preparationCleared(targetCode);
    return true;
  };

  const boardNeighborAfterRemove = (target: RosterGear): BoardSlot | null => {
    const index = board.slots.findIndex(
      (slot) =>
        slot.item === target ||
        (target.gearId !== undefined && slot.item.gearId === target.gearId)
    );
    if (index === -1) return null;
    const remaining = board.slots.filter(
      (slot) =>
        slot.item !== target &&
        !(target.gearId !== undefined && slot.item.gearId === target.gearId)
    );
    return remaining.at(index) ?? remaining.at(index - 1) ?? null;
  };

  const removePrepare = async (): Promise<boolean> => {
    const target = nextTarget;
    if (!target) return false;
    const neighbor =
      gearList?.neighborAfterRemove(target) ?? boardNeighborAfterRemove(target);
    const neighborDropId =
      neighbor?.state === 'in-water' ? neighbor.row.drop.id : null;
    const neighborCode =
      neighbor && neighbor.state !== 'in-water' ? neighbor.item.code : null;
    const removed = roster.shared
      ? await roster.removeShared(target.code, target.gearId)
      : roster.remove(target.code);
    if (!removed) return false;
    if (lastPrepared?.code === target.code) lastPrepared = null;
    gearList?.clearEmptyFilters();
    nextRemoved = true;
    nextRemovedNeighborDropId = neighborDropId;
    nextRemovedNeighborCode = neighborCode;
    return true;
  };

  const nextReturnFocus = () => {
    if (nextFromDock) {
      return prepareButton?.isConnected ? prepareButton : restingFocus();
    }
    if (nextRemoved) {
      if (nextRemovedNeighborDropId) {
        const dropRow = document.querySelector<HTMLElement>(
          `[data-drop="${CSS.escape(nextRemovedNeighborDropId)}"]`
        );
        if (dropRow) return dropRow;
      }
      if (nextRemovedNeighborCode) {
        const rosterRow = document.querySelector<HTMLElement>(
          `[data-roster-code="${CSS.escape(nextRemovedNeighborCode)}"]`
        );
        if (rosterRow) return rosterRow;
      }
      return document.getElementById('add-gear') ?? restingFocus();
    }
    const target =
      gearList?.liveFocusTarget(nextFocusCode, nextOpener) ??
      (nextFocusCode
        ? document.querySelector<HTMLElement>(
            `[data-roster-code="${CSS.escape(nextFocusCode)}"]`
          )
        : null) ??
      (nextOpener?.isConnected ? nextOpener : null);
    if (target) {
      if (target !== prepareButton)
        void tick().then(() => {
          target.closest('li')?.scrollIntoView({ block: 'nearest' });
        });
      return target;
    }
    return prepareButton?.isConnected ? prepareButton : restingFocus();
  };

  const reloadSafe = () =>
    water.unsavedKept &&
    !water.placementBlocked() &&
    !gearSheet.dirty &&
    !gearSheet.busy;

  const endReturnFocus = () =>
    endButton?.isConnected ? endButton : restingFocus();

  const account = $derived.by(() => {
    const status = cloud.status;
    if (status.kind !== 'signed-in') {
      return { label: 'Account', dot: null };
    }
    if (status.phase === 'error') {
      return {
        label: 'Account, backup failed',
        dot: 'bg-destructive ring-2 ring-shell'
      };
    }
    if (status.phase === 'offline') {
      return { label: 'Account, offline', dot: 'bg-warning' };
    }
    if (status.phase === 'syncing') {
      return { label: 'Account, backing up', dot: 'bg-action' };
    }
    if (status.pending > 0) {
      return { label: 'Account, not backed up', dot: 'bg-action' };
    }
    return { label: 'Account, backed up', dot: 'bg-primary-ink' };
  });
</script>

<Tabs
  class={[
    'grid h-dvh grid-cols-1 grid-rows-[minmax(0,1fr)_auto_auto] bg-background pt-[env(safe-area-inset-top,0px)] font-sans text-foreground md:grid-cols-[auto_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)_auto]',
    !painted && 'invisible'
  ]}
  activation="manual"
  orientation={wide ? 'vertical' : 'horizontal'}
  value={tab}
  onValueChange={(value: string | null) => {
    const next = tabOf(value);
    if (next) void switchTo(next);
  }}
>
  {#if !painted}
    <span
      bind:this={fontProbe}
      class="absolute top-0 left-0 text-control font-semibold"
      aria-hidden="true">Drop pot</span
    >
    <span
      bind:this={systemProbe}
      class="absolute top-0 left-0 font-system text-control font-semibold"
      aria-hidden="true">Drop pot</span
    >
  {/if}
  <main
    bind:this={main}
    class="relative col-start-1 row-start-1 flex min-h-0 flex-col overflow-y-auto md:col-start-2 md:pr-[env(safe-area-inset-right,0px)]"
  >
    <TabsPanel value="map" keepMounted class="flex min-h-0 flex-1 flex-col">
      {#if water.load === 'ready' && (tab === 'map' || mapKept)}
        <MapTab
          {now}
          identity={activePrincipalKey}
          startedAt={water.trip?.startedAt ?? null}
          {gear}
          tripId={water.trip?.id ?? null}
          past={water.past}
          fix={readiness.fix}
          lastFix={readiness.lastFix}
          courseDeg={watch.courseDeg}
          compass={$compass}
          {compassShown}
          oncompass={(on) => {
            if (on) compass.toggle();
            else compass.turnOff();
          }}
          bind:camera
          bind:filter={mapFilter}
          show={showOnMap}
          bind:selected={
            () => mapSelection?.id ?? null,
            (id) => {
              if (id === null) clearMapSelection();
            }
          }
          onshown={() => {
            showOnMap = null;
          }}
          onopen={showSheet}
          newest={water.notice?.offer.action === 'undo-drop'
            ? water.notice.offer.dropId
            : null}
          ongear={({ currentTarget }) =>
            void switchTo('gear').then(async () => {
              await gearListView.request();
              const active = document.activeElement;
              if (
                tab === 'gear' &&
                (active === currentTarget || active === document.body)
              )
                gearHeading?.focus();
            })}
          crew={mapCrew}
          active={tab === 'map'}
        />
      {:else if tab === 'map' && water.load === 'failed'}
        <section aria-labelledby="map-title">
          <h1 id="map-title" class="sr-only">Map</h1>
          <LoadFailed
            text={TRIP_LOAD_FAILED}
            detail={damagedDetail}
            damaged={water.damaged}
            onretry={reload}
          />
        </section>
      {:else if tab === 'map'}
        <section
          aria-labelledby="map-title"
          class="mx-auto w-full max-w-2xl px-4 pt-5"
        >
          <h1 id="map-title" class="sr-only">Map</h1>
          <LoadWaiting text="Loading trip" blocked={water.blocked} />
        </section>
      {/if}
    </TabsPanel>
    <TabsPanel value="gear" keepMounted class="flex min-h-0 flex-1 flex-col">
      {#if water.load === 'failed' && tab === 'gear'}
        <header class="mx-auto w-full max-w-2xl px-4 pt-5 pb-3">
          <h1 class="text-display font-semibold">Gear</h1>
        </header>
        <LoadFailed
          text={TRIP_LOAD_FAILED}
          detail={damagedDetail}
          damaged={water.damaged}
          onretry={reload}
        />
      {:else if water.load === 'ready' && gearKept && gearListView.view}
        {@const GearList = gearListView.view}
        <GearList
          bind:this={gearList}
          draftOwner={activePrincipalKey}
          tripId={water.trip?.id ?? null}
          {gear}
          {board}
          compass={$compass}
          onopen={opensFrom('list')}
          onprepare={openPrepare}
          active={tab === 'gear'}
          {roster}
          canEnd={!busy}
          onend={() => {
            endOpen = true;
          }}
          endedUncollected={endedTrip ? inWaterCount(endedTrip) : null}
          onviewended={() => void viewEndedTrip()}
          attachEndButton={elementRef<HTMLButtonElement>((element) => {
            endButton = element;
          })}
          canShare={cloud.canShare}
          canJoin={cloud.canJoin &&
            (cloud.status.kind === 'signed-in' || cloud.guestEligible)}
          sharedActive={shared?.active ?? false}
          isHost={shared?.session?.role !== 'member'}
          crewCount={shared?.session?.memberCount ?? 0}
          crewStatus={shared?.status ?? 'idle'}
          conflictCount={shared?.conflicts.length ?? 0}
          recoveryCount={shared?.recovery.length ?? 0}
          onshare={requestShareTrip}
          onjoin={requestJoinTrip}
          oncrew={() => {
            crewOpen = true;
          }}
          onreviewrecovery={() => {
            accountOpen = true;
          }}
          attachCrewButton={elementRef<HTMLButtonElement>((element) => {
            gearCrewButton = element;
          })}
          attachShareButton={elementRef<HTMLButtonElement>((element) => {
            shareButton = element;
          })}
          attachJoinButton={elementRef<HTMLButtonElement>((element) => {
            joinButton = element;
          })}
          bind:heading={gearHeading}
        />
      {:else if tab === 'gear' && gearListView.failed}
        <header class="mx-auto w-full max-w-2xl px-4 pt-5 pb-3">
          <h1 class="text-display font-semibold">Gear</h1>
        </header>
        <LoadFailed
          text="Couldn't load gear"
          onretry={async () => {
            await gearListView.request();
          }}
        />
      {:else if tab === 'gear'}
        <header class="mx-auto w-full max-w-2xl px-4 pt-5 pb-3">
          <h1 class="text-display font-semibold">Gear</h1>
        </header>
        <div class="mx-auto w-full max-w-2xl px-4">
          <LoadWaiting text="Loading trip" blocked={water.blocked} />
        </div>
      {/if}
    </TabsPanel>
    <TabsPanel value="trips" keepMounted class="flex min-h-0 flex-1 flex-col">
      {#if tab === 'trips' && water.load !== 'opening' && pastTripsView.view}
        {@const PastTrips = pastTripsView.view}
        <PastTrips
          identity={activePrincipalKey}
          bind:this={pastTrips}
          active={water.trip}
          past={water.past}
          unreadable={water.unreadable}
          damaged={water.damaged}
          failed={water.load === 'failed'}
          bind:selected={pastTripId}
          show={pastShow}
          onshown={() => {
            pastShow = null;
          }}
          onopen={showSheet}
          ondelete={(tripId: string) => water.deleteTrip(tripId)}
          onretry={reload}
          onsetaside={() => water.setAsideDamaged()}
          notice={water.notice}
        />
      {:else if tab === 'trips' && water.load === 'opening'}
        <section class="mx-auto w-full max-w-2xl px-4 pt-4 sm:px-5 sm:pt-6">
          <h1 class="mb-3 text-display font-semibold">Past trips</h1>
          <LoadWaiting text="Loading trips" blocked={water.blocked} />
        </section>
      {:else if tab === 'trips' && pastTripsView.failed}
        <LoadFailed
          text="Couldn't load past trips"
          onretry={async () => {
            await pastTripsView.request();
          }}
        />
      {:else if tab === 'trips'}
        <header class="mx-auto w-full max-w-2xl px-4 pt-5 pb-3">
          <h1 class="text-display font-semibold">Past trips</h1>
          <p role="status" class="mt-2 text-base text-muted-foreground">
            Loading past trips
          </p>
        </header>
      {/if}
    </TabsPanel>
  </main>

  <GearSheet
    session={gearSheet}
    {now}
    {roster}
    denied={locationOff !== null}
    returnFocus={sheetReturnFocus}
    notice={water.notice}
  >
    {#snippet direction(target: Drop)}
      {#if sheetDirection}
        <DirectionCue
          direction={sheetDirection}
          supported={compassShown}
          compass={$compass}
          ontoggle={toggleCompass}
        />
      {:else if !target.position}
        <p class="text-sm text-muted-foreground">No position</p>
      {:else if watch.denied() || locationMode === 'skipped'}
        <p class="text-sm text-muted-foreground">Location is off</p>
      {:else if readiness.status.kind !== 'ready'}
        <p class="text-sm text-muted-foreground">Direction unavailable</p>
      {/if}
    {/snippet}
  </GearSheet>

  <NextDropSheet
    open={nextOpen}
    shared={roster.shared}
    target={nextTarget}
    liveTarget={nextLiveTarget}
    {board}
    {kind}
    details={nextPrep.details}
    prepared={nextPrep.prepared}
    {suggestions}
    prior={nextPrior}
    onsave={savePrepare}
    onclear={clearPrepare}
    onremove={nextTarget ? removePrepare : undefined}
    onclose={() => {
      nextOpen = false;
    }}
    returnFocus={nextReturnFocus}
    notice={water.notice}
  />

  <LazySheet
    source={endTripView}
    title="End trip"
    open={endOpen && water.trip !== null}
    onclose={() => {
      endOpen = false;
    }}
    returnFocus={endReturnFocus}
  >
    {#snippet children(EndTripSheet, props)}
      <EndTripSheet
        {...props}
        uncollected={gear?.inWater ?? []}
        unsaved={water.unsaved}
        busy={ending}
        crewCount={shared?.active ? (shared.session?.memberCount ?? 1) : 1}
        onend={(choice: 'keep' | 'discard') => void endTrip(choice)}
        notice={water.notice}
      />
    {/snippet}
  </LazySheet>

  {#if shared}
    {@const controller = shared}
    <LazySheet
      source={crewView}
      title="Crew"
      open={crewOpen && controller.active}
      onclose={() => {
        crewOpen = false;
      }}
      returnFocus={crewReturnFocus}
    >
      {#snippet children(CrewSheet, props)}
        <CrewSheet
          fix={readiness.fix}
          {...props}
          shared={controller}
          onend={() => {
            endOpen = true;
          }}
          notice={water.notice}
        />
      {/snippet}
    </LazySheet>

    <LazySheet
      source={joinTripView}
      title="Join trip"
      open={joinOpen}
      onclose={() => {
        autoOpenedJoin = false;
        joinOpen = false;
      }}
      returnFocus={joinReturnFocus}
    >
      {#snippet children(JoinTripSheet, props)}
        <JoinTripSheet
          {...props}
          {cloud}
          shared={controller}
          hasActiveSolo={!controller.active && water.trip !== null}
          soloTripId={!controller.active ? (water.trip?.id ?? null) : null}
          blockedByUnsaved={water.unsaved.length > 0 || busy}
          onsignin={() => {
            autoOpenedJoin = false;
            pendingIntent = 'join';
            accountOpen = true;
          }}
          onjoined={(alreadyMember: boolean) => {
            autoOpenedJoin = false;
            joinOpen = false;
            if (alreadyMember) crewOpen = true;
          }}
          onendcurrent={() => {
            endOpen = true;
          }}
          notice={water.notice}
        />
      {/snippet}
    </LazySheet>
  {/if}

  <Confirm
    open={shareConfirmOpen}
    title="Share active trip?"
    keep="Keep solo"
    go="Share trip"
    goVariant="primary"
    busy={shareBusy}
    onkeep={() => {
      shareConfirmOpen = false;
    }}
    ongo={() => void performShareTrip()}
    returnFocus={shareReturnFocus}
    notice={water.notice}
  >
    <p>Crew sees positions and notes</p>
    <p>All drops move to crew</p>
  </Confirm>

  <footer
    class={[
      'relative z-10 col-start-1 row-start-2 grid grid-cols-1 border-t border-seam bg-card shadow-sm md:col-start-2 md:pr-[env(safe-area-inset-right,0px)]',
      !dockShown && 'hidden',
      !panelShown && 'md:pb-[env(safe-area-inset-bottom,0px)]'
    ]}
  >
    {#if panelShown}
      <div
        class="row-start-2 mx-auto grid min-h-20 w-full max-w-2xl content-center px-3 py-2 md:pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] compact:min-h-18 compact:py-1 md:compact:pb-[max(0.25rem,env(safe-area-inset-bottom,0px))]"
      >
        {#if showDropPanel && acquiringAttempt}
          <GettingPosition
            deadline={acquiringAttempt.deadline}
            now={acquireNow}
            oncancel={acquiringAttempt.cancel}
            onskip={acquiringAttempt.saveWithoutPosition}
          />
        {:else if showDropPanel}
          <SavingDrop />
        {:else if tab === 'map' && locationMode !== 'intro'}
          <section aria-label="Drop gear">
            <DropControl
              bind:kind
              {board}
              attachButton={elementRef<HTMLButtonElement>((element) => {
                dropButton = element;
              })}
              denied={locationOff !== null}
              busy={water.placementBlocked(board.selected?.code)}
              pending={pendingLabel}
              attachPrepare={elementRef<HTMLButtonElement>((element) => {
                prepareButton = element;
              })}
              repeat={quickSetup}
              ondrop={drop}
              onprepare={() => {
                openPrepare(board.selected, prepareButton ?? null, true);
              }}
              onselect={(code: string) => roster.select(code)}
              onopengear={() => {
                void switchTo('gear');
              }}
            />
          </section>
        {:else if tab === 'gear'}
          <p role="status" class="text-center font-semibold">{pendingLabel}</p>
        {:else if tab === 'map'}
          <LocationIntro
            dropKind={board.configured ? null : kind}
            busy={busy || water.load !== 'ready'}
            onallow={() => {
              void leaveIntro('enabled');
            }}
            onskip={() => {
              void leaveIntro('skipped');
            }}
          />
        {/if}
      </div>
    {/if}
    <div
      class={[
        'row-start-1 bg-card',
        panelShown && rowShown && 'border-b border-border',
        !rowShown && !dueDrop && 'hidden'
      ]}
    >
      {#if dueDrop && dueGear}
        {@const target = dueDrop}
        <div
          role="alert"
          class="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)_minmax(0,auto)] gap-2 px-3 py-1"
        >
          <Button
            class="min-h-11 w-full rounded-control bg-accent px-3 font-semibold text-accent-foreground {FOCUS_SHELL} {PRESS} [overflow-wrap:anywhere]"
            onclick={(event) => {
              if (event.currentTarget instanceof HTMLElement)
                opensFrom('list')(target.id, event.currentTarget);
            }}
          >
            Soak due · {gearName(dueGear)}{due.length > 1
              ? ' + ' + String(due.length - 1)
              : ''}
          </Button>
          <AlarmSoundControl sound={gearSheet.alarmSound} compact />
        </div>
      {/if}
      <div class:hidden={!rowShown}>
        <DockRow
          notice={water.notice}
          showStatus={tab === 'map' &&
            dockStatus?.kind === 'ready' &&
            water.notice?.key === dropNoticeOnShow}
          onundo={undo}
          blocked={water.undoBlocked}
          unsaved={endOpen ? [] : water.unsaved}
          retrying={water.retrying}
          placing={water.pending !== null}
          onretry={(id) => water.retry(id)}
          ondiscard={(id) => {
            water.discard(id);
          }}
          returnFocus={restingFocus}
        >
          {#if tab !== 'trips'}
            <DockStatus
              screen={tab}
              status={dockStatus}
              loaded={water.load === 'ready'}
              {gear}
              selected={selectedRow ?? null}
              onclear={clearMapSelection}
              compass={$compass}
              onopen={opensFrom('map')}
              off={locationOff}
              onsteps={(opener: HTMLElement) => {
                stepsOpener = opener;
                stepsOpen = true;
              }}
              onretry={async () => {
                if (locationMode === 'skipped') {
                  await leaveIntro('enabled');
                  return;
                }
                void retryLocation();
                await tick();
                restingFocus()?.focus();
              }}
            />
          {/if}
        </DockRow>
      </div>
    </div>
  </footer>

  <header
    class="relative z-20 col-start-1 row-start-3 border-t border-seam bg-shell pb-[env(safe-area-inset-bottom,0px)] md:row-span-2 md:row-start-1 md:w-22 md:border-t-0 md:border-r md:pl-[env(safe-area-inset-left,0px)]"
  >
    <div
      class="mx-auto flex w-full max-w-2xl md:h-full md:flex-col md:justify-between md:py-2 md:compact:py-1"
    >
      <TabsList
        class="grid min-w-0 flex-3 grid-cols-3 md:flex-none md:grid-cols-1 md:gap-1 md:compact:gap-0"
        aria-label="Screens"
      >
        {#each TABS as item (item.tab)}
          <TabsTab
            value={item.tab}
            {@attach (node: HTMLButtonElement) => {
              if (item.tab === 'map') mapTabButton = node;
            }}
            class="relative flex min-h-14 w-full touch-manipulation flex-col items-center justify-center gap-1 px-1 py-1.5 text-center text-xs leading-tight font-medium text-shell-muted after:absolute after:inset-x-0 after:top-0 after:h-0.5 after:bg-shell-indicator after:opacity-0 md:min-h-14 md:py-2 md:after:inset-x-auto md:after:inset-y-0 md:after:left-0 md:after:h-auto md:after:w-0.5 md:compact:min-h-[44px] md:compact:py-1 {FOCUS_SHELL} {PRESS} active:bg-shell-press aria-selected:bg-shell-press/60 aria-selected:font-semibold aria-selected:text-shell-foreground aria-selected:after:opacity-100 aria-selected:[&_svg]:stroke-[2.2]"
          >
            <Icon name={item.icon} size={20} />
            <span>{item.name}</span>
          </TabsTab>
        {/each}
      </TabsList>
      <Button
        {@attach (node: HTMLButtonElement) => {
          accountButton = node;
        }}
        class={[
          'relative flex min-h-14 min-w-min flex-1 touch-manipulation flex-col items-center justify-center gap-1 px-1 py-1.5 text-center text-xs leading-tight font-medium md:flex-none md:py-2 md:compact:min-h-[44px] md:compact:py-1',
          FOCUS_SHELL,
          PRESS,
          'active:bg-shell-press',
          accountOpen
            ? 'bg-shell-press/60 font-semibold text-shell-foreground'
            : 'text-shell-muted'
        ]}
        aria-label={account.label}
        onclick={() => {
          accountOpen = true;
        }}
      >
        <span class="relative inline-flex">
          <Icon name="account" size={20} />
          {#if account.dot}
            <span
              class="absolute -top-0.5 -right-1 size-2 rounded-full {account.dot}"
              aria-hidden="true"
            ></span>
          {/if}
        </span>
        <span aria-hidden="true">Account</span>
      </Button>
    </div>
  </header>
</Tabs>

<LazySheet
  source={accountView}
  title="Account"
  open={accountOpen}
  onclose={() => {
    accountOpen = false;
    if (!cloud.verified) pendingIntent = null;
  }}
  returnFocus={() =>
    accountButton?.isConnected ? accountButton : restingFocus()}
>
  {#snippet children(AccountSheet, props)}
    <AccountSheet {...props} {offline} {cloud} {shared} />
  {/snippet}
</LazySheet>

<LocationSteps
  open={stepsOpen}
  onclose={() => {
    stepsOpen = false;
  }}
  onretry={() => {
    stepsOpen = false;
    void retryLocation();
  }}
  returnFocus={() => (stepsOpener?.isConnected ? stepsOpener : restingFocus())}
/>

<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { tick, untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { SvelteMap } from 'svelte/reactivity';
  import type { SharedStatus } from '#lib/features/cloud-sync/index.js';
  import { FOCUS, FOCUS_INSET } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import {
    arrowDeg,
    BearingArrow,
    type CompassState
  } from '#lib/features/compass/index.js';
  import {
    dayGroups,
    gearCodeKey,
    type ActiveGear,
    type CollectedRow,
    type Kind,
    type GearRow
  } from '#lib/features/trip/index.js';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import Confirm from './Confirm.svelte';
  import { crewAlertOf, PROBLEM } from './controls';
  import { compareGearRows } from './gear-order';
  import GearForm from './GearForm.svelte';
  import UncollectedMark from './UncollectedMark.svelte';
  import DayMarker from './DayMarker.svelte';
  import { modalOpen } from './modal.svelte';
  import ListTotal from './ListTotal.svelte';
  import GearListRow from './GearListRow.svelte';
  import type {
    BoardSlot,
    GearBoard,
    GearRoster,
    RosterGear
  } from './roster.svelte';

  let {
    gear,
    board,
    compass,
    onopen,
    onprepare,
    active,
    roster,
    canEnd,
    onend,
    endedUncollected,
    onviewended,
    attachEndButton,
    cloudConfigured = false,
    sharedActive = false,
    isHost = true,
    crewCount = 0,
    crewStatus = 'idle',
    conflictCount = 0,
    recoveryCount = 0,
    onshare,
    onjoin,
    oncrew,
    ondismissrecovery,
    attachCrewButton,
    attachShareButton,
    attachJoinButton,
    heading = $bindable()
  }: {
    gear: ActiveGear | null;
    board: GearBoard;
    compass: CompassState;
    onopen: (dropId: string, opener: HTMLElement) => void;
    onprepare: (item: RosterGear, opener: HTMLElement) => void;
    active: boolean;
    roster: GearRoster;
    canEnd: boolean;
    onend: () => void;
    endedUncollected: number | null;
    onviewended: () => void;
    attachEndButton: Attachment<HTMLButtonElement>;
    cloudConfigured?: boolean;
    sharedActive?: boolean;
    isHost?: boolean;
    crewCount?: number;
    crewStatus?: SharedStatus;
    conflictCount?: number;
    recoveryCount?: number;
    onshare?: () => void;
    onjoin?: () => void;
    oncrew?: () => void;
    ondismissrecovery?: () => void;
    attachCrewButton?: Attachment<HTMLButtonElement>;
    attachShareButton?: Attachment<HTMLButtonElement>;
    attachJoinButton?: Attachment<HTMLButtonElement>;
    heading?: HTMLHeadingElement;
  } = $props();

  const POINTER_HOLD_MS = 1000;

  type ScrollCandidate = {
    readonly el: HTMLElement;
    readonly top: number;
  };
  type ScrollAnchor = {
    readonly main: HTMLElement;
    readonly candidates: readonly ScrollCandidate[];
  };

  let panel = $state<HTMLDivElement>();
  let latestGear = untrack(() => gear);
  let latestBoard = untrack(() => board);
  let frozenGear = $state.raw<ActiveGear | null>(untrack(() => gear));
  let frozenBoard = $state.raw<GearBoard>(untrack(() => board));
  let wasHolding = false;
  let pointerHeld = $state(false);
  let pointerReleaseTimer: ReturnType<typeof setTimeout> | undefined;
  let pointerReleaseFrame = 0;
  const covered = $derived(modalOpen());
  const holding = $derived(sharedActive && active && (pointerHeld || covered));

  $effect.pre(() => {
    const nextGear = gear;
    const nextBoard = board;
    const nextHolding = holding;
    untrack(() => {
      if (nextHolding && !wasHolding) {
        frozenGear = latestGear;
        frozenBoard = latestBoard;
      }
      wasHolding = nextHolding;
      if (!nextHolding) {
        latestGear = nextGear;
        latestBoard = nextBoard;
      }
    });
  });

  const liveGear = $derived(holding ? frozenGear : gear);
  const liveBoard = $derived(holding ? frozenBoard : board);

  const stopPointerHold = () => {
    clearTimeout(pointerReleaseTimer);
    pointerReleaseTimer = undefined;
    cancelAnimationFrame(pointerReleaseFrame);
    pointerReleaseFrame = 0;
    pointerHeld = false;
  };

  const releaseAfterClick = () => {
    if (!pointerHeld) return;
    clearTimeout(pointerReleaseTimer);
    pointerReleaseTimer = undefined;
    cancelAnimationFrame(pointerReleaseFrame);
    pointerReleaseFrame = requestAnimationFrame(() => {
      pointerReleaseFrame = 0;
      pointerHeld = false;
    });
  };

  const watchPointerHold: Attachment<HTMLElement> = (panelNode) => {
    const onDown = (event: PointerEvent) => {
      if (!sharedActive) return;
      if (!(event.target instanceof Element) || !event.target.closest('li'))
        return;
      cancelAnimationFrame(pointerReleaseFrame);
      pointerReleaseFrame = 0;
      clearTimeout(pointerReleaseTimer);
      frozenGear = gear;
      frozenBoard = board;
      pointerHeld = true;
      pointerReleaseTimer = setTimeout(stopPointerHold, POINTER_HOLD_MS);
    };
    panelNode.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', releaseAfterClick, true);
    window.addEventListener('pointercancel', stopPointerHold, true);
    window.addEventListener('blur', stopPointerHold);
    return () => {
      panelNode.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', releaseAfterClick, true);
      window.removeEventListener('pointercancel', stopPointerHold, true);
      window.removeEventListener('blur', stopPointerHold);
      stopPointerHold();
    };
  };

  const captureScrollAnchor = (container: HTMLElement): ScrollAnchor | null => {
    const main = container.closest('main');
    if (!main || main.scrollTop <= 0) return null;
    const bounds = main.getBoundingClientRect();
    const rows = [...container.querySelectorAll<HTMLElement>('li')];
    if (rows.length === 0) return null;
    const candidates: ScrollCandidate[] = [];
    const activeRow = document.activeElement?.closest('li');
    const focused =
      activeRow instanceof HTMLElement && container.contains(activeRow)
        ? activeRow
        : null;
    if (focused) {
      const rect = focused.getBoundingClientRect();
      if (
        rect.height > 0 &&
        rect.bottom > bounds.top &&
        rect.top < bounds.bottom
      ) {
        candidates.push({ el: focused, top: rect.top });
      }
    }
    const partial: ScrollCandidate[] = [];
    for (const row of rows) {
      if (row === focused && candidates.length > 0) continue;
      const rect = row.getBoundingClientRect();
      if (rect.height <= 0) continue;
      if (rect.top >= bounds.top - 0.5 && rect.bottom <= bounds.bottom + 0.5) {
        candidates.push({ el: row, top: rect.top });
      } else if (rect.bottom > bounds.top && rect.top < bounds.bottom) {
        partial.push({ el: row, top: rect.top });
      }
    }
    candidates.push(...partial);
    return candidates.length > 0 ? { main, candidates } : null;
  };

  let scrollAnchor: ScrollAnchor | null = null;

  const watchScrollAnchor: Attachment<HTMLElement> = (panelNode) => {
    const main = panelNode.closest('main');
    const refresh = () => {
      scrollAnchor = captureScrollAnchor(panelNode);
    };
    refresh();
    main?.addEventListener('scroll', refresh, { passive: true });
    panelNode.addEventListener('focusin', refresh, true);
    return () => {
      main?.removeEventListener('scroll', refresh);
      panelNode.removeEventListener('focusin', refresh, true);
      scrollAnchor = null;
    };
  };

  $effect.pre(() => {
    const nextActive = active;
    const trackedGear = liveGear;
    const trackedBoard = liveBoard;
    if (!nextActive || (trackedGear === null && !trackedBoard.configured)) {
      scrollAnchor = null;
      return;
    }
    untrack(() => {
      if (panel && scrollAnchor === null) {
        scrollAnchor = captureScrollAnchor(panel);
      }
    });
  });

  const applyScrollAnchor = (pending: ScrollAnchor) => {
    if (pending.main.scrollTop <= 0) return;
    for (const candidate of pending.candidates) {
      if (!candidate.el.isConnected) continue;
      const rect = candidate.el.getBoundingClientRect();
      if (rect.height <= 0) continue;
      const delta = rect.top - candidate.top;
      if (Math.abs(delta) >= 0.25) pending.main.scrollTop += delta;
      return;
    }
  };

  $effect(() => {
    const isActive = active;
    const trackedGear = liveGear;
    const trackedBoard = liveBoard;
    if (!isActive || (trackedGear === null && !trackedBoard.configured)) return;
    untrack(() => {
      if (scrollAnchor) applyScrollAnchor(scrollAnchor);
      scrollAnchor = panel ? captureScrollAnchor(panel) : null;
    });
  });

  $effect(() => {
    const uiKey = `${filter}|${search ?? ''}|${String(adding)}|${String(collectedExpanded)}`;
    if (!uiKey) return;
    untrack(() => {
      scrollAnchor = panel ? captureScrollAnchor(panel) : null;
    });
  });

  const crewIcon = $derived(
    crewStatus === 'offline' || crewStatus === 'error'
      ? ('crew-offline' as const)
      : ('crew' as const)
  );
  const crewAlert = $derived(crewAlertOf(conflictCount, recoveryCount));
  const crewDot = $derived.by(() => {
    if (crewStatus === 'live') return 'bg-primary-ink';
    return 'bg-warning';
  });
  const crewLabel = $derived.by(() => {
    const base = `Crew ${String(crewCount)}`;
    if (crewAlert === 'conflict') return `${base}, edit conflict`;
    if (crewAlert === 'unsent') return `${base}, unsent edits`;
    if (crewStatus === 'live') return `${base}, live`;
    if (crewStatus === 'connecting' || crewStatus === 'reconnecting') {
      return `${base}, reconnecting`;
    }
    return `${base}, offline`;
  });

  const collected = $derived(liveGear?.collected ?? []);
  const ready = $derived(
    liveBoard.available.filter((slot) => slot.state === 'ready').length
  );
  const available = $derived(liveBoard.available.length - ready);
  const empty = $derived(!liveBoard.configured && !liveGear);
  let adding = $state(false);
  let names = $state('');
  let multiple = $state(false);
  let kind = $state<Kind>('pot');
  let removing = $state.raw<BoardSlot | null>(null);
  let removeFailed = $state(false);
  let opener: HTMLElement | null = null;
  let filter = $state<BoardSlot['state'] | 'all'>('all');
  let search = $state<string | null>(null);
  const addLabel = $derived(names ? 'Resume draft' : 'Add gear');
  const filters = $derived([
    {
      value: 'all',
      label: 'All',
      count: liveBoard.slots.length + liveBoard.extraInWater.length
    },
    { value: 'available', label: 'Available', count: available },
    { value: 'ready', label: 'Ready', count: ready },
    {
      value: 'in-water',
      label: 'In water',
      count: liveGear?.inWater.length ?? 0
    }
  ] as const);
  const matches = (name: string) =>
    !search || gearCodeKey(name).includes(gearCodeKey(search));
  const aboard = $derived(
    filter === 'all'
      ? (liveGear?.aboard
          .filter((row) => matches(row.name))
          .toSorted(compareGearRows) ?? [])
      : []
  );
  const slots = $derived(
    liveBoard.slots.filter(
      (slot) =>
        (filter === 'all' || slot.state === filter) && matches(slot.item.code)
    )
  );
  const extras = $derived(
    filter === 'all' || filter === 'in-water'
      ? liveBoard.extraInWater
          .filter((row) => matches(row.name))
          .toSorted(compareGearRows)
      : []
  );
  const inWaterByDay = $derived(dayGroups(extras));
  const COLLECTED_SHOWN = 20;
  let collectedExpanded = $state(false);
  const matchingCollected = $derived(
    filter === 'all' ? collected.filter((row) => matches(row.name)) : []
  );
  const collectedCut = $derived(
    !collectedExpanded && !search && matchingCollected.length > COLLECTED_SHOWN
  );
  const shownCollected = $derived(
    collectedCut
      ? matchingCollected.slice(0, COLLECTED_SHOWN)
      : matchingCollected
  );
  const collectedByDay = $derived(dayGroups(shownCollected));
  const searchable = $derived(
    liveBoard.configured
      ? liveBoard.slots.length >= 8
      : liveBoard.extraInWater.length +
          (liveGear?.aboard.length ?? 0) +
          collected.length >=
          10
  );
  const nothingMatches = $derived(
    (liveBoard.configured || Boolean(search)) &&
      slots.length === 0 &&
      extras.length === 0 &&
      aboard.length === 0 &&
      matchingCollected.length === 0
  );
  const soakNumbers = $derived.by(() => {
    const numbers = new SvelteMap<string, number>();
    const groups = Map.groupBy(collected, (row) => gearCodeKey(row.name));
    for (const rows of groups.values()) {
      if (rows.length < 2) continue;
      rows.sort((a, b) => a.collectedAt - b.collectedAt);
      for (const [index, row] of rows.entries()) {
        numbers.set(row.drop.id, index + 1);
      }
    }
    return numbers;
  });

  const fitKeyboard = (panel: HTMLElement) => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const place = () => {
      const field = panel.querySelector('input:focus, textarea:focus');
      const main = panel.closest('main');
      const bottom = viewport.offsetTop + viewport.height;
      panel.style.paddingBottom = `max(2rem, ${String(innerHeight - bottom)}px)`;
      if (!main || !field) return;
      const submit =
        field.closest('form')?.querySelector('[type="submit"]') ?? field;
      const delta = submit.getBoundingClientRect().bottom + 8 - bottom;
      if (delta > 0) main.scrollTop += delta;
    };
    viewport.addEventListener('resize', place);
    return () => {
      viewport.removeEventListener('resize', place);
    };
  };

  const focusField = async (id: string, select = true) => {
    await tick();
    const field = document.getElementById(id);
    field?.closest('form')?.scrollIntoView({ block: 'nearest' });
    field?.focus();
    if (select && field instanceof HTMLInputElement) field.select();
  };

  const finishAdd = async (code?: string) => {
    adding = false;
    if (code) {
      names = '';
      multiple = false;
      search = null;
      filter = 'all';
    }
    await tick();
    if (code) {
      const target = document.querySelector<HTMLElement>(
        `[data-roster-code="${CSS.escape(code)}"]`
      );
      target?.closest('li')?.scrollIntoView({ block: 'nearest' });
      target?.focus();
    } else document.getElementById('add-gear')?.focus();
  };

  const showMoreCollected = async () => {
    const next = matchingCollected.at(COLLECTED_SHOWN);
    collectedExpanded = true;
    await tick();
    if (next)
      document
        .querySelector<HTMLElement>(`[data-drop="${CSS.escape(next.drop.id)}"]`)
        ?.focus();
  };

  const clearSearch = async () => {
    search = null;
    await tick();
    document.getElementById('gear-search-toggle')?.focus();
  };

  export const revealRenamed = (code: string) => {
    if (!matches(code)) search = null;
  };

  export const neighborAfterRemove = (target: RosterGear): BoardSlot | null => {
    const index = slots.findIndex(
      (slot) =>
        slot.item === target ||
        (target.gearId !== undefined && slot.item.gearId === target.gearId)
    );
    if (index === -1) return null;
    const remaining = slots.filter(
      (slot) =>
        slot.item !== target &&
        !(target.gearId !== undefined && slot.item.gearId === target.gearId)
    );
    return remaining.at(index) ?? remaining.at(index - 1) ?? null;
  };

  export const clearEmptyFilters = () => {
    if (!liveBoard.configured) {
      search = null;
      filter = 'all';
    }
  };

  const rowTarget = (slot: BoardSlot) =>
    slot.state === 'in-water'
      ? document.querySelector<HTMLElement>(
          `[data-drop="${CSS.escape(slot.row.drop.id)}"]`
        )
      : document.querySelector<HTMLElement>(
          `[data-roster-code="${CSS.escape(slot.item.code)}"]`
        );

  const askRemove = (slot: BoardSlot, button: HTMLElement) => {
    removing = slot;
    opener = button;
    removeFailed = false;
  };

  const remove = async () => {
    const target = removing;
    if (!target) return;
    const neighbor = neighborAfterRemove(target.item);
    const removed = roster.shared
      ? await roster.removeShared(target.item.code, target.item.gearId)
      : roster.remove(target.item.code);
    if (!removed) {
      removeFailed = true;
      return;
    }
    removing = null;
    clearEmptyFilters();
    opener = neighbor ? rowTarget(neighbor) : null;
  };

  const listClass =
    'divide-y divide-border overflow-hidden rounded-panel border border-border bg-card';
  const actionClass = `grid min-h-11 w-11 shrink-0 touch-manipulation place-items-center border-l border-border text-muted-foreground hover:bg-muted active:bg-secondary ${FOCUS_INSET}`;
  const groupClass = 'mb-2 text-control font-semibold';
</script>

{#snippet gearRow(row: GearRow, deployed?: BoardSlot)}
  <GearListRow
    name={row.name}
    kind={row.gear.kind}
    drop={row.drop}
    state="in-water"
    onopen={(opener) => {
      onopen(row.drop.id, opener);
    }}
  >
    <span aria-hidden="true"
      >{row.timeInWater.short}
      <span class="inline-block">in the water</span></span
    >
    <span class="sr-only">In the water for {row.timeInWater.spoken}</span>
    {#if row.rough}
      <span class="block font-medium text-destructive">
        <span aria-hidden="true"
          >Rough position, within about {row.rough.short}</span
        >
        <span class="sr-only"
          >Rough position, within about {row.rough.spoken}</span
        >
      </span>
    {/if}
    {#snippet action()}
      {#if deployed}
        <Button
          class={actionClass}
          aria-label="Remove {deployed.item.code}"
          aria-haspopup="dialog"
          onclick={(event) => {
            if (event.currentTarget instanceof HTMLElement)
              askRemove(deployed, event.currentTarget);
          }}><Icon name="trash" size={18} /></Button
        >
      {/if}
    {/snippet}
    {#snippet trailing()}
      {#if row.direction}
        {#if row.direction.atGear}
          <span class="text-control font-semibold text-foreground">At gear</span
          >
        {:else}
          <span
            class="flex flex-wrap items-center justify-end gap-1 text-foreground"
          >
            <BearingArrow
              degrees={arrowDeg(row.direction.bearingDeg, compass)}
            />
            <span aria-hidden="true" class="text-right">
              <strong class="block text-title font-semibold tabular-nums"
                >{row.direction.distance}</strong
              >
              <span class="font-semibold text-muted-foreground"
                >{row.direction.pointShort}</span
              >
            </span>
            <span class="sr-only"
              >{row.direction.distanceSpoken} {row.direction.point}</span
            >
          </span>
        {/if}
      {:else if !row.drop.position}
        No position
      {/if}
    {/snippet}
  </GearListRow>
{/snippet}

{#snippet boardRow(slot: BoardSlot)}
  {#if slot.state === 'in-water'}
    {@render gearRow(slot.row, slot)}
  {:else}
    <GearListRow
      kind={slot.item.kind}
      name={slot.item.code}
      state={slot.state}
      next={liveBoard.selected === slot.item}
      onopen={(opener) => {
        onprepare(slot.item, opener);
      }}
    >
      {#if slot.state === 'ready'}
        <span class="font-semibold text-primary-ink">Ready</span>
        {#if slot.summary}
          <span aria-hidden="true">&nbsp;·&nbsp;</span><span class="sr-only"
            >,
          </span>{slot.summary}
        {/if}
      {:else}
        Available
      {/if}
      {#snippet trailing()}
        {#if slot.state === 'ready'}
          <span class="font-semibold text-primary-ink">Edit</span>
        {:else}
          <span class="font-semibold text-primary-ink">Prepare</span>
        {/if}
      {/snippet}
    </GearListRow>
  {/if}
{/snippet}

{#snippet collectedRows(shown: CollectedRow[])}
  <ul class={listClass}>
    {#each shown as row (row.drop.id)}
      <GearListRow
        name={row.name}
        kind={row.gear.kind}
        drop={row.drop}
        state="collected"
        soak={soakNumbers.get(row.drop.id)}
        onopen={(opener) => {
          onopen(row.drop.id, opener);
        }}
      >
        {row.catchText}
      </GearListRow>
    {/each}
  </ul>
{/snippet}

{#snippet gearRows(shown: readonly GearRow[])}
  <ul class={listClass}>
    {#each shown as row (row.drop.id)}
      {@render gearRow(row)}
    {/each}
  </ul>
{/snippet}

{#if active}
  <div
    bind:this={panel}
    {@attach fitKeyboard}
    {@attach watchPointerHold}
    {@attach watchScrollAnchor}
    class="@container mx-auto w-full max-w-2xl px-3 pt-3 pb-8 sm:px-5 sm:pt-6"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h1
        bind:this={heading}
        tabindex="-1"
        class="rounded-control text-display font-semibold {FOCUS}"
      >
        Gear
      </h1>
      {#if !empty}
        <div class="ml-auto flex flex-wrap gap-1">
          {#if searchable || search !== null}
            <Button
              id="gear-search-toggle"
              class="min-h-11 rounded-control px-2 text-sm font-semibold text-primary-ink {FOCUS}"
              aria-expanded={search !== null}
              onclick={() => {
                search = search === null ? '' : null;
                if (search !== null) void focusField('gear-search');
              }}>{search === null ? 'Search' : 'Clear search'}</Button
            >
          {/if}
          <UiButton
            id="add-gear"
            variant={adding ? 'outline' : 'primary'}
            size="compact"
            aria-expanded={adding}
            onclick={() => {
              adding = !adding;
              if (adding) {
                if (!names) multiple = false;
                void focusField('gear-names', false);
              }
            }}
          >
            <Icon name={adding ? 'close' : 'plus'} size={18} />
            {adding ? 'Hide' : addLabel}
          </UiButton>
        </div>
      {/if}
    </header>
    {#if cloudConfigured}
      <div class="mt-2 flex min-h-11 items-center gap-2">
        {#if sharedActive}
          <UiButton
            attach={attachCrewButton}
            size="compact"
            variant="outline"
            class="shrink-0"
            aria-haspopup="dialog"
            aria-label={crewLabel}
            onclick={() => {
              oncrew?.();
            }}
          >
            <Icon name={crewIcon} size={18} />
            <span class="tabular-nums">Crew {crewCount}</span>
            {#if crewAlert}
              <span class="text-action" data-crew-alert={crewAlert}>
                <Icon name="alert" size={16} />
              </span>
            {:else}
              <span class="size-2 rounded-full {crewDot}" aria-hidden="true"
              ></span>
            {/if}
          </UiButton>
        {:else}
          <UiButton
            attach={attachShareButton}
            size="compact"
            variant="outline"
            aria-haspopup="dialog"
            onclick={() => {
              onshare?.();
            }}>Share trip</UiButton
          >
          <UiButton
            attach={attachJoinButton}
            size="compact"
            variant="outline"
            aria-haspopup="dialog"
            onclick={() => {
              onjoin?.();
            }}>Join trip</UiButton
          >
        {/if}
      </div>
    {/if}
    {#if !sharedActive && recoveryCount > 0}
      <div
        role="status"
        class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-card p-3"
      >
        <p class="font-semibold text-destructive">
          Unsent edits · {recoveryCount}
        </p>
        <UiButton
          variant="outline"
          size="compact"
          onclick={() => {
            ondismissrecovery?.();
          }}>Dismiss</UiButton
        >
      </div>
    {/if}
    {#if endedUncollected !== null}
      <div
        class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-card p-3"
      >
        {#if endedUncollected > 0}
          <p class="flex items-center gap-2 font-semibold">
            <UncollectedMark />{endedUncollected} uncollected
          </p>
        {/if}
        <UiButton variant="outline" size="compact" onclick={onviewended}
          >View ended trip <Icon name="forward" size={18} /></UiButton
        >
      </div>
    {:else if empty}
      <p class="mt-1 text-base text-muted-foreground">Nothing in the water</p>
    {/if}
    {#if empty || adding}
      <div
        class="mt-4 overflow-hidden rounded-panel border border-border bg-card"
      >
        <GearForm
          {roster}
          gear={liveGear}
          bind:name={names}
          bind:multiple
          bind:kind
          ondone={finishAdd}
        />
      </div>
    {/if}
    {#if !empty}
      {#if liveGear}
        <div class="my-2 flex flex-wrap items-center gap-2">
          {#if !liveBoard.configured}
            <ListTotal
              count={liveGear.inWater.length}
              label="in the water"
              spoken={liveGear.counts.inWater}
            />
            <ListTotal
              count={liveGear.collectedCount}
              label="collected"
              spoken={liveGear.counts.collected}
            />
          {/if}
          {#if !sharedActive || isHost}
            <UiButton
              attach={attachEndButton}
              variant="destructive-ghost"
              size="compact"
              class="ml-auto transition-opacity duration-0 aria-disabled:delay-500"
              aria-haspopup="dialog"
              aria-disabled={!canEnd}
              onclick={() => {
                if (canEnd) onend();
              }}>End trip</UiButton
            >
          {/if}
        </div>
      {/if}
      {#if search !== null}
        <UiInput
          id="gear-search"
          class="mt-2 block"
          aria-label="Search gear"
          placeholder="Search gear"
          bind:value={search}
          autocomplete="off"
        />
      {/if}
      {#if liveBoard.configured}
        <div
          role="group"
          aria-label="Gear status"
          class="my-2 grid grid-cols-2 gap-1 @min-[17rem]:grid-cols-[0.7fr_1.2fr_1fr_1.1fr]"
        >
          {#each filters as option (option.value)}
            <Button
              class="flex min-h-12 flex-col-reverse items-center justify-center rounded-control py-1 text-sm font-semibold text-muted-foreground tabular-nums hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground {FOCUS}"
              aria-pressed={filter === option.value}
              onclick={() => {
                filter = option.value;
              }}
            >
              {option.label}
              <strong class="text-control">{option.count}</strong>
            </Button>
          {/each}
        </div>
      {/if}
      {#if nothingMatches}
        <div
          class="flex flex-col items-center gap-2 py-6 text-base text-muted-foreground"
        >
          <p>No matching gear</p>
          {#if search}
            <UiButton size="compact" onclick={() => void clearSearch()}
              >Clear search</UiButton
            >
          {/if}
        </div>
      {/if}
      {#if slots.length}
        <ul aria-label="My gear" class={listClass}>
          {#each slots as slot (slot.item.gearId ?? gearCodeKey(slot.item.code))}
            {@render boardRow(slot)}
          {/each}
        </ul>
      {/if}
      {#if extras.length > 0}
        <div
          role={liveBoard.configured ? 'region' : undefined}
          aria-labelledby={liveBoard.configured
            ? 'other-in-water-title'
            : undefined}
        >
          {#if liveBoard.configured}
            <h2 id="other-in-water-title" class="mt-6 {groupClass}">
              Other in water
            </h2>
          {/if}
          {#each inWaterByDay as group (group.day.number)}
            {@const id = `${liveBoard.configured ? 'extra-' : ''}day-${String(group.day.number)}-title`}
            <section
              aria-labelledby={liveBoard.configured
                ? `other-in-water-title ${id}`
                : id}
              class="mt-4"
            >
              {#if liveBoard.configured}
                <h3
                  {id}
                  class="mb-2 text-sm font-semibold text-muted-foreground"
                >
                  <DayMarker day={group.day} size={16} />
                </h3>
              {:else}
                <h2 {id} class={groupClass}>
                  <DayMarker day={group.day} size={18} />
                </h2>
              {/if}
              {@render gearRows(group.rows)}
            </section>
          {:else}
            {@render gearRows(extras)}
          {/each}
        </div>
      {/if}

      {#if aboard.length}
        <section aria-labelledby="aboard-title" class="mt-6">
          <h2 id="aboard-title" class={groupClass}>Aboard</h2>
          <ul class={listClass}>
            {#each aboard as row (row.drop.id)}
              {@const repeat = roster.repeatFor(row.gear, row.drop)}
              <GearListRow
                name={row.name}
                kind={row.gear.kind}
                drop={row.drop}
                prepared={repeat?.details && repeat.summary}
                state="aboard"
                onopen={(opener) => {
                  onopen(row.drop.id, opener);
                }}
              >
                Soaked <span aria-hidden="true">{row.timeInWater.short}</span
                ><span class="sr-only">{row.timeInWater.spoken}</span>
                {#snippet trailing()}
                  {#if repeat}
                    <span class="font-semibold text-primary-ink"
                      >Drop again</span
                    >
                  {/if}
                {/snippet}
              </GearListRow>
            {/each}
          </ul>
        </section>
      {/if}
      {#if shownCollected.length > 0}
        <section aria-labelledby="collected-title" class="mt-6">
          <h2 id="collected-title" class={groupClass}>
            Collected
            {#if liveBoard.configured}<span
                class="text-muted-foreground tabular-nums"
                aria-hidden="true">{collected.length}</span
              >{/if}
          </h2>
          {#each collectedByDay as group (group.day.number)}
            <section
              aria-labelledby="collected-title collected-day-{group.day
                .number}-title"
              class="mt-4"
            >
              <h3
                id="collected-day-{group.day.number}-title"
                class="mb-2 text-sm font-semibold text-muted-foreground"
              >
                <DayMarker day={group.day} size={16} />
              </h3>
              {@render collectedRows(group.rows)}
            </section>
          {:else}
            {@render collectedRows(shownCollected)}
          {/each}
          {#if collectedCut}
            <UiButton
              size="compact"
              class="mt-3 w-full"
              onclick={() => void showMoreCollected()}>Show more</UiButton
            >
          {/if}
        </section>
      {/if}
    {/if}
  </div>

  <Confirm
    open={removing !== null}
    title="Remove {removing?.item.code ?? ''}?"
    keep="Keep gear"
    go="Remove"
    onkeep={() => {
      removing = null;
    }}
    ongo={() => void remove()}
    returnFocus={() => opener ?? document.getElementById('add-gear') ?? heading}
  >
    {#if removing?.state === 'in-water'}
      <p>Still in the water</p>
      <p>Trip keeps the drop</p>
    {:else if removing?.state === 'ready'}
      <p>Also removes saved preparation</p>
    {/if}
    {#if removeFailed}
      <p role="alert" class={PROBLEM}>Couldn't remove gear</p>
    {/if}
  </Confirm>
{/if}

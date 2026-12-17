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
    remoteTick = 0,
    localTick = 0,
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
    remoteTick?: number;
    localTick?: number;
    onshare?: () => void;
    onjoin?: () => void;
    oncrew?: () => void;
    ondismissrecovery?: () => void;
    attachCrewButton?: Attachment<HTMLButtonElement>;
    attachShareButton?: Attachment<HTMLButtonElement>;
    attachJoinButton?: Attachment<HTMLButtonElement>;
    heading?: HTMLHeadingElement;
  } = $props();

  const sharedFingerprint = (
    nextGear: ActiveGear | null,
    nextBoard: GearBoard
  ): string => {
    const inWater = (nextGear?.inWater ?? []).map(
      ({ drop, gear: g }) =>
        `${drop.id}|${g.id}|${g.code ?? ''}|${g.kind}|${String(g.number)}|${drop.label}|${drop.bait}|${String(drop.depthFt ?? '')}|${drop.notes}|${String(drop.liftedAt ?? '')}`
    );
    const done = (nextGear?.collected ?? []).map(
      ({ drop, gear: g }) =>
        `${drop.id}|${g.id}|${g.code ?? ''}|${g.kind}|${String(g.number)}|${drop.label}|${drop.bait}|${String(drop.depthFt ?? '')}|${drop.notes}|${String(drop.collectedAt ?? '')}|${JSON.stringify(drop.catch)}`
    );
    const avail = nextBoard.available.map(
      ({ item }) => `${item.gearId ?? ''}|${item.code}|${item.kind}`
    );
    return `${inWater.join(';')}#${done.join(';')}#${avail.join(';')}`;
  };

  let shownGear = $state.raw<ActiveGear | null>(untrack(() => gear));
  let shownBoard = $state.raw<GearBoard>(untrack(() => board));
  let shownFp = untrack(() => sharedFingerprint(gear, board));
  let shownRemoteTick = untrack(() => remoteTick);
  let shownLocalTick = untrack(() => localTick);
  let wasActive = untrack(() => active);
  let wasShared = untrack(() => sharedActive);
  let hasBuffered = $state(false);

  $effect.pre(() => {
    const nextGear = gear;
    const nextBoard = board;
    const nextActive = active;
    const nextShared = sharedActive;
    const nextRemote = remoteTick;
    const nextLocal = localTick;
    untrack(() => {
      const entering = (nextActive && !wasActive) || nextShared !== wasShared;
      wasActive = nextActive;
      wasShared = nextShared;
      const nextFp = sharedFingerprint(nextGear, nextBoard);
      if (!nextActive || !nextShared || entering) {
        shownGear = nextGear;
        shownBoard = nextBoard;
        shownFp = nextFp;
        shownRemoteTick = nextRemote;
        shownLocalTick = nextLocal;
        hasBuffered = false;
        return;
      }
      if (nextLocal !== shownLocalTick) {
        shownGear = nextGear;
        shownBoard = nextBoard;
        shownFp = nextFp;
        shownRemoteTick = nextRemote;
        shownLocalTick = nextLocal;
        hasBuffered = false;
        return;
      }
      if (nextFp !== shownFp || nextRemote !== shownRemoteTick) {
        if (nextFp !== shownFp) hasBuffered = true;
        else shownRemoteTick = nextRemote;
        return;
      }
      if (!hasBuffered) {
        shownGear = nextGear;
        shownBoard = nextBoard;
      }
    });
  });

  const flushUpdates = () => {
    shownGear = gear;
    shownBoard = board;
    shownFp = sharedFingerprint(gear, board);
    shownRemoteTick = remoteTick;
    shownLocalTick = localTick;
    hasBuffered = false;
  };

  const viewGear = $derived(sharedActive && active ? shownGear : gear);
  const viewBoard = $derived(sharedActive && active ? shownBoard : board);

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

  const collected = $derived(viewGear?.collected ?? []);
  const ready = $derived(
    viewBoard.available.filter((slot) => slot.state === 'ready').length
  );
  const available = $derived(viewBoard.available.length - ready);
  const empty = $derived(!viewBoard.configured && !viewGear);
  let adding = $state(false);
  let names = $state('');
  let multiple = $state(false);
  let kind = $state<Kind>('pot');
  type Edit = { code: string; name: string; kind: Kind };
  const drafts = new SvelteMap<string, Edit>();
  let editing = $state<Edit | null>(null);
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
      count: viewBoard.slots.length + viewBoard.extraInWater.length
    },
    { value: 'available', label: 'Available', count: available },
    { value: 'ready', label: 'Ready', count: ready },
    {
      value: 'in-water',
      label: 'In water',
      count: viewGear?.inWater.length ?? 0
    }
  ] as const);
  const matches = (name: string) =>
    !search || gearCodeKey(name).includes(gearCodeKey(search));
  const aboard = $derived(
    filter === 'all'
      ? (viewGear?.aboard
          .filter((row) => matches(row.name))
          .toSorted(compareGearRows) ?? [])
      : []
  );
  const slots = $derived(
    viewBoard.slots.filter(
      (slot) =>
        (filter === 'all' || slot.state === filter) && matches(slot.item.code)
    )
  );
  const extras = $derived(
    filter === 'all' || filter === 'in-water'
      ? viewBoard.extraInWater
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
    viewBoard.configured
      ? viewBoard.slots.length >= 8
      : viewBoard.extraInWater.length +
          (viewGear?.aboard.length ?? 0) +
          collected.length >=
          10
  );
  const nothingMatches = $derived(
    (viewBoard.configured || Boolean(search)) &&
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

  const pauseEdit = () => {
    if (!editing) return;
    const original = roster.items.find((item) => item.code === editing?.code);
    if (editing.name !== editing.code || editing.kind !== original?.kind)
      drafts.set(editing.code, editing);
    editing = null;
  };

  const startEdit = (item: RosterGear) => {
    adding = false;
    pauseEdit();
    editing = drafts.get(item.code) ?? { ...item, name: item.code };
    drafts.delete(item.code);
    void focusField('gear-name');
  };

  const finishEdit = async (code: string) => {
    editing = null;
    if (!matches(code)) search = null;
    await tick();
    document
      .querySelector<HTMLElement>(`[data-edit="${CSS.escape(code)}"]`)
      ?.focus();
  };

  const askRemove = (slot: BoardSlot, button: HTMLElement) => {
    removing = slot;
    opener = button;
    removeFailed = false;
  };

  const remove = async () => {
    const target = removing;
    if (!target) return;
    const index = slots.findIndex((slot) => slot.item === target.item);
    const removed = roster.shared
      ? await roster.removeShared(target.item.code)
      : roster.remove(target.item.code);
    if (!removed) {
      removeFailed = true;
      return;
    }
    if (editing?.code === target.item.code) editing = null;
    drafts.delete(target.item.code);
    removing = null;
    if (!viewBoard.configured) {
      search = null;
      filter = 'all';
    }
    const neighbor = slots.at(index) ?? slots.at(index - 1);
    opener = neighbor
      ? document.querySelector<HTMLElement>(
          `[data-edit="${CSS.escape(neighbor.item.code)}"]`
        )
      : null;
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
  {:else if editing?.code === slot.item.code}
    <li class="rounded-panel ring-2 ring-primary-ink ring-inset">
      <GearForm
        {roster}
        gear={viewGear}
        {slot}
        bind:name={editing.name}
        bind:kind={editing.kind}
        ondone={(code) => void finishEdit(code ?? slot.item.code)}
        onremove={(button) => {
          askRemove(slot, button);
        }}
      />
    </li>
  {:else}
    <GearListRow
      kind={slot.item.kind}
      name={slot.item.code}
      state={slot.state}
      next={viewBoard.selected === slot.item}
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
      {#if drafts.has(slot.item.code)}
        <span
          aria-hidden="true"
          class="pl-1 text-xs font-semibold text-primary-ink">Draft</span
        >
      {/if}
      {#snippet action()}
        <Button
          class={actionClass}
          data-edit={slot.item.code}
          aria-label="Edit gear {slot.item.code}"
          aria-description={drafts.has(slot.item.code)
            ? 'Resume draft'
            : undefined}
          onclick={() => {
            startEdit(slot.item);
          }}
        >
          <Icon name="edit" size={18} />
        </Button>
      {/snippet}
      {#snippet trailing()}
        {#if slot.state === 'ready'}
          <span class="font-semibold text-primary-ink">Edit prep</span>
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
    {@attach fitKeyboard}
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
                pauseEdit();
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
          {#if hasBuffered}
            <UiButton
              size="compact"
              variant="accent-outline"
              class="ml-auto shrink-0"
              onclick={flushUpdates}>Show updates</UiButton
            >
          {/if}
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
          gear={viewGear}
          bind:name={names}
          bind:multiple
          bind:kind
          ondone={finishAdd}
        />
      </div>
    {/if}
    {#if !empty}
      {#if viewGear}
        <div class="my-2 flex flex-wrap items-center gap-2">
          {#if !viewBoard.configured}
            <ListTotal
              count={viewGear.inWater.length}
              label="in the water"
              spoken={viewGear.counts.inWater}
            />
            <ListTotal
              count={viewGear.collectedCount}
              label="collected"
              spoken={viewGear.counts.collected}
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
      {#if viewBoard.configured}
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
          {#each slots as slot (slot.item.code)}
            {@render boardRow(slot)}
          {/each}
        </ul>
      {/if}
      {#if extras.length > 0}
        <div
          role={viewBoard.configured ? 'region' : undefined}
          aria-labelledby={viewBoard.configured
            ? 'other-in-water-title'
            : undefined}
        >
          {#if viewBoard.configured}
            <h2 id="other-in-water-title" class="mt-6 {groupClass}">
              Other in water
            </h2>
          {/if}
          {#each inWaterByDay as group (group.day.number)}
            {@const id = `${viewBoard.configured ? 'extra-' : ''}day-${String(group.day.number)}-title`}
            <section
              aria-labelledby={viewBoard.configured
                ? `other-in-water-title ${id}`
                : id}
              class="mt-4"
            >
              {#if viewBoard.configured}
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
            {#if viewBoard.configured}<span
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

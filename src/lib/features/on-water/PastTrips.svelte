<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { Checkbox } from '@ui-sdk/svelte/checkbox';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import {
    Select,
    SelectContent,
    SelectItem,
    SelectItemIndicator,
    SelectLabel,
    SelectTrigger,
    SelectValue
  } from '@ui-sdk/svelte/select';
  import { elementRef } from '#lib/shared/element-ref.js';
  import Icon from '#lib/shared/Icon.svelte';
  import { tick } from 'svelte';
  import {
    collectedCount,
    readBoatTrack,
    updateBoatTrack,
    type BoatTrack,
    dayGroups,
    dropState,
    isInWater,
    pastGear,
    pastTripSummaries,
    roughness,
    type PastDaySelection,
    type PastDropRow,
    type PastTripSummary,
    type Trip
  } from '#lib/features/trip/index.js';
  import DayMarker from './DayMarker.svelte';
  import GearMap from './GearMap.svelte';
  import type { SheetOrigin } from './gear-sheet.svelte';
  import type { MapItem } from './gear-here';
  import { FOCUS, FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { DAY_CHOICE } from './controls';
  import ListTotal from './ListTotal.svelte';
  import GearListRow from './GearListRow.svelte';
  import LoadFailed from './LoadFailed.svelte';
  import Confirm from './Confirm.svelte';
  import { tripsCsv } from './trip-csv';
  import { coordinatesLeftOut, rememberCoordinates } from './preferences';
  import type { Notice } from './on-water.svelte';
  import UncollectedMark from './UncollectedMark.svelte';

  const TRIP_TITLE_ID = 'past-trip-title';
  const LIST_TITLE_ID = 'past-trips-title';

  const DAY_CHOICES: readonly { days: PastDaySelection; name: string }[] = [
    { days: 'last', name: 'Last day' },
    { days: 'earlier', name: 'Earlier days' },
    { days: 'all', name: 'All' }
  ];

  let {
    active,
    identity,
    past,
    unreadable,
    damaged,
    failed,
    selected = $bindable(null),
    show,
    onshown,
    onopen,
    ondelete,
    onretry,
    onsetaside,
    notice
  }: {
    active: Trip | null;
    identity: string | null;
    past: readonly Trip[];
    unreadable: readonly unknown[];
    damaged: boolean;
    failed: boolean;
    selected?: string | null;
    show: string | null;
    onshown: () => void;
    onopen: (origin: SheetOrigin) => void;
    ondelete: (tripId: string) => Promise<boolean>;
    onretry: () => Promise<void>;
    onsetaside: () => Promise<boolean>;
    notice: Notice | null;
  } = $props();

  let selection = $state<PastDaySelection>('all');
  let exporting = $state<'all' | 'trip' | null>(null);
  let coordinates = $state(true);
  let exportButton = $state<HTMLButtonElement>();
  let deleteOpen = $state(false);
  let deleting = $state(false);
  let deleteButton = $state<HTMLButtonElement>();
  let setAsideOpen = $state(false);
  let settingAside = $state(false);
  let setAsideButton = $state<HTMLButtonElement>();
  let list = $state<HTMLUListElement>();

  const dropCount = $derived(
    past.reduce((total, item) => total + item.drops.length, 0)
  );
  const collected = $derived(
    past.reduce((total, item) => total + collectedCount(item), 0)
  );
  const allTrips = $derived(active ? [active, ...past] : past);
  const summaries = $derived(pastTripSummaries(past));
  const monthFormat = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric'
  });
  const monthOf = (trip: Trip) => monthFormat.format(trip.startedAt);
  const months = $derived([...new Set(past.map(monthOf))]);
  const ALL_MONTHS = 'all';
  const monthItems = $derived([
    { value: ALL_MONTHS, label: 'All months' },
    ...months.map((label) => ({ value: label, label }))
  ]);
  let month = $state<string | null>(ALL_MONTHS);
  const inMonth = $derived(
    month === ALL_MONTHS || month === null
      ? summaries
      : summaries.filter(({ trip }) => monthOf(trip) === month)
  );
  const TRIPS_SHOWN = 25;
  let tripsShown = $state(TRIPS_SHOWN);
  const listed = $derived(inMonth.slice(0, tripsShown));
  const summaryById = $derived(
    new Map(summaries.map((item) => [item.trip.id, item]))
  );
  const current = $derived(
    selected !== null ? (summaryById.get(selected) ?? null) : null
  );
  const trip = $derived(current?.trip ?? null);
  let track = $state.raw<BoatTrack | null>(null);
  const scope = $derived(
    trip
      ? { tripId: trip.id, startedAt: trip.startedAt, identity, shared: false }
      : null
  );
  $effect(() => {
    const key = scope;
    track = null;
    let live = true;
    if (key)
      void readBoatTrack(key).then(
        (stored) => {
          if (live) track = stored;
        },
        () => undefined
      );
    return () => {
      live = false;
    };
  });
  const hasMap = $derived(
    track?.points.length || trip?.drops.some((drop) => drop.position)
  );
  const shown = $derived(trip ? pastGear(trip, selection) : null);
  const multiDay = $derived(shown?.multiDay ?? false);
  const rows = $derived(shown?.rows ?? []);
  const rowsById = $derived(new Map(rows.map((row) => [row.drop.id, row])));
  const byDay = $derived(dayGroups(rows));
  const mapShow = $derived(show !== null && rowsById.has(show) ? show : null);

  $effect(() => {
    if (month !== null && month !== ALL_MONTHS && !months.includes(month))
      month = ALL_MONTHS;
  });

  $effect(() => {
    if (selected !== null && !trip) {
      selected = null;
      deleteOpen = false;
    }
  });

  $effect(() => {
    if (show === null || rowsById.has(show)) return;
    if (trip?.drops.some((drop) => drop.id === show)) selection = 'all';
    else onshown();
  });

  export const heading = () =>
    document.getElementById(current ? TRIP_TITLE_ID : LIST_TITLE_ID);

  const focusHeading = async () => {
    await tick();
    heading()?.focus();
  };

  const openTrip = (tripId: string) => {
    selected = tripId;
    selection = 'all';
    void focusHeading();
  };

  const backToList = async () => {
    const from = selected;
    const index = inMonth.findIndex((item) => item.trip.id === from);
    if (index >= tripsShown) tripsShown = index + 1;
    selected = null;
    await tick();
    const row = from
      ? list?.querySelector<HTMLElement>(`[data-trip="${from}"]`)
      : null;
    (row ?? heading())?.focus();
  };

  const showMoreTrips = async () => {
    const next = inMonth.at(tripsShown);
    tripsShown += TRIPS_SHOWN;
    await tick();
    if (next)
      list
        ?.querySelector<HTMLElement>(
          `[data-trip="${CSS.escape(next.trip.id)}"]`
        )
        ?.focus();
  };

  const keepTrip = () => {
    if (!deleting) deleteOpen = false;
  };

  const save = (file: Blob, name: string) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = name;
    link.click();
    setTimeout(() => {
      URL.revokeObjectURL(link.href);
    }, 60_000);
  };

  const download = () => {
    const one = exporting === 'trip' ? trip : null;
    const csv = tripsCsv(one ? [one] : allTrips, coordinates);
    const scope = one
      ? `trip-${new Date(one.startedAt).toLocaleDateString('en-CA')}`
      : 'trips';
    save(
      new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }),
      `krab-${scope}${coordinates ? '' : '-no-coordinates'}.csv`
    );
    rememberCoordinates(coordinates);
    exporting = null;
  };

  const downloadUnreadable = () => {
    const json = JSON.stringify(
      unreadable,
      (_key, value: unknown) =>
        typeof value === 'bigint' ? String(value) : value,
      2
    );
    save(
      new Blob([json], { type: 'application/json' }),
      'krab-unreadable-trips.json'
    );
  };

  const confirmSetAside = async () => {
    if (settingAside) return;
    settingAside = true;
    const done = await onsetaside();
    settingAside = false;
    if (done) setAsideOpen = false;
  };

  const confirmDelete = async () => {
    if (deleting || !trip) return;
    deleting = true;
    const key = scope;
    const deleted = await ondelete(trip.id);
    if (deleted && key)
      await updateBoatTrack(key, { kind: 'clear' }).catch(() => null);
    deleting = false;
    if (deleted) deleteOpen = false;
  };

  const tripTitle = (summary: PastTripSummary, short: boolean) => {
    const dates = short ? summary.shortDates : summary.dates;
    if (!summary.startTime) return dates;
    return short
      ? `${dates} · ${summary.startTime}`
      : `${dates}, ${summary.startTime}`;
  };

  const pinDetails = (row: PastDropRow) =>
    [row.day?.text, row.status].filter((part): part is string => Boolean(part));
  const ROW_STATE = {
    'in-water': 'uncollected',
    aboard: 'aboard',
    collected: 'collected'
  } as const;
  const rowState = ({ drop }: PastDropRow) => ROW_STATE[dropState(drop)];

  const mapItems = $derived(
    rows.flatMap((row): MapItem[] =>
      row.drop.position
        ? [
            {
              id: row.drop.id,
              kind: row.gear.kind,
              layer: 'past',
              mark: row.gear.code ?? row.gear.number,
              day: row.day,
              uncollected: isInWater(row.drop),
              rough: roughness(row.drop.position),
              name: row.name,
              label: row.drop.label,
              details: pinDetails(row),
              summary: pinDetails(row).join(', '),
              at: row.drop.position,
              time: null
            }
          ]
        : []
    )
  );

  const listClass =
    'divide-y divide-border overflow-hidden rounded-panel border border-border bg-card';
  const headingClass = `rounded-control text-display font-semibold text-balance ${FOCUS}`;
</script>

{#snippet dropRows(shown: PastDropRow[])}
  <ul class={listClass}>
    {#each shown as row (row.drop.id)}
      <GearListRow
        name={row.name}
        kind={row.gear.kind}
        drop={row.drop}
        state={rowState(row)}
        onopen={(opener) => {
          if (!trip) return;
          onopen({
            dropId: row.drop.id,
            returnFocus: () => (opener.isConnected ? opener : null),
            from: 'list',
            tripId: trip.id
          });
        }}
      >
        <span class="flex items-center gap-1.5">
          {#if isInWater(row.drop)}
            <UncollectedMark size={16} />
          {/if}
          {row.status}
        </span>
        {#if !row.drop.position}
          <span class="block">No position</span>
        {/if}
      </GearListRow>
    {/each}
  </ul>
{/snippet}

{#snippet exportCsv(scope: 'all' | 'trip')}
  <UiButton
    attach={elementRef<HTMLButtonElement>((element) => {
      exportButton = element;
    })}
    size="compact"
    aria-haspopup="dialog"
    onclick={() => {
      coordinates = !coordinatesLeftOut();
      exporting = scope;
    }}
    ><svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      ><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" /></svg
    >Export CSV</UiButton
  >
{/snippet}

{#snippet tripSummary(item: PastTripSummary)}
  <p class="mt-0.5 text-sm text-muted-foreground tabular-nums">{item.counts}</p>
  {#if item.catchTotal}
    <p class="mt-1 text-base font-semibold text-primary-ink tabular-nums">
      {item.catchTotal}
    </p>
  {/if}
{/snippet}

{#if current}
  <section
    aria-labelledby={TRIP_TITLE_ID}
    class={[
      '@container mx-auto w-full px-4 pb-8 sm:px-5',
      hasMap ? 'max-w-5xl' : 'max-w-2xl'
    ]}
  >
    <div class="pt-2 pb-4">
      <Button
        class="-ml-2 flex min-h-11 touch-manipulation items-center gap-1 rounded-control px-2 text-base font-medium text-primary-ink {FOCUS}"
        onclick={() => void backToList()}
      >
        <Icon name="back" size={20} />All past trips
      </Button>
      <h1 id={TRIP_TITLE_ID} tabindex="-1" class="mt-1 {headingClass}">
        <span aria-hidden="true">{tripTitle(current, true)}</span><span
          class="sr-only">{tripTitle(current, false)}</span
        >
      </h1>
      {@render tripSummary(current)}
    </div>
    <div
      class={[
        'grid items-start gap-5',
        hasMap && '@3xl:grid-cols-2 @3xl:gap-6'
      ]}
    >
      {#if hasMap || multiDay}
        <div class="min-w-0 space-y-4">
          {#if hasMap}
            <div
              class="flex h-[clamp(19rem,35dvh,22rem)] flex-col overflow-hidden rounded-panel border border-border @max-[20rem]:-mx-4 @max-[20rem]:rounded-none @max-[20rem]:border-x-0 @3xl:h-[clamp(19rem,50dvh,36rem)]"
            >
              <GearMap
                track={track?.points}
                items={mapItems}
                locate={false}
                show={mapShow}
                {onshown}
                onopen={(origin) => {
                  if (trip) onopen({ ...origin, tripId: trip.id });
                }}
              />
            </div>
          {/if}
          {#if multiDay}
            <div>
              <p id="past-days-title" class="mb-2 text-control font-semibold">
                Days on this trip
              </p>
              <RadioGroup
                class="grid gap-2 @2xs:grid-cols-3"
                aria-labelledby="past-days-title"
                name="past-trip-days"
                bind:value={
                  () => selection,
                  (next) => (selection = next as PastDaySelection)
                }
              >
                {#each DAY_CHOICES as choice (choice.days)}
                  <Radio
                    value={choice.days}
                    aria-label={choice.name}
                    class="{DAY_CHOICE} rounded-control bg-secondary text-secondary-foreground {FOCUS}"
                  >
                    {choice.days === 'earlier' ? 'Earlier' : choice.name}
                  </Radio>
                {/each}
              </RadioGroup>
            </div>
          {/if}
        </div>
      {/if}
      <div class="min-w-0">
        <h2 id="past-gear-title" class="mb-2 text-title font-semibold">Gear</h2>
        {#if byDay.length > 0}
          {#each byDay as group (group.day.number)}
            <section
              aria-labelledby="past-gear-title past-day-{group.day
                .number}-title"
            >
              <h3
                id="past-day-{group.day.number}-title"
                class="mt-4 mb-2 text-sm font-semibold text-muted-foreground"
              >
                <DayMarker day={group.day} size={18} />
              </h3>
              {@render dropRows(group.rows)}
            </section>
          {/each}
        {:else}
          {@render dropRows(rows)}
        {/if}
      </div>
    </div>
    <div class="mt-6 flex flex-wrap justify-between gap-2">
      {@render exportCsv('trip')}
      <UiButton
        attach={elementRef<HTMLButtonElement>((element) => {
          deleteButton = element;
        })}
        variant="destructive-ghost"
        aria-haspopup="dialog"
        onclick={() => {
          deleteOpen = true;
        }}>Delete trip</UiButton
      >
    </div>
  </section>
{:else}
  <section
    aria-labelledby={LIST_TITLE_ID}
    class="mx-auto w-full max-w-2xl px-4 pt-4 pb-8 sm:px-5 sm:pt-6"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h1 id={LIST_TITLE_ID} tabindex="-1" class={headingClass}>Past trips</h1>
      {#if (!failed || unreadable.length > 0) && (active || past.length > 0)}
        {@render exportCsv('all')}
      {/if}
    </div>
    {#if failed}
      <LoadFailed
        text={unreadable.length
          ? "Couldn't load active trip"
          : "Couldn't load past trips"}
        {damaged}
        {onretry}
      />
    {/if}
    {#if unreadable.length > 0}
      <section
        aria-labelledby="past-unreadable-title"
        class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-border bg-card p-4"
      >
        <h2
          id="past-unreadable-title"
          class="flex items-center gap-2.5 text-control font-semibold"
        >
          <Icon name="alert" size={20} class="flex-none text-destructive" />
          {unreadable.length}
          {unreadable.length === 1 ? 'trip' : 'trips'} unreadable
        </h2>
        {#if damaged}
          <p class="text-sm font-medium">Blocks new drops</p>
        {/if}
        <p class="text-sm text-muted-foreground">May contain GPS coordinates</p>
        <div class="flex flex-wrap gap-2">
          <UiButton size="compact" onclick={downloadUnreadable}
            >{unreadable.length === 1
              ? 'Download record'
              : 'Download records'}</UiButton
          >
          {#if damaged}
            <UiButton
              attach={elementRef<HTMLButtonElement>((element) => {
                setAsideButton = element;
              })}
              size="compact"
              variant="primary"
              aria-haspopup="dialog"
              onclick={() => {
                setAsideOpen = true;
              }}>Set aside</UiButton
            >
          {/if}
        </div>
      </section>
    {/if}
    {#if past.length === 0}
      {#if !failed && !unreadable.length}
        <div
          class="flex flex-col items-center gap-4 pt-16 text-center compact:pt-4"
        >
          <svg
            aria-hidden="true"
            class="text-muted-foreground"
            width="56"
            height="56"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect x="3" y="5" width="18" height="16" rx="3" />
            <path d="M7 3v4m10-4v4M3 10h18M8 15h3" />
          </svg>
          <p class="text-title font-semibold">No past trips</p>
        </div>
      {/if}
    {:else}
      <div
        role="group"
        aria-label="Past trip totals"
        class="mt-4 mb-5 flex flex-wrap gap-x-6 gap-y-2 sm:gap-x-10"
      >
        <ListTotal
          count={past.length}
          label={past.length === 1 ? 'trip' : 'trips'}
        />
        <ListTotal
          count={dropCount}
          label={dropCount === 1 ? 'drop' : 'drops'}
        />
        <ListTotal count={collected} label="collected" />
      </div>
      {#if months.length > 1}
        <Select
          bind:value={month}
          items={monthItems}
          onValueChange={() => {
            tripsShown = TRIPS_SHOWN;
          }}
        >
          <div class="mb-3 flex items-center gap-3">
            <SelectLabel class="text-control font-semibold">Month</SelectLabel>
            <SelectTrigger
              class="flex min-h-11 min-w-0 flex-1 touch-manipulation items-center justify-between gap-2 rounded-control border border-input bg-card px-3 text-left text-base font-medium text-foreground {FOCUS} {PRESS}"
            >
              <SelectValue />
              <Icon
                name="forward"
                size={18}
                class="flex-none rotate-90 text-muted-foreground"
              />
            </SelectTrigger>
          </div>
          <SelectContent
            class="z-50 max-h-[min(24rem,var(--available-height))] w-(--anchor-width) overflow-y-auto overscroll-contain rounded-panel border border-border bg-card p-1 shadow-lg"
          >
            {#each monthItems as item (item.value)}
              <SelectItem
                value={item.value}
                class="flex min-h-11 touch-manipulation items-center justify-between gap-2 rounded-control px-3 text-base font-medium text-foreground data-highlighted:bg-muted"
              >
                {item.label}
                <SelectItemIndicator class="text-primary-ink">
                  <Icon name="check" size={18} />
                </SelectItemIndicator>
              </SelectItem>
            {/each}
          </SelectContent>
        </Select>
      {/if}
      <ul bind:this={list} class={listClass}>
        {#each listed as item (item.trip.id)}
          <li>
            <Button
              class="flex min-h-18 w-full touch-manipulation items-center gap-3 px-4 py-4 text-left [overflow-wrap:anywhere] hover:bg-muted active:bg-secondary {FOCUS_INSET} {PRESS}"
              data-trip={item.trip.id}
              onclick={() => {
                openTrip(item.trip.id);
              }}
            >
              <div class="min-w-0 flex-1">
                <p class="text-control font-semibold">
                  <span aria-hidden="true">{tripTitle(item, true)}</span><span
                    class="sr-only">{tripTitle(item, false)}</span
                  >
                </p>
                {@render tripSummary(item)}
              </div>
              <Icon name="forward" size={18} class="text-muted-foreground" />
            </Button>
          </li>
        {/each}
      </ul>
      {#if inMonth.length > listed.length}
        <UiButton
          size="compact"
          class="mt-3 w-full"
          onclick={() => void showMoreTrips()}>Show more</UiButton
        >
      {/if}
    {/if}
  </section>
{/if}

<Confirm
  open={exporting === 'all' || (exporting === 'trip' && trip !== null)}
  title={exporting === 'trip' ? 'Download this trip' : 'Download all trips'}
  keep="Cancel"
  go="Download CSV"
  goVariant="primary"
  onkeep={() => {
    exporting = null;
  }}
  ongo={download}
  returnFocus={() => exportButton}
>
  <p class="font-semibold">
    {coordinates ? 'GPS columns included' : 'GPS columns omitted'}
  </p>
  <p>Notes and other text remain</p>
  <p class="text-muted-foreground">Text can reveal locations</p>
  <div
    class="relative mt-3 flex min-h-11 touch-manipulation items-center gap-3 rounded-control bg-secondary px-3.5 py-2 font-medium has-data-checked:bg-accent has-data-checked:text-accent-foreground"
  >
    <Checkbox
      class="peer absolute inset-0 size-full cursor-pointer rounded-control {FOCUS_INSET}"
      bind:checked={() => !coordinates, (next) => (coordinates = next !== true)}
      aria-labelledby="export-coordinates"
    />
    <span id="export-coordinates" class="pointer-events-none flex-1"
      >Leave out coordinates</span
    >
    <span
      class="pointer-events-none flex size-6 items-center justify-center rounded-tag border-2 border-input bg-card text-transparent peer-data-checked:border-primary peer-data-checked:bg-primary peer-data-checked:text-primary-foreground"
      aria-hidden="true"
    >
      <Icon name="check" size={16} />
    </span>
  </div>
</Confirm>

<Confirm
  open={setAsideOpen && damaged}
  title="Set damaged trip aside?"
  keep="Cancel"
  go="Set aside"
  goVariant="primary"
  busy={settingAside}
  onkeep={() => {
    if (!settingAside) setAsideOpen = false;
  }}
  ongo={() => void confirmSetAside()}
  {notice}
  returnFocus={() => (setAsideButton?.isConnected ? setAsideButton : heading())}
>
  <p class="font-medium">Record stays on this phone</p>
  <p>Download stays available</p>
  <p class="text-muted-foreground">Next drop starts a trip</p>
</Confirm>

<Confirm
  open={deleteOpen && trip !== null}
  title="Delete trip?"
  keep="Keep trip"
  go="Delete trip"
  busy={deleting}
  onkeep={keepTrip}
  ongo={() => void confirmDelete()}
  {notice}
  returnFocus={() => (deleteButton?.isConnected ? deleteButton : heading())}
>
  {#if current}
    <p class="font-medium">
      <span aria-hidden="true"
        >{tripTitle(current, true)} · {current.dropCount}</span
      ><span class="sr-only"
        >{tripTitle(current, false)}, {current.dropCount}</span
      >
    </p>
    <p class="text-muted-foreground">Can't be undone</p>
  {/if}
</Confirm>

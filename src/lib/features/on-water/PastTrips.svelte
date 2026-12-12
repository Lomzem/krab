<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { elementRef } from '#lib/shared/element-ref.js';
  import Icon from '#lib/shared/Icon.svelte';
  import { tick } from 'svelte';
  import {
    dayGroups,
    pastGear,
    pastTripSummaries,
    type PastDaySelection,
    type PastDropRow,
    type PastTripSummary,
    type Trip
  } from '#lib/features/trip/index.js';
  import DayMarker from './DayMarker.svelte';
  import GearMap from './GearMap.svelte';
  import type { MapItem } from './gear-here';
  import { FOCUS, FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { DAY_CHOICE } from './controls';
  import GearIcon from './GearIcon.svelte';
  import LoadFailed from './LoadFailed.svelte';
  import SelectedCheck from './SelectedCheck.svelte';
  import Confirm from './Confirm.svelte';
  import { tripsCsv } from './trip-csv';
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
    past,
    failed,
    selected = $bindable(null),
    show,
    onshown,
    onopen,
    ondelete,
    onretry,
    notice
  }: {
    active: Trip | null;
    past: readonly Trip[];
    failed: boolean;
    selected?: string | null;
    show: string | null;
    onshown: () => void;
    onopen: (
      dropId: string,
      returnFocus: () => HTMLElement | null,
      from: 'list' | 'map'
    ) => void;
    ondelete: (tripId: string) => Promise<boolean>;
    onretry: () => Promise<void>;
    notice: Notice | null;
  } = $props();

  let selection = $state<PastDaySelection>('all');
  let exportOpen = $state(false);
  let exportButton = $state<HTMLButtonElement>();
  let deleteOpen = $state(false);
  let deleting = $state(false);
  let deleteButton = $state<HTMLButtonElement>();
  let list = $state<HTMLUListElement>();

  const summaries = $derived(pastTripSummaries(past));
  const summaryById = $derived(
    new Map(summaries.map((item) => [item.trip.id, item]))
  );
  const current = $derived(
    selected !== null ? (summaryById.get(selected) ?? null) : null
  );
  const trip = $derived(current?.trip ?? null);
  const shown = $derived(trip ? pastGear(trip, selection) : null);
  const multiDay = $derived(shown?.multiDay ?? false);
  const rows = $derived(shown?.rows ?? []);
  const rowsById = $derived(new Map(rows.map((row) => [row.drop.id, row])));
  const byDay = $derived(dayGroups(rows));
  const mapShow = $derived(show !== null && rowsById.has(show) ? show : null);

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
    selected = null;
    await tick();
    const row = from
      ? list?.querySelector<HTMLElement>(`[data-trip="${from}"]`)
      : null;
    (row ?? heading())?.focus();
  };

  const keepTrip = () => {
    if (!deleting) deleteOpen = false;
  };

  const download = () => {
    const csv = tripsCsv(active ? [active, ...past] : past);
    const file = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'krab-trips.csv';
    link.click();
    setTimeout(() => {
      URL.revokeObjectURL(link.href);
    }, 60_000);
    exportOpen = false;
  };

  const confirmDelete = async () => {
    if (deleting || !trip) return;
    deleting = true;
    const deleted = await ondelete(trip.id);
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
              uncollected: row.drop.collectedAt === null,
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

  const rowClass = `flex min-h-16 w-full touch-manipulation items-center gap-3 px-3 py-2.5 text-left ${FOCUS_INSET} ${PRESS} active:bg-muted`;
  const listClass =
    'mx-3 overflow-hidden rounded-xl border border-border bg-card';
</script>

{#snippet dropRows(shown: PastDropRow[])}
  <ul class="@container {listClass}">
    {#each shown as row (row.drop.id)}
      <li class="border-b border-border last:border-b-0">
        <Button
          class={[rowClass, !row.drop.position && '@max-[22rem]:flex-wrap']}
          data-drop={row.drop.id}
          onclick={(event) => {
            const opener = event.currentTarget;
            if (!(opener instanceof HTMLElement)) return;
            onopen(
              row.drop.id,
              () => (opener.isConnected ? opener : null),
              'list'
            );
          }}
        >
          <span
            class={[
              'grid size-10 flex-none place-items-center rounded-control',
              row.drop.collectedAt === null
                ? 'border border-border bg-card text-foreground'
                : 'bg-accent text-accent-foreground'
            ]}><GearIcon kind={row.gear.kind} size={20} /></span
          >
          <div
            class={[
              'min-w-0 flex-1',
              !row.drop.position && '@max-[22rem]:basis-[calc(100%-3.25rem)]'
            ]}
          >
            <p class="text-control leading-snug font-semibold">{row.name}</p>
            {#if row.drop.label}
              <p
                class="line-clamp-2 text-sm leading-snug [overflow-wrap:anywhere] text-foreground"
              >
                {row.drop.label}
              </p>
            {/if}
            <p class="flex items-center gap-2 text-sm text-muted-foreground">
              {#if row.drop.collectedAt === null}
                <UncollectedMark size={16} />
              {/if}
              {row.status}
            </p>
          </div>
          {#if !row.drop.position}
            <p class="text-sm text-muted-foreground @max-[22rem]:ml-13">
              No position
            </p>
          {/if}
          <Icon name="forward" size={16} class="text-muted-foreground" />
        </Button>
      </li>
    {/each}
  </ul>
{/snippet}

{#if current}
  <section aria-labelledby={TRIP_TITLE_ID} class="pb-6">
    <div class="px-4 pt-2">
      <Button
        class="-ml-2 flex min-h-11 touch-manipulation items-center gap-1 rounded-control px-2 text-base font-medium text-primary-ink {FOCUS}"
        onclick={() => void backToList()}
      >
        <Icon name="back" size={20} />All past trips
      </Button>
      <h1
        id={TRIP_TITLE_ID}
        tabindex="-1"
        class="mt-1 text-title font-semibold focus:outline-none"
      >
        <span aria-hidden="true">{tripTitle(current, true)}</span><span
          class="sr-only">{tripTitle(current, false)}</span
        >
      </h1>
      <div class="pb-3 text-sm text-muted-foreground tabular-nums">
        <p>{current.counts}</p>
        {#if current.catchTotal}
          <p>{current.catchTotal}</p>
        {/if}
      </div>
    </div>

    <div
      class="mx-3 flex h-[45dvh] flex-col overflow-hidden rounded-xl border border-border"
    >
      <GearMap
        items={mapItems}
        locate={false}
        show={mapShow}
        {onshown}
        onopen={(dropId: string, returnFocus: () => HTMLElement | null) => {
          onopen(dropId, returnFocus, 'map');
        }}
      />
    </div>

    {#if multiDay}
      <div class="px-4 pt-4">
        <p id="past-days-title" class="mb-2 text-control font-semibold">
          Days on this trip
        </p>
        <RadioGroup
          class="grid grid-cols-3 gap-2"
          aria-labelledby="past-days-title"
          name="past-trip-days"
          bind:value={
            () => selection, (next) => (selection = next as PastDaySelection)
          }
        >
          {#each DAY_CHOICES as choice (choice.days)}
            <Radio value={choice.days} class="{DAY_CHOICE} {FOCUS}">
              {choice.name}
              <SelectedCheck shown={selection === choice.days} />
            </Radio>
          {/each}
        </RadioGroup>
      </div>
    {/if}

    <h2
      id="past-gear-title"
      class="px-4 pt-5 pb-2 text-sm font-semibold text-muted-foreground"
    >
      Gear
    </h2>
    {#if byDay.length > 0}
      {#each byDay as group (group.day.number)}
        <section
          aria-labelledby="past-gear-title past-day-{group.day.number}-title"
        >
          <h3
            id="past-day-{group.day.number}-title"
            class="px-4 pt-3 pb-2 text-sm font-semibold text-muted-foreground"
          >
            <DayMarker day={group.day} size={18} />
          </h3>
          {@render dropRows(group.rows)}
        </section>
      {/each}
    {:else}
      {@render dropRows(rows)}
    {/if}

    <div class="px-3 pt-8">
      <UiButton
        attach={elementRef<HTMLButtonElement>((element) => {
          deleteButton = element;
        })}
        variant="destructive"
        class="w-full"
        aria-haspopup="dialog"
        onclick={() => {
          deleteOpen = true;
        }}>Delete trip</UiButton
      >
    </div>
  </section>
{:else}
  <section aria-labelledby={LIST_TITLE_ID} class="pb-6">
    <div
      class="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 pb-3"
    >
      <h1
        id={LIST_TITLE_ID}
        tabindex="-1"
        class="text-title font-semibold focus:outline-none"
      >
        Past trips
      </h1>
      {#if !failed && (active || past.length > 0)}
        <UiButton
          attach={elementRef<HTMLButtonElement>((element) => {
            exportButton = element;
          })}
          size="compact"
          aria-haspopup="dialog"
          onclick={() => {
            exportOpen = true;
          }}>Export CSV</UiButton
        >
      {/if}
    </div>
    {#if failed}
      <LoadFailed text="Couldn't load past trips" {onretry} />
    {/if}
    {#if past.length === 0}
      {#if !failed}
        <p class="px-4 text-base">No past trips</p>
      {/if}
    {:else}
      <ul bind:this={list} class={listClass}>
        {#each summaries as item (item.trip.id)}
          <li class="border-b border-border last:border-b-0">
            <Button
              class={rowClass}
              data-trip={item.trip.id}
              onclick={() => {
                openTrip(item.trip.id);
              }}
            >
              <div class="min-w-0 flex-1">
                <p class="text-control leading-snug font-semibold">
                  <span aria-hidden="true">{tripTitle(item, true)}</span><span
                    class="sr-only">{tripTitle(item, false)}</span
                  >
                </p>
                <p class="text-sm text-muted-foreground tabular-nums">
                  {item.counts}
                </p>
                {#if item.catchTotal}
                  <p class="text-sm text-muted-foreground tabular-nums">
                    {item.catchTotal}
                  </p>
                {/if}
              </div>
              <Icon name="forward" size={16} class="text-muted-foreground" />
            </Button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<Confirm
  open={exportOpen}
  title="Download all trips"
  keep="Cancel"
  go="Download CSV"
  onkeep={() => {
    exportOpen = false;
  }}
  ongo={download}
  returnFocus={() => exportButton}
>
  <p>Includes saved drop locations</p>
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

<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { elementRef } from '#lib/shared/element-ref.js';
  import Icon from '#lib/shared/Icon.svelte';
  import { tick } from 'svelte';
  import {
    dayGroups,
    inWaterCount,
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
  import ListTotal from './ListTotal.svelte';
  import GearListRow from './GearListRow.svelte';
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

  const dropCount = $derived(
    past.reduce((total, item) => total + item.drops.length, 0)
  );
  const uncollected = $derived(
    past.reduce((total, item) => total + inWaterCount(item), 0)
  );
  const summaries = $derived(pastTripSummaries(past));
  const summaryById = $derived(
    new Map(summaries.map((item) => [item.trip.id, item]))
  );
  const current = $derived(
    selected !== null ? (summaryById.get(selected) ?? null) : null
  );
  const trip = $derived(current?.trip ?? null);
  const hasMap = $derived(trip?.drops.some((drop) => drop.position));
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

  const listClass =
    'divide-y divide-border overflow-hidden rounded-2xl bg-card shadow-sm';
  const headingClass = `rounded-control text-display font-bold tracking-tight text-balance ${FOCUS}`;
</script>

{#snippet dropRows(shown: PastDropRow[])}
  <ul class={listClass}>
    {#each shown as row (row.drop.id)}
      <GearListRow
        name={row.name}
        kind={row.gear.kind}
        drop={row.drop}
        state={row.drop.collectedAt === null ? 'uncollected' : 'collected'}
        onopen={(opener) => {
          onopen(
            row.drop.id,
            () => (opener.isConnected ? opener : null),
            'list'
          );
        }}
      >
        <span class="flex items-center gap-1.5">
          {#if row.drop.collectedAt === null}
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
              class="flex h-[clamp(19rem,35dvh,22rem)] flex-col overflow-hidden rounded-2xl shadow-sm @max-[20rem]:-mx-4 @max-[20rem]:rounded-none @3xl:h-[clamp(19rem,50dvh,36rem)]"
            >
              <GearMap
                items={mapItems}
                locate={false}
                show={mapShow}
                {onshown}
                onopen={(
                  dropId: string,
                  returnFocus: () => HTMLElement | null
                ) => {
                  onopen(dropId, returnFocus, 'map');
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
                  <Radio value={choice.days} class="{DAY_CHOICE} {FOCUS}">
                    {choice.name}
                    <SelectedCheck shown={selection === choice.days} />
                  </Radio>
                {/each}
              </RadioGroup>
            </div>
          {/if}
        </div>
      {/if}
      <div class="min-w-0">
        <h2
          id="past-gear-title"
          class="mb-2 text-title font-bold tracking-tight"
        >
          Gear
        </h2>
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
    <div class="mt-6 flex justify-end">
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
      {#if !failed && (active || past.length > 0)}
        <UiButton
          attach={elementRef<HTMLButtonElement>((element) => {
            exportButton = element;
          })}
          size="compact"
          aria-haspopup="dialog"
          onclick={() => {
            exportOpen = true;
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
      {/if}
    </div>
    {#if failed}
      <LoadFailed text="Couldn't load past trips" {onretry} />
    {/if}
    {#if past.length === 0}
      {#if !failed}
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
          <p class="text-title font-semibold tracking-tight">No past trips</p>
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
        <ListTotal count={dropCount - uncollected} label="collected" />
      </div>
      <ul bind:this={list} class={listClass}>
        {#each summaries as item (item.trip.id)}
          <li>
            <Button
              class="flex min-h-18 w-full touch-manipulation items-center gap-3 px-4 py-4 text-left [overflow-wrap:anywhere] hover:bg-muted active:bg-secondary {FOCUS_INSET} {PRESS}"
              data-trip={item.trip.id}
              onclick={() => {
                openTrip(item.trip.id);
              }}
            >
              <div class="min-w-0 flex-1">
                <p class="text-control font-bold tracking-tight">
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

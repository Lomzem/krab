<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { Toggle } from '@ui-sdk/svelte/toggle';
  import { elementRef } from '#lib/shared/element-ref.js';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { SharedStatus } from '#lib/features/cloud-sync/index.js';
  import Icon from '#lib/shared/Icon.svelte';
  import { lazyView } from '#lib/shared/lazy-view.svelte.js';
  import { FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import type { CompassState } from '#lib/features/compass/index.js';
  import type { Camera, Coast } from '#lib/features/map/index.js';
  import {
    compassPoint,
    isInWater,
    pastGear,
    roughness,
    tripDates,
    type ActiveGear,
    type CollectedRow,
    type Fix,
    type GearRow,
    type PastDropRow,
    type Trip
  } from '#lib/features/trip/index.js';
  import { BoatRecorder } from './boat-recorder.svelte';
  import LazySheet from './LazySheet.svelte';
  import GearMap from './GearMap.svelte';
  import type { SheetOrigin } from './gear-sheet.svelte';
  import { pastPinId, type HereItem, type MapItem } from './gear-here';
  import {
    DEFAULT_MAP_FILTER,
    filterHides,
    type MapFilter
  } from './map-filter';
  import UiButton from '#lib/shared/ui/UiButton.svelte';

  let {
    gear,
    tripId = null,
    startedAt,
    identity,
    now,
    past,
    fix,
    lastFix,
    courseDeg,
    compass,
    compassShown,
    oncompass,
    camera = $bindable(null),
    filter = $bindable({ ...DEFAULT_MAP_FILTER }),
    show,
    selected = $bindable(null),
    onshown,
    onopen,
    newest,
    ongear,
    crew = null,
    active = true
  }: {
    gear: ActiveGear | null;
    tripId?: string | null;
    startedAt: number | null;
    identity: string | null;
    now: number;
    past: readonly Trip[];
    fix: Fix | null;
    lastFix: Fix | null;
    courseDeg: number | null;
    compass: CompassState;
    compassShown: boolean;
    oncompass: (on: boolean) => void;
    camera?: Camera | null;
    filter?: MapFilter;
    show: string | null;
    selected?: string | null;
    onshown: () => void;
    onopen: (origin: SheetOrigin) => void;
    newest: string | null;
    ongear: (event: MouseEvent) => void;
    crew?: {
      readonly count: number;
      readonly status: SharedStatus;
      readonly alert: 'conflict' | 'unsent' | null;
      readonly onopen: () => void;
      readonly attachButton?: Attachment<HTMLButtonElement>;
    } | null;
    active?: boolean;
  } = $props();

  const CAPSULE_BUTTON = `flex h-11 w-full touch-manipulation landscape-map:w-11 items-center justify-center ${FOCUS_INSET} ${PRESS} active:bg-muted`;
  const COMPASS_STATES: Record<
    Exclude<CompassState['kind'], 'unavailable'>,
    string
  > = {
    off: 'Compass off',
    waiting: 'Compass paused',
    starting: 'Compass starting',
    calibrating: 'Compass needs calibrating',
    usable: 'Compass on'
  };
  const rows = $derived(gear?.inWater ?? []);
  const rowsById = $derived(new Map(rows.map((row) => [row.drop.id, row])));
  const multiDay = $derived(gear?.multiDay ?? false);
  const inDays = $derived(gear?.inDays ?? new Set<string>());
  const collected = $derived(gear && filter.collected ? gear.collected : []);
  const collectedById = $derived(
    new Map(collected.map((row) => [row.drop.id, row]))
  );
  type PastPin = PastDropRow & { tripId: string; pinId: string; dates: string };
  const pastPins = $derived(
    filter.past
      ? past.flatMap((ended) => {
          const dates = tripDates(ended);
          return pastGear(ended, 'all').rows.map((row): PastPin => ({
            ...row,
            tripId: ended.id,
            pinId: pastPinId(ended.id, row.drop.id),
            dates
          }));
        })
      : []
  );
  const pastById = $derived(new Map(pastPins.map((row) => [row.pinId, row])));
  const DAY_NAMES = {
    today: 'today only',
    earlier: 'earlier days only',
    all: 'all days'
  } as const;
  const dayFilterActive = $derived(multiDay && filter.days !== 'all');
  const hidesPins = $derived(filterHides(filter, gear));
  const filterSummary = $derived(
    [
      gear && 'gear in the water',
      filter.collected && 'collected gear',
      past.length > 0 && filter.past && 'past trips',
      filter.timeInWater && 'time in the water',
      multiDay && DAY_NAMES[filter.days]
    ]
      .filter(Boolean)
      .join(', ')
  );

  const motionDenied = $derived(
    compass.kind === 'unavailable' && compass.reason === 'denied'
  );
  const compassOn = $derived(compass.kind !== 'off' && !motionDenied);
  const compassState = $derived.by(() => {
    if (compass.kind !== 'unavailable') return COMPASS_STATES[compass.kind];
    return compass.reason === 'denied'
      ? 'Motion access off'
      : 'Compass unavailable';
  });

  let chart = $state<ReturnType<typeof GearMap>>();
  const onCrew = $derived(crew !== null);
  const scope = $derived({ tripId, startedAt, identity, shared: onCrew });
  const boat = new BoatRecorder(
    () => scope,
    () => fix
  );
  let toolsOpen = $state(false);
  const toolsView = lazyView(() => import('./MapTools.svelte'));
  let toolsButton = $state<HTMLButtonElement>();
  let filterOpen = $state(false);
  const filterView = lazyView(() => import('./MapFilterSheet.svelte'));

  let filterButton = $state<HTMLButtonElement>();
  const rough = $derived(fix && roughness(fix));
  const headingDeg = $derived(
    compass.kind === 'usable' ? Math.round(compass.trueHeadingDeg) % 360 : null
  );
  const course = $derived(headingDeg === null ? courseDeg : null);
  const current = $derived(
    fix && {
      at: fix,
      accuracyM: fix.accuracyM,
      rough: rough !== null,
      current: true,
      courseDeg: course,
      label: [
        'Current position',
        rough && `rough, within about ${rough.spoken}`,
        course !== null && `heading ${compassPoint(course)[0]}`
      ]
        .filter(Boolean)
        .join(', ')
    }
  );
  const me = $derived(
    current ??
      (lastFix && {
        at: lastFix,
        accuracyM: lastFix.accuracyM,
        rough: false,
        current: false,
        courseDeg: null,
        label: 'Last position'
      })
  );

  const present = (parts: (string | false | null | undefined)[]) =>
    parts.filter((part): part is string => Boolean(part));

  const pinDetails = (row: GearRow) =>
    present([
      row.day?.text,
      row.direction &&
        (row.direction.bearingDeg === null
          ? present([
              row.direction.distanceSpoken,
              row.direction.proximity
            ]).join(', ')
          : `${row.direction.distanceSpoken} ${row.direction.point}`),
      `in the water for ${row.timeInWater.spoken}`
    ]);

  const pinSummary = (row: GearRow) =>
    present([
      row.day?.text,
      row.direction &&
        (row.direction.bearingDeg === null
          ? present([row.direction.distance, row.direction.proximity]).join(
              ', '
            )
          : `${row.direction.distance} ${row.direction.pointShort}`),
      `${row.timeInWater.short} in the water`
    ]).join(', ');

  const pastDetails = (row: PastPin) => ['past trip', row.dates, row.status];

  const collectedDetails = (row: CollectedRow) =>
    present([row.day?.text, 'collected', row.catchText]);

  const itemOf = (id: string): HereItem[] => {
    const row = rowsById.get(id);
    if (row) {
      return [
        {
          id,
          kind: row.gear.kind,
          layer: 'in-water',
          mark: row.gear.code ?? row.gear.number,
          day: row.day,
          uncollected: false,
          rough: row.rough,
          name: row.name,
          label: row.drop.label,
          details: pinDetails(row),
          summary: pinSummary(row)
        }
      ];
    }
    const done = collectedById.get(id);
    if (done) {
      return [
        {
          id,
          kind: done.gear.kind,
          layer: 'collected',
          mark: done.gear.code ?? done.gear.number,
          day: done.day,
          uncollected: false,
          rough: roughness(done.drop.position),
          name: done.name,
          label: done.drop.label,
          details: collectedDetails(done),
          summary: collectedDetails(done).join(', ')
        }
      ];
    }
    const ended = pastById.get(id);
    if (ended) {
      return [
        {
          id,
          kind: ended.gear.kind,
          layer: 'past',
          mark: ended.gear.code ?? null,
          day: null,
          uncollected: isInWater(ended.drop),
          rough: roughness(ended.drop.position),
          name: ended.name,
          label: ended.drop.label,
          details: pastDetails(ended),
          summary: pastDetails(ended).join(', ')
        }
      ];
    }
    return [];
  };

  const timeLabel = (id: string) => {
    const row = rowsById.get(id);
    return row && filter.timeInWater ? row.timeInWater.short : null;
  };

  const mapItemOf = (
    id: string,
    at: MapItem['at'] | null,
    shown: boolean
  ): MapItem[] =>
    at && shown
      ? itemOf(id).map((item) => ({ ...item, at, time: timeLabel(id) }))
      : [];
  const mapItems = $derived([
    ...pastPins.flatMap(({ pinId, drop }) =>
      mapItemOf(pinId, drop.position, true)
    ),
    ...collected.flatMap(({ drop }) =>
      mapItemOf(drop.id, drop.position, inDays.has(drop.id))
    ),
    ...rows.flatMap(({ drop }) =>
      mapItemOf(drop.id, drop.position, inDays.has(drop.id))
    )
  ]);
  const allHidden = $derived(hidesPins && mapItems.length === 0);
  const hasFilter = $derived(gear !== null || past.length > 0);
  const wideControls = $derived(crew !== null || (hasFilter && compassShown));
  const crewLabel = $derived.by(() => {
    if (!crew) return '';
    const base = `Crew ${String(crew.count)}`;
    if (crew.alert === 'conflict') return `${base}, edit conflict`;
    if (crew.alert === 'unsent') return `${base}, unsent edits`;
    if (crew.status === 'live') return `${base}, live`;
    if (crew.status === 'connecting' || crew.status === 'reconnecting') {
      return `${base}, reconnecting`;
    }
    return `${base}, offline`;
  });
  const crewIcon = $derived(
    crew && (crew.status === 'offline' || crew.status === 'error')
      ? ('crew-offline' as const)
      : ('crew' as const)
  );
  const crewDot = $derived.by(() => {
    if (!crew) return '';
    if (crew.status === 'live') return 'bg-primary-ink';
    return 'bg-warning';
  });
</script>

{#snippet mapFailed()}
  <UiButton size="compact" onclick={ongear}>Show gear list</UiButton>
{/snippet}

{#snippet mapControls()}
  <Button
    {@attach elementRef<HTMLButtonElement>((element) => {
      toolsButton = element;
    })}
    class="relative {CAPSULE_BUTTON} landscape-map:order-last"
    aria-label={boat.recording ? 'Map tools, tracking' : 'Map tools'}
    aria-haspopup="dialog"
    onclick={() => {
      toolsOpen = true;
    }}
  >
    <Icon name="map" />
    {#if boat.recording}<span
        class="absolute top-1 right-1 size-2 rounded-full bg-action"
        aria-hidden="true"
      ></span>{/if}
  </Button>
  {#if hasFilter}
    <Button
      {@attach elementRef<HTMLButtonElement>((element) => {
        filterButton = element;
      })}
      class="relative {CAPSULE_BUTTON} data-active:bg-accent data-active:text-accent-foreground"
      data-active={dayFilterActive || undefined}
      aria-haspopup="dialog"
      aria-label="Filter, showing {filterSummary}"
      onclick={() => {
        filterOpen = true;
      }}
    >
      <Icon name="filter" />
      {#if dayFilterActive}
        <span
          class="absolute top-2 right-2 size-2 rounded-full bg-action"
          aria-hidden="true"
        ></span>
      {/if}
    </Button>
  {/if}
  {#if hasFilter && compassShown}
    <span
      class="mx-2 h-px bg-border landscape-map:mx-0 landscape-map:my-2 landscape-map:h-auto landscape-map:w-px"
      aria-hidden="true"
    ></span>
  {/if}
  {#if compassShown}
    <Toggle
      class="{CAPSULE_BUTTON} aria-pressed:bg-accent aria-pressed:text-accent-foreground"
      aria-label="Compass"
      aria-describedby="compass-state"
      bind:pressed={() => compassOn, oncompass}
    >
      <Icon name={compass.kind === 'unavailable' ? 'compass-off' : 'compass'} />
    </Toggle>
    <span id="compass-state" class="sr-only">{compassState}</span>
  {/if}
  {#if crew}
    {#if hasFilter || compassShown}
      <span
        class="mx-2 h-px bg-border landscape-map:mx-0 landscape-map:my-2 landscape-map:h-auto landscape-map:w-px"
        aria-hidden="true"
      ></span>
    {/if}
    <Button
      {@attach crew.attachButton}
      class="relative {CAPSULE_BUTTON}"
      aria-haspopup="dialog"
      aria-label={crewLabel}
      onclick={() => {
        crew.onopen();
      }}
    >
      <Icon name={crewIcon} />
      {#if crew.alert}
        <span
          class="absolute top-1 right-1 rounded-full bg-card text-action"
          data-crew-alert={crew.alert}
        >
          <Icon name="alert" size={14} />
        </span>
      {:else}
        <span
          class="absolute top-2 right-2 size-2 rounded-full {crewDot}"
          aria-hidden="true"
        ></span>
      {/if}
    </Button>
  {/if}
{/snippet}

<GearMap
  bind:this={chart}
  track={boat.track?.points}
  status={motionDenied ? 'Motion access off' : null}
  items={mapItems}
  {itemOf}
  onopen={(origin) => {
    const ended = pastById.get(origin.dropId);
    onopen({
      ...origin,
      dropId: ended?.drop.id ?? origin.dropId,
      tripId: ended?.tripId ?? tripId ?? undefined
    });
  }}
  bind:camera
  {me}
  headingDeg={fix ? headingDeg : null}
  {show}
  bind:selected
  {onshown}
  keepClear={newest}
  fitLabel={hidesPins ? 'Fit shown gear' : 'Show all gear'}
  controls={mapControls}
  {wideControls}
  crewShown={crew !== null}
  failure={mapFailed}
  {active}
>
  {#snippet frame(map: Snippet)}
    <section
      class="flex flex-1 flex-col compact:landscape:flex-row compact:landscape:flex-wrap"
      aria-labelledby="map-title"
    >
      <h1 id="map-title" class="sr-only">Map</h1>
      {#if allHidden}
        <div
          class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-border bg-card px-3 py-1 compact:landscape:grow compact:landscape:basis-42 compact:landscape:content-center compact:landscape:border-r compact:landscape:border-b-0"
        >
          {#if dayFilterActive}
            <p role="status" class="text-sm font-medium">No matching gear</p>
          {/if}
          <UiButton
            size="compact"
            onclick={() => {
              filter = { ...filter, collected: true, days: 'all' };
              filterButton?.focus();
            }}>{dayFilterActive ? 'Show all' : 'Show collected'}</UiButton
          >
        </div>
      {/if}
      <div
        class={[
          'flex flex-1 flex-col compact:landscape:min-w-[min(16rem,100%)] compact:landscape:grow-999',
          allHidden && '[&_.chart-map]:min-h-30'
        ]}
      >
        {@render map()}
      </div>
    </section>
  {/snippet}
</GearMap>

<LazySheet
  source={filterView}
  title="Map filter"
  open={filterOpen}
  onclose={() => {
    filterOpen = false;
  }}
  returnFocus={() => filterButton}
>
  {#snippet children(MapFilterSheet, props)}
    <MapFilterSheet
      {...props}
      bind:filter
      {multiDay}
      hasPast={past.length > 0}
    />
  {/snippet}
</LazySheet>

<LazySheet
  source={toolsView}
  title="Map tools"
  open={toolsOpen}
  onclose={() => {
    toolsOpen = false;
  }}
  returnFocus={() => toolsButton}
>
  {#snippet children(MapTools, props)}
    <MapTools
      {...props}
      {boat}
      {rows}
      {fix}
      {now}
      {scope}
      viewport={() => chart?.viewport() ?? null}
      oncoast={(area: Coast | null) => {
        chart?.showCoast(area);
      }}
    />
  {/snippet}
</LazySheet>

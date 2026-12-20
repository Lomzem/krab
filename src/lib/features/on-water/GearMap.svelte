<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import {
    loadChartMap,
    type Camera,
    type Bounds,
    type Coast,
    type MyPosition,
    type Spot
  } from '#lib/features/map/index.js';
  import GearHere from './GearHere.svelte';
  import {
    groupChip,
    inListOrder,
    spokenItem,
    type HereItem,
    type MapItem
  } from './gear-here';
  import GroupPin from './GroupPin.svelte';
  import PinChip from './PinChip.svelte';
  import { chipPlaces, pinItems } from './pin-chip';
  import type { SheetOrigin } from './gear-sheet.svelte';

  let {
    items,
    track = [],
    itemOf,
    onopen,
    camera = $bindable(null),
    me = null,
    locate = true,
    headingDeg = null,
    show,
    selected: selectedId = $bindable(null),
    onshown,
    keepClear = null,
    fitLabel,
    controls,
    wideControls = false,
    crewShown = false,
    failure,
    status = null,
    frame,
    active = true
  }: {
    items: MapItem[];
    track?: readonly { lat: number; lon: number; gap: boolean }[];
    itemOf?: (id: string) => HereItem[];
    onopen: (origin: SheetOrigin) => void;
    camera?: Camera | null;
    me?: MyPosition | null;
    locate?: boolean;
    headingDeg?: number | null;
    show: string | null;
    selected?: string | null;
    onshown: () => void;
    keepClear?: string | null;
    fitLabel?: string;
    controls?: Snippet;
    wideControls?: boolean;
    crewShown?: boolean;
    failure?: Snippet;
    status?: string | null;
    frame?: Snippet<[map: Snippet]>;
    active?: boolean;
  } = $props();

  let chart = $state<{
    focusTarget: (ids: readonly string[]) => HTMLElement | null;
    canvas: () => HTMLElement | null;
    viewport: () => Bounds | null;
    showCoast: (area: Coast | null) => void;
  }>();

  export const viewport = () => chart?.viewport() ?? null;
  export const showCoast = (area: Coast | null) => chart?.showCoast(area);

  let heldItems = untrack(() => items);
  let heldMe = untrack(() => me);
  let heldHeading = untrack(() => headingDeg);
  const shownItems = $derived.by(() => {
    if (active) heldItems = items;
    return heldItems;
  });
  const shownMe = $derived.by(() => {
    if (active) heldMe = me;
    return heldMe;
  });
  const shownHeading = $derived.by(() => {
    if (active) heldHeading = headingDeg;
    return heldHeading;
  });
  const pins = $derived(pinItems(shownItems));
  const byId = $derived(new Map(pins.map((item) => [item.id, item])));
  const placesOf = chipPlaces();
  const places = $derived(placesOf(pins));

  const itemsOf = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const item = byId.get(id);
      return item ? [item] : [];
    });

  const chipOf = (spot: Spot) => {
    const lead = byId.get(spot.lead);
    return lead && groupChip(lead, inListOrder(itemsOf(spot.ids)), spot.apart);
  };

  const label = (spot: Spot) => {
    const lead = byId.get(spot.lead);
    if (!lead) return '';
    return spot.ids.length === 1
      ? spokenItem(lead)
      : (chipOf(spot)?.label ?? '');
  };

  const focusOn = (ids: readonly string[]) => () =>
    chart?.focusTarget(ids) ?? null;

  let chooser = $state<{ ids: string[]; apart: boolean } | null>(null);
  let chosenFrom: string[] = [];
  let closedBy: 'pick' | 'dismiss' = 'dismiss';
  const chooserItems = $derived(
    chooser
      ? inListOrder(itemOf ? chooser.ids.flatMap(itemOf) : itemsOf(chooser.ids))
      : []
  );

  $effect(() => {
    if (chooser !== null && chooserItems.length === 0) chooser = null;
  });

  const activate = (spot: Spot) => {
    if (spot.ids.length === 1) {
      onopen({
        dropId: spot.lead,
        returnFocus: focusOn([spot.lead]),
        from: 'map'
      });
      return;
    }
    chosenFrom = spot.ids;
    closedBy = 'dismiss';
    chooser = { ids: spot.ids, apart: spot.apart };
  };

  const pick = (id: string) => {
    const from = chooser?.apart ? 'area' : 'map';
    closedBy = 'pick';
    chooser = null;
    onopen({ dropId: id, returnFocus: focusOn([id, ...chosenFrom]), from });
  };
</script>

{#snippet map()}
  {#await loadChartMap()}
    <p class="px-4 pt-4 text-base text-muted-foreground">Loading map</p>
  {:then ChartMap}
    <ChartMap
      bind:this={chart}
      bind:camera
      {places}
      {track}
      me={shownMe}
      {locate}
      headingDeg={shownHeading}
      {show}
      bind:selected={selectedId}
      keepSelectionOnPan={selectedId !== null &&
        byId.get(selectedId)?.layer === 'in-water'}
      {onshown}
      {keepClear}
      {fitLabel}
      {controls}
      {wideControls}
      {crewShown}
      {failure}
      {status}
      {label}
      {active}
      onactivate={activate}
    >
      {#snippet face(spot: Spot, selected: boolean)}
        <span class="grid w-11 grid-cols-1 place-items-center">
          {#if spot.ids.length === 1}
            {#each itemsOf([spot.lead]) as item (item.id)}
              <PinChip face={item} {selected} />
            {/each}
          {:else}
            {@const chip = chipOf(spot)}
            {#if chip}
              <GroupPin {chip} {selected} />
            {/if}
          {/if}
        </span>
      {/snippet}
      {#snippet beside(spot: Spot)}
        {@const time =
          spot.ids.length === 1 ? (byId.get(spot.lead)?.time ?? null) : null}
        {#if time}
          <span
            class="pointer-events-none absolute top-[calc(50%+15px)] left-1/2 -translate-x-1/2 rounded-tag bg-map-stone px-1 text-xs leading-tight font-semibold whitespace-nowrap text-map-ink tabular-nums outline-1 outline-border"
            aria-hidden="true">{time}</span
          >
        {/if}
      {/snippet}
    </ChartMap>
  {:catch}
    <p class="px-4 pt-4 text-base">This phone can't show maps</p>
  {/await}
{/snippet}

{#if frame}
  {@render frame(map)}
{:else}
  {@render map()}
{/if}

<GearHere
  items={chooserItems}
  apart={chooser?.apart ?? false}
  onpick={pick}
  onclose={() => {
    chooser = null;
  }}
  returnFocus={() =>
    closedBy === 'pick'
      ? null
      : (chart?.focusTarget(chosenFrom) ?? chart?.canvas() ?? null)}
/>

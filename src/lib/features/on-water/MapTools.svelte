<script lang="ts">
  import { tick, untrack } from 'svelte';
  import {
    Collapsible,
    CollapsiblePanel,
    CollapsibleTrigger
  } from '@ui-sdk/svelte/collapsible';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import {
    coastArea,
    coastBounds,
    coastTiles,
    downloadCoast,
    forgetCoast,
    readCoast,
    type Bounds,
    type Coast
  } from '#lib/features/map/index.js';
  import {
    distanceFt,
    roughness,
    type Fix,
    type GearRow,
    type readBoatTrack
  } from '#lib/features/trip/index.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import Icon from '#lib/shared/Icon.svelte';
  import { elementRef } from '#lib/shared/element-ref.js';
  import Sheet from './Sheet.svelte';
  import { PickupDraft } from './pickup-draft.svelte';
  import PickupPlanner from './PickupPlanner.svelte';
  import type { BoatRecorder } from './boat-recorder.svelte';

  let {
    open,
    onclose,
    returnFocus,
    rows,
    fix,
    now,
    boat,
    scope,
    viewport,
    oncoast
  }: {
    open: boolean;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
    rows: readonly GearRow[];
    fix: Fix | null;
    now: number;
    boat: BoatRecorder;
    scope: Parameters<typeof readBoatTrack>[0];
    viewport: () => Bounds | null;
    oncoast: (coast: Coast | null) => void;
  } = $props();

  const planner = $derived({ scope, draft: new PickupDraft() });
  $effect.pre(() => {
    const { draft } = planner;
    const active = rows;
    untrack(() => {
      draft.retain(active);
    });
  });

  const pages = ['Pickup planner', 'Boat tracking', 'Offline maps'] as const;
  type Page = (typeof pages)[number];
  let page = $state<Page | null>(null);
  let back = $state<HTMLButtonElement>();
  let previous = '';
  const choose = async (value: Page | null, button?: string) => {
    if (button) previous = button;
    removing = false;
    page = value;
    await tick();
    if (page) back?.focus();
    else document.getElementById(previous)?.focus();
  };
  let area = $state.raw<ReturnType<typeof coastArea>>(null);
  let saved = $state.raw<Coast | null>(null);
  let issue = $state<string | null>(null);
  let transfer = $state.raw<AbortController | null>(null);
  let received = $state(0);
  let removing = $state(false);
  const launch = $derived(boat.track?.points.at(0) ?? null);
  const stable = $derived(fix && !roughness(fix));
  let loaded = $state(false);

  $effect(() => {
    if (!open) {
      page = null;
      return;
    }
    const view = viewport();
    area = view ? coastArea(view) : null;
    removing = false;
    issue = null;
    let live = true;
    loaded = false;
    void readCoast().then(
      (data) => {
        if (!live) return;
        saved = data;
        loaded = true;
      },
      () => {
        if (live) issue = 'Storage unavailable';
      }
    );
    return () => {
      live = false;
    };
  });

  $effect(() => () => transfer?.abort());

  const download = async () => {
    if (!area || transfer) return;
    const ctl = new AbortController();
    transfer = ctl;
    received = 0;
    issue = null;
    void Promise.resolve()
      .then(() => navigator.storage.persist())
      .catch(() => false);
    const signal = AbortSignal.any([ctl.signal, AbortSignal.timeout(120000)]);
    const result = await downloadCoast(area, signal, (n) => {
      received = n;
    }).catch((error: unknown) => {
      if (!ctl.signal.aborted)
        issue =
          error instanceof Error && error.message === 'Area too large'
            ? 'Zoom in further'
            : 'Download failed';
      ctl.abort();
      return null;
    });
    if (result) saved = result;
    transfer = null;
  };

  const remove = async () => {
    removing = false;
    const done = await forgetCoast().catch(() => false);
    if (!done) {
      issue = 'Delete failed';
      return;
    }
    saved = null;
    oncoast(null);
  };

  const miles = (ft: number) => (ft / 5280).toFixed(2) + ' mi';
  const width = (clip: Coast['clip']) => {
    const [west, south, east, north] = coastBounds(clip);
    return (
      miles(distanceFt({ lat: south, lon: west }, { lat: south, lon: east })) +
      ' × ' +
      miles(distanceFt({ lat: south, lon: west }, { lat: north, lon: west }))
    );
  };
  const summary =
    'group flex min-h-12 w-full touch-manipulation items-center gap-2 rounded-control text-left active:bg-muted ' +
    FOCUS +
    ' ' +
    PRESS;
  const size = (bytes: number) =>
    bytes < 1000000
      ? String(Math.ceil(bytes / 1000)) + ' KB'
      : (bytes / 1000000).toFixed(1) + ' MB';
  const coords = (lat: number, lon: number) =>
    lat.toFixed(4) + '°, ' + lon.toFixed(4) + '°';
</script>

{#snippet arrow()}
  <Icon
    name="forward"
    size={18}
    class="shrink-0 text-muted-foreground group-aria-expanded:rotate-90"
  />
{/snippet}

<Sheet {open} {onclose} {returnFocus} driver="pointer">
  {#snippet title()}{page ?? 'Map tools'}{/snippet}
  {#snippet icon()}
    {#if page}
      <UiButton
        size="compact"
        aria-label="Back to map tools"
        attach={elementRef<HTMLButtonElement>((node) => {
          back = node;
        })}
        onclick={() => void choose(null)}><Icon name="back" /></UiButton
      >
    {/if}
  {/snippet}
  {#if !page}
    <div class="grid gap-2" data-drawer-no-drag>
      {#each pages as entry, i (entry)}
        <UiButton
          class="justify-between"
          id={'map-tool-' + String(i)}
          onclick={() => void choose(entry, 'map-tool-' + String(i))}
        >
          {entry}
          <span class="flex items-center gap-2 text-sm text-muted-foreground">
            {#if entry === 'Boat tracking' && boat.recording}Recording{:else if entry === 'Offline maps' && transfer}Downloading{/if}
            <Icon name="forward" size={18} />
          </span>
        </UiButton>
      {/each}
    </div>
  {:else if page === 'Pickup planner' && open}
    {#key planner.scope}
      <PickupPlanner draft={planner.draft} {rows} {fix} {launch} {now} />
    {/key}
  {:else if page === 'Boat tracking'}
    <div class="grid gap-3">
      {#if launch}
        {@const count = boat.track?.points.length}
        <Collapsible
          onOpenChange={() => {
            removing = false;
          }}
        >
          <CollapsibleTrigger type="button" class={summary}>
            <span class="font-semibold">Launch</span>
            {#if fix}<span class="tabular-nums"
                >{miles(distanceFt(fix, launch))}</span
              >{/if}
            <span class="ml-auto text-sm text-muted-foreground"
              >{count} {count === 1 ? 'position' : 'positions'}</span
            >
            {@render arrow()}
          </CollapsibleTrigger>
          <CollapsiblePanel class="grid gap-2 text-sm text-muted-foreground">
            <p class="tabular-nums">{coords(launch.lat, launch.lon)}</p>
            {#if scope.startedAt === null}<p>Saved with next solo trip</p>{/if}
            {#if !boat.recording && !removing}
              <UiButton
                variant="destructive-ghost"
                disabled={boat.busy}
                onclick={() => {
                  removing = true;
                }}>Delete track</UiButton
              >
            {/if}
          </CollapsiblePanel>
        </Collapsible>
      {:else}
        <p class="text-sm text-muted-foreground">
          Device only · Keep Krab visible
        </p>
      {/if}
      {#if boat.issue}<p role="alert">{boat.issue}</p>{/if}
      {#if !stable}<p role="status">Waiting for GPS</p>{/if}
      {#if boat.recording}
        <UiButton
          variant="primary"
          onclick={() => {
            boat.pause();
          }}>Pause tracking</UiButton
        >
      {:else if removing}
        <UiButton
          variant="destructive"
          onclick={() => {
            removing = false;
            boat.clear();
          }}>Delete recorded track</UiButton
        >
        <UiButton
          onclick={() => {
            removing = false;
          }}>Cancel</UiButton
        >
      {:else}
        <UiButton
          variant="primary"
          disabled={!stable || boat.busy}
          onclick={() => {
            boat.start(fix);
          }}>{launch ? 'Resume tracking' : 'Start tracking'}</UiButton
        >
      {/if}
    </div>
  {:else if page === 'Offline maps'}
    <div class="grid gap-3">
      {#if issue}<p role="alert">{issue}</p>{/if}
      {#if transfer}
        <p role="status">Downloading {received} tiles</p>
        <UiButton
          onclick={() => {
            transfer?.abort();
          }}>Cancel download</UiButton
        >
      {:else}
        {#key saved?.savedAt}
          <Collapsible
            onOpenChange={() => {
              removing = false;
            }}
          >
            <CollapsibleTrigger type="button" class={summary}>
              <span class="font-semibold"
                >{saved ? 'Saved area' : 'Current view'}</span
              >
              <span class="ml-auto text-sm text-muted-foreground tabular-nums">
                {#if saved}{size(saved.bytes)}{:else if area}{width(area)}{/if}
              </span>
              {@render arrow()}
            </CollapsibleTrigger>
            <CollapsiblePanel class="grid gap-2 text-sm text-muted-foreground">
              {#if saved}
                {@const bounds = coastBounds(saved.clip)}
                <div class="tabular-nums">
                  <p>
                    {width(saved.clip)} · {new Date(
                      saved.savedAt
                    ).toLocaleDateString()}
                  </p>
                  <p>SW {coords(bounds[1], bounds[0])}</p>
                  <p>NE {coords(bounds[3], bounds[2])}</p>
                </div>
              {/if}
              <p>Coastlines and roads without labels</p>
              <p>Device may remove stored maps</p>
              {#if removing}
                <UiButton variant="destructive" onclick={() => void remove()}
                  >Delete saved map</UiButton
                >
                <UiButton
                  onclick={() => {
                    removing = false;
                  }}>Cancel</UiButton
                >
              {:else}
                {#if area}
                  <p>
                    {saved
                      ? width(area)
                      : String(coastTiles(area).length) + ' tiles'} · max 45 MB
                  </p>
                  {#if saved}
                    <UiButton disabled={!loaded} onclick={() => void download()}
                      >Replace with current view</UiButton
                    >
                  {/if}
                {:else if saved}
                  <p>Zoom in before downloading</p>
                {/if}
                {#if saved}
                  <UiButton
                    variant="destructive-ghost"
                    onclick={() => {
                      removing = true;
                    }}>Delete map</UiButton
                  >
                {/if}
              {/if}
            </CollapsiblePanel>
          </Collapsible>
        {/key}
        {#if saved}
          <UiButton
            variant="primary"
            onclick={() => {
              oncoast(saved);
              onclose();
            }}>Show saved map</UiButton
          >
        {:else if area}
          <UiButton
            variant="primary"
            disabled={!loaded}
            onclick={() => void download()}>Download area</UiButton
          >
        {:else}
          <p>Zoom in before downloading</p>
        {/if}
      {/if}
    </div>
  {/if}
</Sheet>

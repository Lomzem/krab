<script lang="ts">
  import Proximity from './Proximity.svelte';
  import { Button } from '@ui-sdk/svelte/button';
  import { arrowDeg, BearingArrow } from '#lib/features/compass/index.js';
  import type { CompassState } from '#lib/features/compass/index.js';
  import {
    roughness,
    type ActiveGear,
    type Availability,
    type GearRow
  } from '#lib/features/trip/index.js';
  import type { LocationOff as WatchFailure } from '#lib/features/location/index.js';
  import { FOCUS, FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import { elementRef } from '#lib/shared/element-ref.js';
  import Icon from '#lib/shared/Icon.svelte';
  import GearIcon from './GearIcon.svelte';

  type LocationOff = WatchFailure | 'skipped';

  let {
    screen,
    status,
    loaded = true,
    gear,
    selected,
    onclear,
    compass,
    onopen,
    off,
    onsteps,
    onretry
  }: {
    screen: 'map' | 'gear';
    status: Availability | null;
    loaded?: boolean;
    gear: ActiveGear | null;
    selected: GearRow | null;
    onclear: () => void;
    compass: CompassState;
    onopen: (dropId: string, opener: HTMLElement) => void;
    off: LocationOff | null;
    onsteps: (opener: HTMLElement) => void;
    onretry: () => void;
  } = $props();

  const OFF_TITLES: Record<LocationOff, string> = {
    skipped: 'Location is off',
    denied: 'Location is off',
    dismissed: 'Location is off',
    unavailable: 'Position unavailable',
    timeout: 'Location timed out',
    unsupported: 'Location unavailable'
  };

  const OFF_BUTTON = `inline-flex min-h-11 flex-none touch-manipulation items-center gap-1 rounded-control border border-border bg-secondary px-3 text-sm font-semibold text-foreground ${FOCUS} ${PRESS} active:bg-muted`;

  const LINE_1 = 'text-control leading-snug font-semibold text-foreground';
  const LINE_2 = 'flex items-center gap-1.5 text-sm text-muted-foreground';
  const count = $derived.by(() => {
    if (!loaded) return null;
    return gear?.counts.inWater ?? 'Nothing in the water';
  });
  const rough = $derived(status?.kind === 'ready' && roughness(status.fix));
  const target = $derived(selected ?? gear?.nearest);
  const label = $derived(selected ? 'Selected' : 'Nearest');
  const direction = $derived(
    status?.kind === 'ready' ? (target?.direction ?? null) : null
  );
  let targetButton: HTMLButtonElement | undefined;
  let pressedDropId: string | null = null;

  $effect(() => {
    if (!target) pressedDropId = null;
  });
</script>

{#snippet roughLine()}
  <span class={LINE_2}>
    <span class="size-2 flex-none rounded-full bg-warning" aria-hidden="true"
    ></span>
    Rough position
  </span>
{/snippet}

{#snippet locationOff(reason: LocationOff)}
  <section
    class="flex min-h-14 w-full items-center gap-2.5 py-1 pr-2 pl-4"
    aria-labelledby="location-off-title"
  >
    <Icon name="location-off" size={20} class="flex-none text-warning" />
    <h2 id="location-off-title" class="min-w-0 flex-1 {LINE_1}">
      {OFF_TITLES[reason]}
    </h2>
    {#if reason === 'denied'}
      <Button
        class={OFF_BUTTON}
        aria-haspopup="dialog"
        onclick={(event) => {
          if (event.currentTarget instanceof HTMLElement)
            onsteps(event.currentTarget);
        }}
      >
        <span>Show steps</span>
        <Icon name="forward" size={16} class="text-muted-foreground" />
      </Button>
    {:else if reason !== 'unsupported'}
      <Button class={OFF_BUTTON} onclick={onretry}
        >{reason === 'unavailable' || reason === 'timeout'
          ? 'Retry'
          : 'Turn on'}</Button
      >
    {/if}
  </section>
{/snippet}

{#snippet targetRow(shown: GearRow)}
  <Button
    {@attach elementRef<HTMLButtonElement>((node) => {
      targetButton = node;
    })}
    class="@container flex min-h-14 min-w-0 flex-1 touch-manipulation flex-wrap items-center gap-x-2.5 py-1 pr-2.5 pl-3 text-left {FOCUS_INSET} {PRESS} hover:bg-secondary/60 active:bg-muted"
    onpointerdown={() => {
      pressedDropId = shown.drop.id;
    }}
    onpointercancel={() => {
      pressedDropId = null;
    }}
    onclick={(event) => {
      const dropId =
        event.detail > 0 && pressedDropId ? pressedDropId : shown.drop.id;
      pressedDropId = null;
      if (event.currentTarget instanceof HTMLElement)
        onopen(dropId, event.currentTarget);
    }}
  >
    <span
      class="flex h-8 flex-none items-center border-l-3 border-action pl-2 text-action @max-[17rem]:hidden"
    >
      <GearIcon kind={shown.gear.kind} size={20} />
    </span>
    <span class="flex min-w-0 flex-1 flex-col @max-[13rem]:basis-full">
      <span class="flex min-w-0 items-baseline gap-1.5 {LINE_1}">
        <span class="sr-only">{label} gear: </span>
        <span class={selected ? '[overflow-wrap:anywhere]' : 'truncate'}
          >{shown.name}</span
        >
        {#if shown.drop.label}
          <span
            class="truncate text-sm font-normal text-muted-foreground @max-[20rem]:hidden"
            aria-hidden="true">· {shown.drop.label}</span
          >
        {/if}
      </span>
      {#if rough}
        {#if selected}<span class={LINE_2} aria-hidden="true">Selected</span
          >{/if}
        {@render roughLine()}
      {:else}
        <span class="{LINE_2} whitespace-nowrap">
          <span aria-hidden="true">{label}</span>
          <span class="font-medium text-muted-foreground tabular-nums"
            ><span class="@max-[20rem]:hidden" aria-hidden="true"
              >· {shown.timeInWater.short}</span
            ><span class="sr-only"
              >, in the water for {shown.timeInWater.spoken}</span
            ></span
          >
        </span>
      {/if}
    </span>
    {#if direction?.bearingDeg === null}
      <span class="sr-only">, </span>
      <Proximity {direction} />
    {:else if direction}
      <span class="flex flex-wrap items-center gap-1.5">
        <span
          class="text-title font-semibold text-foreground tabular-nums @max-[13rem]:text-control"
          ><span aria-hidden="true"
            >{direction.distance} {direction.pointShort}</span
          ><span class="sr-only"
            >, {direction.distanceSpoken} {direction.point}</span
          >{#if compass.kind !== 'usable'}<span
              class="block text-right text-xs font-medium text-muted-foreground"
              >North up</span
            >{/if}</span
        >
        <span class="size-5.5 flex-none text-foreground @max-[7rem]:hidden">
          <BearingArrow degrees={arrowDeg(direction.bearingDeg, compass)} />
        </span>
      </span>
    {/if}
    <Icon
      name="forward"
      size={16}
      class="flex-none text-muted-foreground @max-[17rem]:hidden"
    />
  </Button>
  {#if selected}
    <Button
      aria-label="Back to nearest"
      class="mr-1 flex size-11 flex-none touch-manipulation items-center justify-center rounded-control text-foreground {FOCUS_INSET} {PRESS} active:bg-muted"
      onclick={() => {
        onclear();
        targetButton?.focus();
      }}
    >
      <Icon name="close" />
    </Button>
  {/if}
{/snippet}

{#if off}
  {#if selected && screen === 'map'}
    <div class="flex w-full min-w-0 flex-col">
      {@render locationOff(off)}
      <div class="flex min-w-0 items-center border-t border-border">
        {@render targetRow(selected)}
      </div>
    </div>
  {:else}
    {@render locationOff(off)}
  {/if}
{:else if screen === 'map'}
  {#if target && (direction || selected)}
    {@render targetRow(target)}
  {:else}
    <p class="flex min-h-14 w-full flex-col justify-center px-4 py-1">
      {#if count}
        <span class="text-base font-medium text-muted-foreground">{count}</span>
      {/if}
      {#if rough}
        {@render roughLine()}
      {/if}
    </p>
  {/if}
{/if}

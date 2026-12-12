<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { arrowDeg, BearingArrow } from '#lib/features/compass/index.js';
  import type { CompassState } from '#lib/features/compass/index.js';
  import {
    roughness,
    type ActiveGear,
    type Availability,
    type GearRow
  } from '#lib/features/trip/index.js';
  import { FOCUS, FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import GearIcon from './GearIcon.svelte';

  let {
    screen,
    status,
    loaded = true,
    gear,
    nearest,
    compass,
    onopen,
    onsteps
  }: {
    screen: 'map' | 'gear';
    status: Availability | null;
    loaded?: boolean;
    gear: ActiveGear | null;
    nearest: GearRow | null;
    compass: CompassState;
    onopen: (dropId: string, opener: HTMLElement) => void;
    onsteps: (opener: HTMLElement) => void;
  } = $props();

  const LINE_1 = 'text-control leading-snug font-semibold text-foreground';
  const LINE_2 = 'flex items-center gap-1.5 text-sm text-muted-foreground';
  const count = $derived.by(() => {
    if (!loaded) return null;
    return gear?.counts.inWater ?? 'Nothing in the water';
  });
  const rough = $derived(status?.kind === 'ready' && roughness(status.fix));
  const direction = $derived(
    status?.kind === 'ready' ? (nearest?.direction ?? null) : null
  );
  let pressedDropId: string | null = null;

  $effect(() => {
    if (!nearest) pressedDropId = null;
  });
</script>

{#snippet roughLine()}
  <span class={LINE_2}>
    <span class="size-2 flex-none rounded-full bg-warning" aria-hidden="true"
    ></span>
    Rough position
  </span>
{/snippet}

{#snippet findingSpinner()}
  <span
    class="size-3.5 flex-none animate-spin rounded-full border-2 border-primary-ink border-t-transparent motion-reduce:animate-none"
    aria-hidden="true"
  ></span>
{/snippet}

{#if status?.kind === 'denied'}
  <section
    class="flex min-h-14 w-full items-center gap-2.5 py-1 pr-2 pl-4"
    aria-labelledby="location-off-title"
  >
    <Icon name="location-off" size={20} class="flex-none text-warning" />
    <h2 id="location-off-title" class="min-w-0 flex-1 {LINE_1}">
      Location is off
    </h2>
    <Button
      class="inline-flex min-h-11 flex-none touch-manipulation items-center gap-1 rounded-control border border-border bg-secondary px-3 text-sm font-semibold text-foreground {FOCUS} {PRESS} active:bg-muted"
      aria-haspopup="dialog"
      onclick={(event) => {
        if (event.currentTarget instanceof HTMLElement)
          onsteps(event.currentTarget);
      }}
    >
      <span>Show steps</span>
      <Icon name="forward" size={16} class="text-muted-foreground" />
    </Button>
  </section>
{:else if screen === 'gear'}
  {#if status?.kind === 'finding'}
    <p
      class="flex min-h-14 w-full items-center gap-2 px-4 py-1 text-sm text-muted-foreground"
    >
      {@render findingSpinner()}
      Finding position
    </p>
  {/if}
{:else if status?.kind === 'finding'}
  <p class="flex min-h-14 w-full flex-col justify-center px-4 py-1">
    {#if count}
      <span class={LINE_1}>{count}</span>
    {/if}
    <span class={LINE_2}>
      {@render findingSpinner()}
      Finding position
    </span>
  </p>
{:else if nearest && direction}
  <Button
    class="@container flex min-h-14 w-full touch-manipulation items-center gap-2.5 py-1 pr-2.5 pl-3 text-left {FOCUS_INSET} {PRESS} hover:bg-secondary/60 active:bg-muted"
    onpointerdown={() => {
      pressedDropId = nearest.drop.id;
    }}
    onpointercancel={() => {
      pressedDropId = null;
    }}
    onclick={(event) => {
      const target =
        event.detail > 0 && pressedDropId ? pressedDropId : nearest.drop.id;
      pressedDropId = null;
      if (event.currentTarget instanceof HTMLElement)
        onopen(target, event.currentTarget);
    }}
  >
    <span
      class="flex h-8 flex-none items-center border-l-3 border-action pl-2 text-action"
    >
      <GearIcon kind={nearest.gear.kind} size={20} />
    </span>
    <span class="flex min-w-0 flex-1 flex-col">
      <span class="flex min-w-0 items-baseline gap-1.5 {LINE_1}">
        <span class="sr-only">Nearest gear: </span>
        <span class="truncate">{nearest.name}</span>
        {#if nearest.drop.label}
          <span
            class="truncate text-sm font-normal text-muted-foreground @max-[20rem]:hidden"
            aria-hidden="true">· {nearest.drop.label}</span
          >
        {/if}
      </span>
      {#if rough}
        {@render roughLine()}
      {:else}
        <span class="{LINE_2} whitespace-nowrap">
          <span aria-hidden="true">Nearest</span>
          <span class="font-medium text-muted-foreground tabular-nums"
            ><span class="@max-[20rem]:hidden" aria-hidden="true"
              >· {nearest.timeInWater.short}</span
            ><span class="sr-only"
              >, in the water for {nearest.timeInWater.spoken}</span
            ></span
          >
        </span>
      {/if}
    </span>
    {#if direction.atGear}
      <span
        class="flex-none text-title font-bold whitespace-nowrap text-primary-ink"
        ><span class="sr-only">, </span>At gear</span
      >
    {:else}
      <span class="flex flex-none items-center gap-1.5">
        <span
          class="text-title font-bold whitespace-nowrap text-foreground tabular-nums"
          ><span aria-hidden="true"
            >{direction.distance} {direction.pointShort}</span
          ><span class="sr-only"
            >, {direction.distanceSpoken} {direction.point}</span
          ></span
        >
        <span class="size-5.5 flex-none text-foreground">
          <BearingArrow degrees={arrowDeg(direction.bearingDeg, compass)} />
        </span>
      </span>
    {/if}
    <Icon name="forward" size={16} class="flex-none text-muted-foreground" />
  </Button>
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

<script lang="ts">
  import Proximity from './Proximity.svelte';
  import {
    CompassArrow,
    type CompassState
  } from '#lib/features/compass/index.js';
  import type { Direction } from '#lib/features/trip/index.js';

  let {
    direction,
    supported,
    compass,
    ontoggle
  }: {
    direction: Direction;
    supported: boolean;
    compass: CompassState;
    ontoggle: () => void;
  } = $props();
</script>

{#if direction.bearingDeg === null}
  <Proximity {direction} />
{:else}
  <CompassArrow
    bearingDeg={direction.bearingDeg}
    directionSpoken={`${direction.distanceSpoken} ${direction.point}`}
    {supported}
    {compass}
    {ontoggle}
  >
    {#snippet beside()}
      <span
        class="text-right text-title font-semibold whitespace-nowrap tabular-nums"
      >
        {direction.distance}
        <span class="text-base font-medium text-muted-foreground"
          >{direction.pointShort}</span
        >
      </span>
    {/snippet}
  </CompassArrow>
{/if}

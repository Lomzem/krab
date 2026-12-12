<script lang="ts">
  import {
    CompassArrow,
    type CompassState
  } from '#lib/features/compass/index.js';
  import type { Direction } from '#lib/features/trip/index.js';

  let {
    direction,
    compass,
    ontoggle
  }: {
    direction: Direction;
    compass: CompassState;
    ontoggle: () => void;
  } = $props();
</script>

{#if direction.atGear}
  <p class="text-title font-semibold whitespace-nowrap">At gear</p>
{:else}
  <CompassArrow
    bearingDeg={direction.bearingDeg}
    directionSpoken={`${direction.distanceSpoken} ${direction.point}`}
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

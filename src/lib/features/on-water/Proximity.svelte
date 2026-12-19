<script lang="ts">
  import type { Direction } from '#lib/features/trip/index.js';

  let { direction }: { direction: Extract<Direction, { bearingDeg: null }> } =
    $props();
</script>

<span class="grid text-right text-foreground">
  {#if direction.distance}
    <strong class="text-title font-semibold tabular-nums" aria-hidden="true"
      >{direction.distance}</strong
    >
    <span class="sr-only">{direction.distanceSpoken}, </span>
  {/if}
  <span class="text-sm font-semibold">{direction.proximity}</span>
</span>

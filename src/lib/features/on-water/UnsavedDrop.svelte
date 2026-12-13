<script lang="ts">
  import type { UnsavedDrop } from './on-water.svelte';

  let { capture }: { capture: UnsavedDrop } = $props();
</script>

<div class="rounded-control bg-secondary px-3 py-2 [overflow-wrap:anywhere]">
  <p class="font-semibold">{capture.name}</p>
  <p class="tabular-nums">
    {new Date(capture.tapAt).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit'
    })}
  </p>
  <p>{capture.hasPosition ? 'Position captured' : 'No position'}</p>
  {#if capture.setup}<p>{capture.setup}</p>{/if}
</div>

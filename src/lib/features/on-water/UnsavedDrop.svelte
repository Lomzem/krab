<script lang="ts">
  import { coordinatesText, KIND_NAMES } from '#lib/features/trip/index.js';
  import type { UnsavedDrop, UnsavedProblem } from './on-water.svelte';

  const NO_POSITION = {
    denied: 'No position · location blocked',
    'no-fix': 'No position · no GPS fix',
    skipped: 'No position · location skipped'
  } as const;

  const PROBLEMS: Record<UnsavedProblem, string> = {
    'trip-changed': "Can't save, trip changed",
    'shared-ended': "Can't save, shared trip ended",
    'shared-active': "Can't save during shared trip",
    'cannot-drop-again': "Can't drop this gear again"
  };

  let { capture, labelId }: { capture: UnsavedDrop; labelId?: string } =
    $props();

  const kind = $derived(
    capture.kind && !capture.name.startsWith(KIND_NAMES[capture.kind])
      ? `${KIND_NAMES[capture.kind]} · `
      : ''
  );
  const position = $derived(
    capture.where.position && coordinatesText(capture.where.position)
  );
</script>

<div class="rounded-control bg-secondary px-3 py-2 [overflow-wrap:anywhere]">
  <div id={labelId}>
    <p class="font-semibold">{capture.name}</p>
    <p class="tabular-nums">
      {kind}{new Date(capture.tapAt).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit'
      })}
    </p>
  </div>
  {#if position}
    <p class="tabular-nums">
      <span aria-hidden="true">{position.short}</span>
      <span class="sr-only">{position.spoken}</span>
    </p>
  {:else if capture.where.noPosition}
    <p>{NO_POSITION[capture.where.noPosition]}</p>
  {/if}
  {#if capture.setup}<p>{capture.setup}</p>{/if}
  {#if capture.problem}<p class="font-semibold">
      {PROBLEMS[capture.problem]}
    </p>{/if}
</div>

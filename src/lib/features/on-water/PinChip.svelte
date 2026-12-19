<script module lang="ts">
  import type { Layer } from './pin-chip';

  export const PIN_TONES: Record<Layer, string> = {
    'in-water':
      'border-solid border-map-stone bg-map-gear font-bold text-action-foreground',
    collected:
      'border-dashed border-map-evergreen bg-map-stone font-semibold text-map-evergreen',
    past: 'border-dotted border-map-muted bg-map-stone font-semibold text-map-muted'
  };
</script>

<script lang="ts">
  import { PIN_FOCUS } from '#lib/shared/control-states.js';
  import DayMarker from './DayMarker.svelte';
  import GearIcon from './GearIcon.svelte';
  import {
    CHIP_METRICS,
    MARK_SIZE,
    ROUGH_WIDTH,
    nameWidth,
    SELECTED_RING,
    type ChipFace
  } from './pin-chip';
  import UncollectedMark from './UncollectedMark.svelte';

  let {
    face,
    ring = true,
    joined = false,
    selected = false
  }: {
    face: ChipFace;
    ring?: boolean;
    joined?: boolean;
    selected?: boolean;
  } = $props();

  const PAD: Record<Layer, string> = {
    'in-water': 'p-1',
    collected: 'py-0.5 pr-1 pl-0.5',
    past: 'py-0.5 pr-1 pl-0.5'
  };

  const metrics = $derived(CHIP_METRICS[face.layer]);
</script>

<span
  class={[
    'relative inline-flex items-center gap-0.5 rounded-md border-2 text-sm leading-none whitespace-nowrap tabular-nums',
    PIN_TONES[face.layer],
    face.mark === null ? 'p-0.5' : PAD[face.layer],
    joined ? 'rounded-r-none' : 'shadow-sm',
    selected && SELECTED_RING,
    ring && PIN_FOCUS
  ]}
>
  <GearIcon kind={face.kind} size={metrics.icon} />
  {#if face.rough}
    <span
      aria-hidden="true"
      class="shrink-0 text-center font-bold"
      style:width={`${String(ROUGH_WIDTH)}px`}>≈</span
    >
  {/if}
  {#if typeof face.mark === 'string'}
    <bdi class="truncate" style:max-width={`${String(nameWidth(face.mark))}px`}
      >{face.mark}</bdi
    >
  {:else}
    {face.mark ?? ''}
  {/if}
  {#if face.day}
    <DayMarker day={face.day} size={metrics.day} class="ml-1 gap-0.5" />
  {/if}
  {#if face.uncollected}
    <span class="absolute -top-2 -right-2 z-1">
      <UncollectedMark size={MARK_SIZE} />
    </span>
  {/if}
</span>

<script lang="ts">
  import { PIN_FOCUS } from '#lib/shared/control-states.js';
  import DayMarker from './DayMarker.svelte';
  import GearIcon from './GearIcon.svelte';
  import {
    CHIP_METRICS,
    MARK_SIZE,
    nameWidth,
    SELECTED_RING,
    type ChipFace,
    type Layer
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

  const LOOK: Record<Layer, string> = {
    'in-water':
      'border-solid border-map-paper bg-map-gear text-sm text-action-foreground shadow-md',
    collected:
      'border-dashed border-map-evergreen bg-map-stone text-sm text-map-evergreen outline-2 outline-map-paper',
    past: 'border-dotted border-map-muted bg-map-stone/85 text-sm text-map-muted'
  };
  const PAD: Record<Layer, string> = {
    'in-water': 'p-1',
    collected: 'py-0.5 pr-1 pl-0.5',
    past: 'py-0.5 pr-1 pl-0.5'
  };

  const metrics = $derived(CHIP_METRICS[face.layer]);
</script>

<span
  class={[
    'relative inline-flex items-center gap-0.5 rounded-md border-2 leading-none font-semibold whitespace-nowrap tabular-nums',
    LOOK[face.layer],
    face.mark === null ? 'p-0.5' : PAD[face.layer],
    joined && 'rounded-r-none',
    selected && SELECTED_RING,
    ring && PIN_FOCUS
  ]}
>
  <GearIcon kind={face.kind} size={metrics.icon} />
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

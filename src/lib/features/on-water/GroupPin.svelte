<script lang="ts">
  import { PIN_FOCUS } from '#lib/shared/control-states.js';
  import type { GroupChip } from './gear-here';
  import PinChip from './PinChip.svelte';
  import { MARK_SIZE, SELECTED_RING, type Layer } from './pin-chip';
  import UncollectedMark from './UncollectedMark.svelte';

  let {
    chip,
    selected = false
  }: {
    chip: GroupChip;
    selected?: boolean;
  } = $props();

  const SEGMENT: Record<Layer, string> = {
    'in-water':
      'border-solid border-map-paper bg-map-ink text-map-paper shadow-md',
    collected:
      'border-dashed border-map-evergreen bg-map-stone text-map-evergreen',
    past: 'border-dotted border-map-muted bg-map-stone/85 text-map-muted'
  };
</script>

<span class="relative grid place-items-center">
  <span class="invisible" aria-hidden="true">
    <PinChip face={chip.face} ring={false} />
  </span>
  <span
    class={[
      `absolute top-0 left-0 inline-flex rounded-md ${PIN_FOCUS}`,
      selected && SELECTED_RING
    ]}
  >
    <PinChip face={chip.face} ring={false} joined />
    <span
      class={[
        'inline-flex items-center rounded-r-md border-2 border-l-0 px-1 text-sm leading-none font-semibold whitespace-nowrap tabular-nums',
        SEGMENT[chip.others]
      ]}>+{chip.more}</span
    >
    {#if chip.uncollected}
      <span class="absolute -top-2 -right-2 z-1">
        <UncollectedMark size={MARK_SIZE} />
      </span>
    {/if}
  </span>
</span>

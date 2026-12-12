<script lang="ts">
  import { PIN_FOCUS } from '#lib/shared/control-states.js';
  import type { GroupChip } from './gear-here';
  import PinChip, { PIN_TONES } from './PinChip.svelte';
  import { MARK_SIZE, SELECTED_RING } from './pin-chip';
  import UncollectedMark from './UncollectedMark.svelte';

  let {
    chip,
    selected = false
  }: {
    chip: GroupChip;
    selected?: boolean;
  } = $props();
</script>

<span class="relative grid place-items-center">
  <span class="invisible" aria-hidden="true">
    <PinChip face={chip.face} ring={false} />
  </span>
  <span
    class={[
      `absolute top-0 left-0 inline-flex rounded-md shadow-sm ${PIN_FOCUS}`,
      selected && SELECTED_RING
    ]}
  >
    <PinChip face={chip.face} ring={false} joined />
    <span
      class={[
        'inline-flex items-center rounded-r-md border-2 border-l-0 px-1 text-sm leading-none whitespace-nowrap tabular-nums',
        PIN_TONES[chip.others]
      ]}>+{chip.more}</span
    >
    {#if chip.uncollected}
      <span class="absolute -top-2 -right-2 z-1">
        <UncollectedMark size={MARK_SIZE} />
      </span>
    {/if}
  </span>
</span>

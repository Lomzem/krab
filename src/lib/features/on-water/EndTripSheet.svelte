<script lang="ts">
  import { inWaterCount, type Trip } from '#lib/features/trip/index.js';
  import UncollectedMark from './UncollectedMark.svelte';
  import Confirm from './Confirm.svelte';
  import type { Notice } from './on-water.svelte';

  let {
    trip,
    open,
    busy,
    onend,
    onclose,
    returnFocus,
    notice
  }: {
    trip: Trip | null;
    open: boolean;
    busy: boolean;
    onend: () => void;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
    notice: Notice | null;
  } = $props();

  const uncollected = $derived(trip ? inWaterCount(trip) : 0);
</script>

<Confirm
  {open}
  title="End trip?"
  keep="Keep trip going"
  go="End trip"
  {busy}
  onkeep={onclose}
  ongo={onend}
  {returnFocus}
  {notice}
>
  {#if uncollected > 0}
    <p class="flex items-center gap-2 font-semibold tabular-nums">
      <UncollectedMark size={20} />{uncollected} still in the water
    </p>
  {/if}
  <p class="text-muted-foreground">Kept in Past trips</p>
</Confirm>

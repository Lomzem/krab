<script lang="ts">
  import type { GearRow } from '#lib/features/trip/index.js';
  import { Button } from '@ui-sdk/svelte/button';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import UncollectedMark from './UncollectedMark.svelte';
  import Confirm from './Confirm.svelte';
  import UnsavedDrop from './UnsavedDrop.svelte';
  import type { Notice, UnsavedDrop as Capture } from './on-water.svelte';

  let {
    uncollected,
    unsaved,
    open,
    busy,
    onend,
    onclose,
    returnFocus,
    notice
  }: {
    uncollected: readonly GearRow[];
    unsaved: readonly Capture[];
    open: boolean;
    busy: boolean;
    onend: (choice: 'keep' | 'discard') => void;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
    notice: Notice | null;
  } = $props();

  let expanded = $state(false);
  $effect(() => {
    if (!open) expanded = false;
  });
</script>

<Confirm
  {open}
  title="End trip?"
  keep="Keep trip going"
  go={unsaved.length ? 'Discard and end trip' : 'End trip'}
  {busy}
  onkeep={onclose}
  ongo={() => {
    onend(unsaved.length ? 'discard' : 'keep');
  }}
  {returnFocus}
  {notice}
>
  {#if unsaved.length}
    <p class="font-semibold">
      {unsaved.length} unsaved {unsaved.length === 1 ? 'drop' : 'drops'}
    </p>
    {#each unsaved as capture (capture.key)}
      <UnsavedDrop {capture} />
    {/each}
    <p>Ending discards unsaved drops</p>
    <p>Keep going to retry</p>
  {/if}
  {#if uncollected.length}
    <div class="border-y border-border py-2.5">
      <Button
        class={[
          'inline-flex min-h-11 max-w-full touch-manipulation flex-wrap items-center gap-2 rounded-control py-2 text-base font-medium [overflow-wrap:anywhere]',
          FOCUS,
          PRESS
        ]}
        aria-expanded={expanded}
        onclick={() => {
          expanded = !expanded;
        }}
      >
        <UncollectedMark size={20} />{uncollected.length} uncollected
        <span class="underline underline-offset-4"
          >{expanded ? 'Hide names' : 'Show names'}</span
        >
      </Button>
      {#if expanded}
        <ul
          class="max-h-36 list-inside list-disc overflow-y-auto overscroll-contain [overflow-wrap:anywhere]"
        >
          {#each uncollected as row (row.drop.id)}
            <li>{row.name}</li>
          {/each}
        </ul>
      {/if}
    </div>
    <p class="text-muted-foreground">No collection in Past trips</p>
  {:else}
    <p class="text-muted-foreground">Kept in Past trips</p>
  {/if}
</Confirm>

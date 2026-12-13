<script lang="ts">
  import type { GearRow } from '#lib/features/trip/index.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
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
    <UiButton
      size="compact"
      class="max-w-full flex-wrap [overflow-wrap:anywhere]"
      aria-expanded={expanded}
      onclick={() => {
        expanded = !expanded;
      }}
    >
      <UncollectedMark size={20} />{uncollected.length} uncollected
      <span class="underline underline-offset-4"
        >{expanded ? 'Hide names' : 'Show names'}</span
      >
    </UiButton>
    {#if expanded}
      <ul class="list-inside list-disc [overflow-wrap:anywhere]">
        {#each uncollected as row (row.drop.id)}
          <li>{row.name}</li>
        {/each}
      </ul>
    {/if}
    <p class="text-muted-foreground">No collection in Past trips</p>
  {:else}
    <p class="text-muted-foreground">Kept in Past trips</p>
  {/if}
</Confirm>

<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { FOCUS, FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import { KIND_NAMES } from '#lib/features/trip/index.js';
  import GearIcon from './GearIcon.svelte';
  import type { GearBoard } from './roster.svelte';
  import Sheet from './Sheet.svelte';

  let {
    board,
    onselect
  }: {
    board: GearBoard;
    onselect: (code: string) => void;
  } = $props();

  let open = $state(false);
  let opener: HTMLElement | null = null;
</script>

<Button
  aria-haspopup="dialog"
  class="flex min-h-11 min-w-11 flex-none touch-manipulation items-center justify-center gap-1 rounded-control border border-border bg-secondary px-2 text-base font-semibold text-foreground active:bg-muted @max-[13rem]:flex-col @max-[13rem]:gap-0 @max-[13rem]:px-0 @max-[13rem]:text-sm {FOCUS} {PRESS}"
  onclick={(event) => {
    if (event.currentTarget instanceof HTMLElement)
      opener = event.currentTarget;
    open = true;
  }}
>
  <span aria-hidden="true">All</span>
  <span aria-hidden="true">{board.available.length}</span><span class="sr-only"
    >All gear, {board.available.length} to drop</span
  >
</Button>

<Sheet
  {open}
  onclose={() => {
    open = false;
  }}
  returnFocus={() => opener}
>
  {#snippet title()}Choose gear{/snippet}
  <ul
    class="grid grid-cols-[repeat(auto-fit,minmax(min(8rem,100%),1fr))] gap-1.5"
  >
    {#each board.available as slot (slot.item.code)}
      {@const { code, kind } = slot.item}
      {@const selected = board.selected?.code === code}
      <li class={code.length > 14 ? 'col-span-full' : ''}>
        <Button
          aria-current={selected || undefined}
          class={[
            'flex h-full min-h-14 w-full touch-manipulation flex-col items-start justify-center gap-0.5 rounded-control border px-2.5 py-1.5 text-left [overflow-wrap:anywhere] active:brightness-95',
            selected
              ? 'border-primary-ink bg-accent text-accent-foreground'
              : 'border-border bg-card text-foreground',
            FOCUS_INSET,
            PRESS
          ]}
          onclick={() => {
            onselect(code);
            open = false;
          }}
        >
          <span
            class="flex w-full items-center gap-1.5 text-base leading-tight font-semibold"
          >
            <bdi class="min-w-0 flex-1">{code}</bdi>
            {#if selected}<Icon name="check" size={16} />{/if}
          </span>
          <span class="flex items-center gap-1 text-sm leading-tight">
            <GearIcon {kind} size={14} />
            <span class="sr-only">{KIND_NAMES[kind]}</span>
            {#if slot.state === 'ready'}
              <span class="font-semibold text-primary-ink">Ready</span>
            {:else}
              <span class="text-muted-foreground">Available</span>
            {/if}
          </span>
          {#if slot.state === 'ready' && slot.summary}
            <span class="text-sm leading-tight">{slot.summary}</span>
          {/if}
        </Button>
      </li>
    {/each}
  </ul>
</Sheet>

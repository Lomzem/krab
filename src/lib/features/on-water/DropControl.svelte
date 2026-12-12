<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import type { Attachment } from 'svelte/attachments';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { FOCUS, FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { KIND_NAMES, KINDS, type Kind } from '#lib/features/trip/index.js';
  import { KIND_CHOICE } from './controls';
  import { doublePressGuard } from './double-press';
  import GearIcon from './GearIcon.svelte';
  import type { GearBoard } from './roster.svelte';

  let {
    kind = $bindable('pot'),
    board,
    attachButton,
    attachPrepare,
    denied,
    finding = false,
    busy = false,
    ondrop,
    onprepare,
    onselect,
    onopengear
  }: {
    kind?: Kind;
    board: GearBoard;
    attachButton: Attachment<HTMLButtonElement>;
    attachPrepare: Attachment<HTMLButtonElement>;
    denied: boolean;
    finding?: boolean;
    busy?: boolean;
    ondrop: () => void;
    onprepare: () => void;
    onselect: (code: string) => void;
    onopengear: () => void;
  } = $props();

  const selected = $derived(board.selected);
  const name = $derived(selected?.code ?? KIND_NAMES[kind].toLowerCase());
  const presses = doublePressGuard();

  $effect(() => () => {
    presses.stop();
  });

  const revealSelection = (node: HTMLElement) => {
    const strip = node.parentElement;
    if (!strip) return;
    const layout = new ResizeObserver(() => {
      const item = node.getBoundingClientRect();
      const view = strip.getBoundingClientRect();
      if (item.left < view.left) strip.scrollLeft += item.left - view.left;
      else if (item.right > view.right)
        strip.scrollLeft += item.right - view.right;
    });
    layout.observe(strip);
    for (const option of strip.children) layout.observe(option);
    return () => {
      layout.disconnect();
    };
  };
</script>

{#if board.allInWater}
  <div
    class="flex min-h-16 items-center justify-between gap-3 pl-1 compact:min-h-14"
  >
    <p
      class="flex min-w-0 items-center gap-2 border-l-3 border-action pl-2.5 text-control font-semibold text-foreground"
    >
      <span class="truncate">All gear in water</span>
    </p>
    <UiButton
      attach={attachButton}
      variant="outline"
      size="compact"
      class="flex-none px-3.5"
      onclick={onopengear}
    >
      <span>Gear</span>
      <Icon name="forward" size={16} class="text-muted-foreground" />
    </UiButton>
  </div>
{:else}
  <div
    class={[
      '@container',
      selected && 'flex flex-col gap-2 compact:flex-row compact:items-stretch'
    ]}
  >
    {#if selected}
      <RadioGroup
        aria-label="Gear to drop"
        name="drop-gear"
        class="flex gap-1.5 overflow-x-auto pb-0.5 compact:min-w-0 compact:flex-1 compact:items-center compact:pb-0"
        value={selected.code}
        onValueChange={(next: string | null) => {
          if (next) onselect(next);
        }}
      >
        {#each board.available as { item, state } (item.code)}
          {@const itemReady = state === 'ready'}
          <Radio
            {@attach selected.code === item.code ? revealSelection : undefined}
            value={item.code}
            aria-label={itemReady ? `${item.code}, ready` : item.code}
            class={[
              'relative flex min-h-11 max-w-44 min-w-11 flex-none cursor-pointer touch-manipulation items-center gap-1.5 rounded-control border px-3 text-base font-semibold whitespace-nowrap data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-checked:focus-visible:outline-primary-foreground',
              FOCUS_INSET,
              itemReady
                ? 'border-primary-ink bg-accent text-accent-foreground'
                : 'border-border bg-secondary text-foreground'
            ]}
          >
            <GearIcon kind={item.kind} size={16} />
            <span class="truncate">{item.code}</span>
            {#if itemReady}
              <span
                class="size-2 flex-none rounded-full bg-action"
                aria-hidden="true"
              ></span>
            {/if}
          </Radio>
        {/each}
      </RadioGroup>
    {/if}
    <div
      class={[
        'flex flex-wrap items-stretch gap-2',
        selected && 'compact:flex-none compact:flex-nowrap'
      ]}
    >
      {#if !selected}
        <RadioGroup
          aria-label="Gear to drop"
          name="drop-kind"
          class="flex min-h-16 grow gap-1 rounded-xl bg-muted p-1 ring-1 ring-border/80 ring-inset compact:min-h-14"
          bind:value={() => kind, (next) => (kind = next as Kind)}
        >
          {#each KINDS as option (option)}
            <Radio
              value={option}
              class="{KIND_CHOICE} min-h-14 min-w-11 flex-1 rounded-lg px-2 text-base whitespace-nowrap compact:min-h-12 {FOCUS_INSET} data-checked:focus-visible:outline-primary-foreground"
            >
              {KIND_NAMES[option]}
            </Radio>
          {/each}
        </RadioGroup>
      {/if}
      <Button
        {@attach attachPrepare}
        aria-label={board.prepared ? 'Next drop ready' : 'Next drop'}
        class={[
          'relative flex min-h-16 w-14 flex-none touch-manipulation flex-col items-center justify-center gap-0.5 rounded-xl border px-1.5 text-center text-xs leading-none font-semibold @max-[21rem]:w-13 compact:min-h-14',
          FOCUS,
          PRESS,
          board.prepared
            ? 'border-primary-ink bg-accent text-accent-foreground active:brightness-95'
            : 'border-border bg-secondary text-foreground active:bg-muted'
        ]}
        onclick={onprepare}
      >
        <Icon name="prepare" size={16} />
        <span aria-hidden="true">Next<br />drop</span>
        {#if board.prepared}
          <span
            class="absolute top-1.5 right-1.5 size-2 rounded-full bg-action ring-2 ring-accent"
            aria-hidden="true"
          ></span>
        {/if}
      </Button>
      <Button
        {@attach attachButton}
        aria-disabled={busy || undefined}
        class={[
          'flex min-h-16 min-w-0 grow-999 touch-manipulation flex-col items-center justify-center rounded-xl bg-action px-3 py-1.5 text-title leading-tight font-bold text-action-foreground shadow-xs active:brightness-95 aria-disabled:opacity-60 @max-[21rem]:px-2 compact:min-h-14 compact:py-1',
          FOCUS,
          PRESS,
          selected
            ? 'basis-36 compact:max-w-[min(14rem,50vw)] compact:grow-0 compact:basis-auto compact:px-4'
            : 'basis-28'
        ]}
        onpointerdown={presses.note}
        onkeydown={presses.forget}
        onclick={() => {
          if (selected && !busy) presses.absorb();
          ondrop();
        }}
      >
        <span class="flex max-w-full items-center gap-2">
          <span class="flex-none @max-[21rem]:hidden"
            ><GearIcon kind={selected?.kind ?? kind} size={22} /></span
          >
          <span class="line-clamp-2 [overflow-wrap:anywhere]">Drop {name}</span>
        </span>
        {#if denied}
          <span class="text-sm font-medium @max-[21rem]:text-xs"
            >without position</span
          >
        {:else if finding}
          <span class="text-sm font-medium @max-[21rem]:text-xs"
            >Finding position</span
          >
        {/if}
      </Button>
    </div>
  </div>
{/if}

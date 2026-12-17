<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import type { Attachment } from 'svelte/attachments';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import {
    ScrollArea,
    ScrollAreaContent,
    ScrollAreaScrollbar,
    ScrollAreaThumb,
    ScrollAreaViewport
  } from '@ui-sdk/svelte/scroll-area';
  import { FOCUS, FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { KIND_NAMES, KINDS, type Kind } from '#lib/features/trip/index.js';
  import { KIND_CHOICE } from './controls';
  import { doublePressGuard } from './double-press';
  import DropChoices from './DropChoices.svelte';
  import { gearMarks } from './pin-chip';
  import GearIcon from './GearIcon.svelte';
  import type { GearBoard, RosterGear } from './roster.svelte';

  let {
    kind = $bindable('pot'),
    board,
    attachButton,
    attachPrepare,
    denied,
    finding = false,
    busy = false,
    pending = false,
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
    pending?: boolean;
    ondrop: () => void;
    onprepare: () => void;
    onselect: (code: string) => boolean;
    onopengear: () => void;
  } = $props();

  const selected = $derived(board.selected);
  const summary = $derived(board.summary);
  const name = $derived(selected?.code ?? KIND_NAMES[kind].toLowerCase());
  const marks = $derived(
    gearMarks(
      board.slots.map(({ item }) => item.code),
      'strip'
    )
  );
  const presses = doublePressGuard();
  let pressed: RosterGear | Kind | null = null;
  let feedback = $state('');

  const select = (code: string) => {
    feedback = onselect(code) ? '' : 'Selected for this session only';
  };

  $effect(() => () => {
    presses.stop();
  });

  const revealSelection = (node: HTMLElement) => {
    const strip = node.closest<HTMLElement>(
      '[data-slot="scroll-area-viewport"]'
    );
    const group = node.parentElement;
    if (!strip || !group) return;
    const layout = new ResizeObserver(() => {
      const box = strip.getBoundingClientRect();
      const item = node.getBoundingClientRect();
      if (item.left < box.left) strip.scrollLeft += item.left - box.left;
      else if (item.right > box.right)
        strip.scrollLeft += item.right - box.right;
    });
    layout.observe(strip);
    for (const option of group.children) layout.observe(option);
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
  {#if feedback}
    <p role="alert" class="pb-1 text-sm font-semibold text-foreground">
      {feedback}
    </p>
  {/if}
  <div class={['@container', selected && 'flex flex-wrap gap-x-1 gap-y-2']}>
    {#if selected}
      <div
        class="flex w-full min-w-0 items-center gap-1.5 @max-[13rem]:flex-1 @max-[13rem]:gap-0 compact:flex-1"
      >
        <ScrollArea type="auto" class="-mb-1.5 min-w-0 flex-1 pb-1.5">
          <ScrollAreaViewport class="gear-strip-viewport w-full">
            <ScrollAreaContent>
              <RadioGroup
                aria-label="Gear to drop"
                name="drop-gear"
                class="flex w-max min-w-full items-center gap-1.5"
                value={selected.code}
                onValueChange={(next: string | null) => {
                  if (next) select(next);
                }}
              >
                {#each board.available as { item, state } (item.code)}
                  {@const itemReady = state === 'ready'}
                  <Radio
                    {@attach selected.code === item.code
                      ? revealSelection
                      : undefined}
                    value={item.code}
                    class={[
                      'relative flex min-h-11 max-w-[min(11rem,100%)] min-w-11 flex-none cursor-pointer touch-manipulation items-center gap-1.5 rounded-control border px-3 text-base font-semibold whitespace-nowrap data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-checked:focus-visible:outline-primary-foreground @max-[13rem]:px-0.5 @max-[13rem]:text-sm',
                      FOCUS_INSET,
                      itemReady
                        ? 'border-primary-ink bg-accent text-accent-foreground'
                        : 'border-border bg-secondary text-foreground'
                    ]}
                  >
                    <span class="contents @max-[13rem]:hidden"
                      ><GearIcon kind={item.kind} size={16} /></span
                    >
                    <bdi
                      aria-hidden="true"
                      class="truncate @max-[13rem]:[overflow-wrap:anywhere] @max-[13rem]:whitespace-normal"
                      >{marks.get(item.code)}</bdi
                    ><span class="sr-only"
                      >{itemReady ? `${item.code}, ready` : item.code}</span
                    >
                    {#if itemReady}
                      <span
                        class="size-2 flex-none rounded-full bg-action @max-[13rem]:absolute @max-[13rem]:top-0 @max-[13rem]:right-0"
                        aria-hidden="true"
                      ></span>
                    {/if}
                  </Radio>
                {/each}
              </RadioGroup>
            </ScrollAreaContent>
          </ScrollAreaViewport>
          <ScrollAreaScrollbar
            orientation="horizontal"
            class="h-0.75 rounded-full bg-border/60 opacity-0 transition-opacity duration-80 data-visible:opacity-100 motion-reduce:transition-none"
          >
            <ScrollAreaThumb
              class="h-full rounded-full bg-input data-dragging:bg-foreground"
            />
          </ScrollAreaScrollbar>
        </ScrollArea>
        {#if board.available.length > 4}
          <DropChoices {board} onselect={select} />
        {/if}
      </div>
    {/if}
    <div
      class={[
        'flex flex-wrap items-stretch gap-2',
        selected &&
          'w-full @max-[13rem]:contents compact:w-auto compact:flex-nowrap'
      ]}
    >
      {#if !selected}
        <RadioGroup
          aria-label="Gear to drop"
          name="drop-kind"
          class="flex min-h-16 grow gap-1 rounded-control bg-muted p-1 ring-1 ring-border/80 ring-inset compact:min-h-14"
          bind:value={() => kind, (next) => (kind = next as Kind)}
        >
          {#each KINDS as option (option)}
            <Radio
              value={option}
              class="{KIND_CHOICE} min-h-14 min-w-11 flex-1 rounded-tag px-2 text-base whitespace-nowrap compact:min-h-12 {FOCUS_INSET} data-checked:focus-visible:outline-primary-foreground"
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
          'relative flex min-h-16 w-14 flex-none touch-manipulation flex-col items-center justify-center gap-0.5 rounded-control border px-1.5 text-center text-xs leading-none font-semibold @max-[21rem]:w-13 @max-[13rem]:w-11 compact:min-h-14',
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
        aria-busy={pending || undefined}
        data-pending={pending || undefined}
        aria-describedby={summary ? 'drop-summary' : undefined}
        class={[
          'flex min-h-16 min-w-0 grow-999 touch-manipulation flex-col items-center justify-center rounded-control bg-action px-3 py-1.5 text-title leading-tight font-semibold text-action-foreground active:brightness-95 aria-disabled:opacity-60 data-pending:cursor-progress data-pending:opacity-100 motion-safe:data-pending:animate-pulse @max-[21rem]:px-2 compact:min-h-14 compact:py-1',
          FOCUS,
          PRESS,
          selected
            ? 'basis-36 @max-[21rem]:text-control compact:max-w-[min(20rem,50vw)] compact:grow-0 compact:basis-auto compact:text-control'
            : 'basis-28'
        ]}
        onpointerdown={(event) => {
          pressed = selected ?? kind;
          presses.note(event);
        }}
        onpointercancel={() => {
          pressed = null;
          presses.forget();
        }}
        onkeydown={presses.forget}
        onclick={(event) => {
          if (event.detail > 0 && pressed !== (selected ?? kind)) {
            feedback = 'Gear changed, Drop canceled';
            return;
          }
          feedback = '';
          if (selected && !busy) presses.absorb();
          ondrop();
        }}
      >
        <span class="flex max-w-full items-center gap-2">
          <span class="flex-none @max-[21rem]:hidden"
            ><GearIcon kind={selected?.kind ?? kind} size={22} /></span
          >
          <span class="[overflow-wrap:anywhere]">Drop {name}</span>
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
        {#if summary}
          <span
            id="drop-summary"
            aria-hidden="true"
            class={[
              'max-w-full text-sm font-medium [overflow-wrap:anywhere]',
              denied || finding
                ? 'sr-only'
                : 'line-clamp-2 compact:line-clamp-1'
            ]}>{summary}</span
          >
        {/if}
      </Button>
    </div>
  </div>
{/if}

<style>
  :global(.gear-strip-viewport) {
    --scroll-area-overflow-x-start: inherit;
    --scroll-area-overflow-x-end: inherit;
    --fade-start: min(1rem, var(--scroll-area-overflow-x-start, 0px));
    --fade-end: min(1rem, var(--scroll-area-overflow-x-end, 0px));
    mask-image: linear-gradient(
      to right,
      transparent,
      var(--color-foreground) var(--fade-start),
      var(--color-foreground) calc(100% - var(--fade-end)),
      transparent
    );
    -webkit-mask-image: linear-gradient(
      to right,
      transparent,
      var(--color-foreground) var(--fade-start),
      var(--color-foreground) calc(100% - var(--fade-end)),
      transparent
    );
  }

  :global(.gear-strip-viewport)::-webkit-scrollbar {
    display: none;
  }
</style>

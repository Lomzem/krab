<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import type { Snippet } from 'svelte';
  import {
    KIND_NAMES,
    type Drop,
    type Kind
  } from '#lib/features/trip/index.js';
  import { FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import GearIcon from './GearIcon.svelte';
  import { setupSummary } from './next-drop-prep';

  let {
    kind,
    name,
    state: gearState,
    drop,
    prepared,
    soak,
    children,
    trailing,
    action,
    directionUnavailable = false,
    next = false,
    onopen
  }: {
    kind: Kind;
    name: string;
    state:
      | 'in-water'
      | 'ready'
      | 'available'
      | 'aboard'
      | 'collected'
      | 'uncollected';
    drop?: Drop;
    prepared?: string;
    soak?: number;
    children: Snippet;
    trailing?: Snippet;
    action?: Snippet;
    directionUnavailable?: boolean;
    next?: boolean;
    onopen: (opener: HTMLElement) => void;
  } = $props();

  const positioned = $derived(
    gearState === 'in-water' && Boolean(drop?.position)
  );
  let directionHeight = $state(0);
  const summary = $derived(prepared ?? (drop ? setupSummary(drop) : ''));
  const marks = {
    'in-water': 'border-action text-action',
    ready: 'border-primary-ink text-primary-ink',
    available: 'border-transparent text-muted-foreground',
    aboard: 'border-transparent text-accent-foreground',
    collected: 'border-transparent text-primary-ink',
    uncollected: 'border-transparent text-muted-foreground'
  };
</script>

<li class="@container flex min-w-0 items-center">
  <Button
    class="flex min-h-15 min-w-0 flex-1 touch-manipulation items-center gap-x-2 gap-y-1 px-2 py-2 text-left [overflow-wrap:anywhere] hover:bg-muted active:bg-secondary @max-[16rem]:flex-wrap @sm:px-3 {positioned
      ? '@container flex-wrap @max-[20rem]:gap-x-1 @max-[20rem]:pr-1'
      : ''} {FOCUS_INSET} {PRESS}"
    data-drop={drop?.id}
    data-roster-code={drop ? undefined : name}
    aria-description={next
      ? `${KIND_NAMES[kind]}, next drop`
      : KIND_NAMES[kind]}
    aria-haspopup="dialog"
    onclick={(event) => {
      if (event.currentTarget instanceof HTMLElement)
        onopen(event.currentTarget);
    }}
  >
    <span
      class="flex min-w-0 flex-1 items-center gap-2 @max-[16rem]:basis-full @sm:gap-3"
    >
      <span
        class="grid h-9 flex-none place-items-center border-l-3 pl-1 @max-[13rem]:hidden {marks[
          gearState
        ]}"
      >
        <GearIcon {kind} size={20} />
      </span>
      <span class="min-w-0 flex-1 text-sm text-muted-foreground tabular-nums">
        <span class="block text-control font-semibold text-foreground">
          <span class="whitespace-pre-wrap">{name}</span>
          {#if next}
            <span
              aria-hidden="true"
              class="inline-block rounded-tag bg-accent px-1.5 align-middle text-xs font-semibold tracking-normal text-accent-foreground"
              >Next</span
            >
          {/if}
          {#if soak}
            <span
              class="text-sm font-medium tracking-normal text-muted-foreground"
              >Soak {soak}</span
            >
          {/if}
        </span>
        <span class="hidden @max-[13rem]:block" aria-hidden="true"
          >{KIND_NAMES[kind]}</span
        >
        {#if drop?.label}
          <span class="block text-foreground">{drop.label}</span>
        {/if}
        {@render children()}
        {#if summary}
          <span class="block">{prepared ? 'Next · ' : ''}{summary}</span>
        {/if}
      </span>
    </span>
    <span
      class="ml-auto flex max-w-full items-center gap-1 text-sm font-medium text-muted-foreground"
    >
      {#if positioned}
        <span
          class="flex min-h-11 w-28 min-w-0 items-center justify-end"
          bind:clientHeight={directionHeight}
          style:min-height={directionUnavailable && directionHeight
            ? `${String(directionHeight)}px`
            : undefined}
        >
          {@render trailing?.()}
        </span>
      {:else}
        {@render trailing?.()}
      {/if}
      {#if drop}
        <Icon
          name="forward"
          size={16}
          class={positioned ? '@max-[20rem]:hidden' : ''}
        />
      {/if}
    </span>
  </Button>
  {@render action?.()}
</li>

<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import type { Snippet } from 'svelte';
  import type { Drop, Kind } from '#lib/features/trip/index.js';
  import { FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import GearIcon from './GearIcon.svelte';

  let {
    kind,
    name,
    state,
    drop,
    soak,
    children,
    trailing,
    onopen
  }: {
    kind: Kind;
    name: string;
    state: 'in-water' | 'ready' | 'available' | 'collected' | 'uncollected';
    drop?: Drop;
    soak?: number;
    children: Snippet;
    trailing?: Snippet;
    onopen: (opener: HTMLElement) => void;
  } = $props();

  const marks = {
    'in-water': 'border-action text-action',
    ready: 'border-primary-ink text-primary-ink',
    available: 'border-transparent text-muted-foreground',
    collected: 'border-transparent text-primary-ink',
    uncollected: 'border-transparent text-muted-foreground'
  };
</script>

<li class="@container">
  <Button
    class="flex min-h-17 w-full touch-manipulation items-center gap-x-2 gap-y-1 px-3 py-3 text-left [overflow-wrap:anywhere] hover:bg-muted active:bg-secondary @max-[16rem]:flex-wrap @sm:gap-x-3 @sm:px-4 {FOCUS_INSET} {PRESS}"
    data-drop={drop?.id}
    data-roster-code={drop ? undefined : name}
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
        class="grid h-9 flex-none place-items-center border-l-3 pl-2 {marks[
          state
        ]}"
      >
        <GearIcon {kind} size={22} />
      </span>
      <span class="min-w-0 flex-1 text-sm text-muted-foreground tabular-nums">
        <span
          class="block text-control font-bold tracking-tight text-foreground"
        >
          {name}
          {#if soak}
            <span
              class="text-sm font-medium tracking-normal text-muted-foreground"
              >Soak {soak}</span
            >
          {/if}
        </span>
        {#if drop?.label}
          <span class="line-clamp-2 text-foreground">{drop.label}</span>
        {/if}
        {@render children()}
        {#if drop && (drop.bait || drop.depthFt !== null)}
          <span class="line-clamp-2">
            {#if drop.depthFt !== null}{drop.depthFt} ft{/if}{#if drop.bait && drop.depthFt !== null}&nbsp;·&nbsp;{/if}{drop.bait}
          </span>
        {/if}
      </span>
    </span>
    <span
      class="ml-auto flex max-w-full items-center gap-1 text-sm font-medium text-muted-foreground"
    >
      {@render trailing?.()}
      <Icon name="forward" size={16} />
    </span>
  </Button>
</li>

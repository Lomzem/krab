<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import { gearCodeKey } from '#lib/features/trip/index.js';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import { spokenDetails, type HereItem } from './gear-here';
  import GearIcon from './GearIcon.svelte';
  import type { Layer } from './pin-chip';
  import Sheet from './Sheet.svelte';
  import UncollectedMark from './UncollectedMark.svelte';

  const LOOK: Record<Layer, string> = {
    'in-water': 'border-solid border-border bg-card text-action',
    collected:
      'border-dashed border-map-evergreen bg-map-stone text-map-evergreen',
    past: 'border-dotted border-map-muted bg-map-stone text-map-muted'
  };

  let {
    items,
    apart,
    onpick,
    onclose,
    returnFocus
  }: {
    items: HereItem[];
    apart: boolean;
    onpick: (id: string) => void;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
  } = $props();

  const searchable = $derived(items.length >= 10);
  let search = $state('');
  const query = $derived(gearCodeKey(search));
  const matches = $derived(
    query
      ? items.filter(
          ({ name, label }) =>
            gearCodeKey(name).includes(query) ||
            gearCodeKey(label).includes(query)
        )
      : items
  );

  $effect(() => {
    if (!searchable) search = '';
  });
</script>

<Sheet open={items.length > 0} {onclose} {returnFocus}>
  {#snippet title()}{items.length} gear {apart
      ? 'in this area'
      : 'here'}{/snippet}

  {#if searchable}
    <UiInput
      class="mb-3 block"
      aria-label="Search gear"
      placeholder="Search by name or label"
      bind:value={search}
      autocomplete="off"
    />
  {/if}

  <ul class="overflow-hidden rounded-panel border border-border bg-card">
    {#each matches as item (item.id)}
      {@const details = spokenDetails(item)}
      {@const summary = item.rough
        ? `${item.summary}, rough, within about ${item.rough.short}`
        : item.summary}
      <li class="border-b border-border last:border-b-0">
        <Button
          class="flex min-h-16 w-full touch-manipulation items-center gap-3 px-3 py-2.5 text-left {FOCUS_INSET} {PRESS} active:bg-muted"
          aria-label={[item.name, item.label, summary]
            .filter(Boolean)
            .join(', ')}
          aria-description={details !== summary ? details : undefined}
          onclick={() => {
            onpick(item.id);
          }}
        >
          <span
            class={[
              'relative grid size-10 flex-none place-items-center rounded-control border-2',
              LOOK[item.layer]
            ]}
          >
            <GearIcon kind={item.kind} size={20} />
            {#if item.uncollected}
              <span class="absolute -top-2 -right-2">
                <UncollectedMark size={14} />
              </span>
            {/if}
          </span>
          <span class="min-w-0 flex-1">
            <span
              dir="auto"
              class="block text-control leading-snug font-semibold [overflow-wrap:anywhere]"
              >{item.name}</span
            >
            {#if item.label}
              <span
                class="line-clamp-2 block text-sm leading-snug [overflow-wrap:anywhere] text-foreground"
                >{item.label}</span
              >
            {/if}
            <span
              class="block text-sm leading-snug [overflow-wrap:anywhere] text-muted-foreground"
              >{summary}</span
            >
          </span>
          <Icon name="forward" size={16} class="text-muted-foreground" />
        </Button>
      </li>
    {:else}
      <li class="p-3 text-base text-muted-foreground">
        <p role="status">No matching gear</p>
      </li>
    {/each}
  </ul>
</Sheet>

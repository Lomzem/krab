<script lang="ts">
  import { Checkbox } from '@ui-sdk/svelte/checkbox';
  import {
    Collapsible,
    CollapsiblePanel,
    CollapsibleTrigger
  } from '@ui-sdk/svelte/collapsible';
  import { FOCUS, FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import type { RosterGear } from './roster.svelte';

  let {
    choices,
    selected = $bindable([])
  }: {
    choices: readonly RosterGear[];
    selected?: readonly RosterGear[];
  } = $props();

  let expanded = $state(false);
  const all = $derived(choices.every((item) => selected.includes(item)));
  const toggle = (item: RosterGear, checked: boolean) => {
    selected = checked
      ? [...selected, item]
      : selected.filter((entry) => entry !== item);
  };
</script>

{#snippet choice(item: RosterGear)}
  <div
    class="relative flex min-h-11 min-w-0 touch-manipulation items-center gap-2 rounded-control bg-secondary px-3 py-2 text-base font-medium has-data-checked:bg-accent has-data-checked:text-accent-foreground"
  >
    <Checkbox
      class="peer absolute inset-0 size-full cursor-pointer rounded-control {FOCUS_INSET}"
      aria-label={item.code}
      bind:checked={
        () => selected.includes(item),
        (checked) => {
          toggle(item, checked === true);
        }
      }
    />
    <span
      class="pointer-events-none flex size-5 shrink-0 items-center justify-center rounded-tag border-2 border-input bg-card text-transparent peer-data-checked:border-primary peer-data-checked:bg-primary peer-data-checked:text-primary-foreground"
      aria-hidden="true"><Icon name="check" size={16} /></span
    >
    <span class="pointer-events-none [overflow-wrap:anywhere]">{item.code}</span
    >
  </div>
{/snippet}

{#if choices.length === 1}
  <fieldset class="flex min-w-0 flex-wrap items-center justify-between gap-2">
    <legend class="sr-only">Also prepare</legend>
    <span class="text-base font-semibold" aria-hidden="true">Also prepare</span>
    {@render choice(choices[0])}
  </fieldset>
{:else}
  <Collapsible bind:open={expanded} class="grid min-w-0 gap-2">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <CollapsibleTrigger
        type="button"
        class="flex min-h-11 flex-1 touch-manipulation items-center gap-2 rounded-control text-left text-base font-semibold text-primary-ink {FOCUS} {PRESS}"
      >
        Also prepare
        <Icon
          name="forward"
          size={18}
          class={expanded ? 'rotate-90' : undefined}
        />
      </CollapsibleTrigger>
      <UiButton
        type="button"
        size="compact"
        onclick={() => (selected = all ? [] : choices)}
      >
        {all ? 'Clear all' : 'Select all'}
        {choices.length}
      </UiButton>
    </div>
    <CollapsiblePanel class="min-w-0">
      <fieldset class="flex min-w-0 flex-wrap gap-2">
        <legend class="sr-only">Also prepare</legend>
        {#each choices as item (item)}
          {@render choice(item)}
        {/each}
      </fieldset>
    </CollapsiblePanel>
  </Collapsible>
{/if}

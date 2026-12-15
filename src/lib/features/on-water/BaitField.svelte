<script lang="ts">
  import { untrack } from 'svelte';
  import { Button } from '@ui-sdk/svelte/button';
  import {
    Command,
    CommandInput,
    CommandItem,
    CommandList,
    CommandStatus
  } from '@ui-sdk/svelte/command';
  import Icon from '#lib/shared/Icon.svelte';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import { TEXT_FIELD } from '#lib/shared/ui/field.js';
  import { baitMatches, type BaitChoice } from './setup-options';

  let {
    bait = $bindable(''),
    choices,
    idPrefix,
    session = 0,
    onescape
  }: {
    bait?: string;
    choices: readonly BaitChoice[];
    idPrefix: string;
    session?: number;
    onescape: () => void;
  } = $props();

  const inputId = $derived(`${idPrefix}-bait`);
  let filtering = $state(false);
  let highlighted = $state<string | null>(null);
  const suggestions = $derived(baitMatches(choices, bait, filtering));

  $effect.pre(() => {
    if (session === 0) return;
    untrack(() => {
      filtering = false;
      highlighted = null;
    });
  });

  const choose = (label: string) => {
    highlighted = null;
    filtering = false;
    bait = label;
  };

  const fieldKey = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && bait !== '') {
      event.stopPropagation();
      onescape();
    }
    if (event.key === 'Enter' && highlighted === null) event.stopPropagation();
  };
</script>

<div class="grid min-w-0 gap-1.5">
  <label id="{inputId}-label" class="text-sm font-semibold" for={inputId}
    >Bait</label
  >
  <Command
    class={[
      'grid min-w-0 content-start gap-2',
      choices.length > 2 && 'min-h-38'
    ]}
    filter={false}
    autoHighlight={false}
    bind:query={bait}
    bind:value={highlighted}
    onQueryChange={() => {
      filtering = true;
      highlighted = null;
    }}
  >
    <div class="relative flex min-w-0 items-center" onkeydowncapture={fieldKey}>
      <CommandInput
        id={inputId}
        class={[TEXT_FIELD, 'min-h-12 py-1 pr-12 text-control']}
        enterkeyhint="done"
        autocomplete="off"
      >
        {#snippet render({ props })}
          <input
            {...props}
            autocorrect="off"
            spellcheck={false}
            aria-expanded={suggestions.length > 0}
          />
        {/snippet}
      </CommandInput>
      {#if bait}
        <Button
          aria-label="Clear bait"
          class="absolute right-0.5 grid size-11 touch-manipulation place-items-center rounded-control text-muted-foreground active:bg-accent {FOCUS} {PRESS}"
          onclick={(event) => {
            choose('');
            if (event.detail === 0) document.getElementById(inputId)?.focus();
          }}
        >
          <Icon name="close" size={20} />
        </Button>
      {/if}
    </div>
    <CommandList
      aria-labelledby="{inputId}-label"
      onpointerdowncapture={(event) => {
        if (event.pointerType === 'touch') event.stopPropagation();
      }}
      hidden={suggestions.length === 0}
      class="grid max-h-24 auto-rows-max grid-cols-1 gap-2 overflow-y-auto @min-[17rem]:grid-cols-2"
    >
      {#each suggestions as suggestion (suggestion.key)}
        <CommandItem
          value={suggestion.key}
          class="min-h-11 min-w-0 cursor-pointer touch-manipulation rounded-control bg-muted px-2 text-left text-base leading-tight font-medium [overflow-wrap:anywhere] text-foreground select-none only:col-span-full active:bg-secondary data-highlighted:bg-accent data-highlighted:text-accent-foreground data-highlighted:outline-2 data-highlighted:-outline-offset-2 data-highlighted:outline-ring {PRESS}"
          onSelect={() => {
            choose(suggestion.label);
          }}
        >
          {#snippet render({ props })}
            <button {...props} type="button" tabindex="-1"
              >{suggestion.label}</button
            >
          {/snippet}
        </CommandItem>
      {/each}
    </CommandList>
    <CommandStatus class="sr-only">
      {#snippet children({ count })}
        {#if filtering}{count}
          {count === 1 ? 'suggestion' : 'suggestions'}{/if}
      {/snippet}
    </CommandStatus>
  </Command>
</div>

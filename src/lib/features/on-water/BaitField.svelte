<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '#lib/shared/Icon.svelte';
  import {
    Collapsible,
    CollapsiblePanel,
    CollapsibleTrigger
  } from '@ui-sdk/svelte/collapsible';
  import {
    Command,
    CommandInput,
    CommandItem,
    CommandList,
    CommandStatus
  } from '@ui-sdk/svelte/command';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import {
    baitChips,
    baitKey,
    baitMatches,
    chosenBait,
    type BaitChoice,
    type BaitSearch
  } from './bait-options';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import { elementRef } from '#lib/shared/element-ref.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { PROBLEM } from './controls';
  import SelectedCheck from './SelectedCheck.svelte';

  const ADD = ' add';

  let {
    bait = $bindable(''),
    search = $bindable({ query: '', refused: false }),
    choices,
    idPrefix,
    onescape
  }: {
    bait?: string;
    search?: BaitSearch;
    choices: readonly BaitChoice[];
    idPrefix: string;
    onescape: () => void;
  } = $props();

  let open = $state(false);
  let chipRow = $state<HTMLElement>();
  let highlighted = $state<string | null>(null);

  const own = $derived(baitKey(bait));
  const chips = $derived(baitChips(choices, bait));
  const checked = $derived(chips.some((chip) => chip.key === own) ? own : null);
  const typed = $derived(baitKey(search.query));
  const found = $derived(baitMatches(choices, search.query));
  const listed = $derived(found.add !== null || found.matches.length > 0);
  const problem = $derived(search.refused && typed !== '');
  const searchId = $derived(`${idPrefix}-bait-search`);
  const problemId = $derived(`${idPrefix}-bait-problem`);
  const legendId = $derived(`${idPrefix}-bait-legend`);
  const first = $derived(
    found.add === null ? (found.matches[0]?.key ?? null) : ADD
  );

  const ITEM =
    'flex min-h-12 cursor-pointer touch-manipulation items-center justify-between gap-2 rounded-control px-3 text-base break-words select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground';

  const fromKeyboard = (event: Event | undefined) =>
    event instanceof MouseEvent && event.detail === 0;

  const forget = () => {
    highlighted = null;
    search.query = '';
    search.refused = false;
  };

  const close = () => {
    open = false;
    forget();
  };

  const choose = (picked: string) => {
    bait = chosenBait(bait, picked);
    close();
  };

  const pick = (picked: string) => {
    choose(picked);
    void tick().then(() => {
      chipRow?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    });
  };

  const clear = () => {
    bait = '';
    close();
  };
</script>

<fieldset class="grid min-w-0 gap-2">
  <legend id={legendId} class="mb-2 text-sm font-medium text-muted-foreground"
    >Bait</legend
  >
  <Collapsible
    class={['grid gap-2', chips.length > 0 && 'grid-cols-2']}
    bind:open
    onOpenChange={(next, { event }) => {
      if (!next) forget();
      else if (fromKeyboard(event))
        void tick().then(() => document.getElementById(searchId)?.focus());
    }}
  >
    {#if chips.length > 0}
      <RadioGroup
        {@attach elementRef<HTMLElement>((element) => {
          chipRow = element;
        })}
        class="contents"
        aria-labelledby={legendId}
        bind:value={
          () => checked,
          (next) => {
            const chip = chips.find((each) => each.key === next);
            if (chip) choose(chip.label);
          }
        }
      >
        {#each chips as chip (chip.key)}
          <Radio
            value={chip.key}
            class="flex min-h-12 min-w-0 cursor-pointer touch-manipulation items-center justify-between gap-2 rounded-control border border-input bg-card py-2 pr-2 pl-3 text-left text-base font-medium [overflow-wrap:anywhere] data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground {FOCUS}"
            onclick={() => {
              choose(chip.label);
            }}
          >
            <span class="min-w-0">{chip.label}</span>
            <SelectedCheck shown={chip.key === own} />
          </Radio>
        {/each}
      </RadioGroup>
    {/if}
    <CollapsibleTrigger
      class={[
        `inline-flex min-h-12 touch-manipulation items-center justify-center gap-2 rounded-control border border-input px-2 text-base font-semibold text-primary-ink ${FOCUS} ${PRESS} active:bg-muted`,
        chips.length % 2 === 0 && 'col-span-full'
      ]}
      ><Icon name={open ? 'minus' : 'plus'} size={20} />{chips.length > 0
        ? 'Other bait'
        : 'Add bait'}</CollapsibleTrigger
    >
    <CollapsiblePanel class="col-span-full min-w-0">
      <div
        onkeydowncapture={(event) => {
          if (event.key === 'Escape' && search.query !== '') {
            event.stopPropagation();
            onescape();
          }
          if (
            event.key === 'Enter' &&
            highlighted === null &&
            !event.isComposing
          )
            event.stopPropagation();
        }}
      >
        <Command
          class="flex flex-col gap-2"
          filter={false}
          autoHighlight={false}
          bind:query={search.query}
          bind:value={highlighted}
          onQueryChange={() => {
            void tick().then(() => {
              highlighted = typed === '' ? null : first;
            });
          }}
        >
          <CommandStatus class="sr-only">
            {#snippet children({ count })}
              {#if typed !== ''}{count}
                {count === 1 ? 'result' : 'results'}{/if}
            {/snippet}
          </CommandStatus>
          <CommandList
            aria-labelledby={legendId}
            hidden={!listed}
            class="max-h-36 overflow-x-hidden overflow-y-auto overscroll-contain rounded-control border border-border bg-card"
          >
            {#if found.add !== null}
              {@const added = found.add}
              <CommandItem
                value={ADD}
                class={ITEM}
                onSelect={() => {
                  pick(added);
                }}
              >
                <span class="min-w-0"
                  >Add <strong class="font-semibold">{added}</strong></span
                >
                <SelectedCheck shown={false} />
              </CommandItem>
            {/if}
            {#each found.matches as match (match.key)}
              <CommandItem
                value={match.key}
                class={ITEM}
                onSelect={() => {
                  pick(match.label);
                }}
              >
                <span class="min-w-0">{match.label}</span>
                <SelectedCheck shown={match.key === own} />
              </CommandItem>
            {/each}
          </CommandList>
          {#if typed === '' && own !== ''}
            <UiButton variant="outline" class="self-start" onclick={clear}
              >Clear bait</UiButton
            >
          {/if}
          <div class="grid gap-2">
            <label
              class="text-sm font-medium text-muted-foreground"
              for={searchId}>Find or add bait</label
            >
            <CommandInput
              id={searchId}
              class="min-h-12 w-full rounded-control border border-input bg-card px-3 text-base text-foreground aria-invalid:border-2 aria-invalid:border-destructive {FOCUS}"
              enterkeyhint="done"
              aria-invalid={problem ? 'true' : undefined}
              aria-describedby={problem ? problemId : undefined}
            >
              {#snippet render({ props })}
                <input {...props} aria-expanded={listed} />
              {/snippet}
            </CommandInput>
          </div>
          {#if problem}
            <p id={problemId} class={PROBLEM}>Choose or add bait</p>
          {/if}
        </Command>
      </div>
    </CollapsiblePanel>
  </Collapsible>
</fieldset>

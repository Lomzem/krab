<script lang="ts">
  import { Checkbox } from '@ui-sdk/svelte/checkbox';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import Icon from '#lib/shared/Icon.svelte';
  import type { DaySelection } from '#lib/features/trip/index.js';
  import { FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import GearIcon from './GearIcon.svelte';
  import UncollectedMark from './UncollectedMark.svelte';
  import { DEFAULT_MAP_FILTER, type MapFilter } from './map-filter';
  import SelectedCheck from './SelectedCheck.svelte';
  import Sheet from './Sheet.svelte';

  const TITLE_ID = 'map-filter-title';
  const DAY_CHOICES: readonly { days: DaySelection; name: string }[] = [
    { days: 'today', name: 'Today' },
    { days: 'earlier', name: 'Earlier days' },
    { days: 'all', name: 'All' }
  ];

  let {
    open,
    filter = $bindable({ ...DEFAULT_MAP_FILTER }),
    multiDay,
    hasPast,
    onclose,
    returnFocus
  }: {
    open: boolean;
    filter?: MapFilter;
    multiDay: boolean;
    hasPast: boolean;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
  } = $props();

  const choiceClass =
    'relative flex min-h-14 touch-manipulation items-center gap-3 bg-secondary px-3.5 py-2 text-base font-medium text-foreground has-data-checked:bg-accent has-data-checked:text-accent-foreground';
  const overlayClass = `peer absolute inset-0 size-full cursor-pointer ${FOCUS_INSET}`;
  const dayChoiceClass = `relative flex min-h-12 cursor-pointer touch-manipulation items-center justify-center gap-1 rounded-tag px-2 text-center text-base font-medium text-muted-foreground data-checked:bg-primary data-checked:font-semibold data-checked:text-primary-foreground data-checked:focus-visible:outline-primary-foreground ${FOCUS_INSET} ${PRESS}`;
</script>

<Sheet {open} {onclose} {returnFocus}>
  {#snippet title()}Map filter{/snippet}

  <fieldset>
    <legend
      class="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase"
      >Also show</legend
    >
    <div
      class="divide-y divide-border overflow-hidden rounded-panel border border-border"
    >
      <div class={choiceClass}>
        <Checkbox
          class={overlayClass}
          bind:checked={
            () => filter.collected, (next) => (filter.collected = next === true)
          }
          aria-labelledby="{TITLE_ID}-collected"
        />
        <span
          class="pointer-events-none inline-flex items-center gap-0.5 rounded-md border-2 border-dashed border-map-evergreen bg-map-stone py-0.5 pr-1 pl-0.5 text-sm leading-none font-semibold text-map-evergreen"
          aria-hidden="true"><GearIcon kind="pot" size={14} />1</span
        >
        <span id="{TITLE_ID}-collected" class="pointer-events-none flex-1"
          >Collected gear</span
        >
        {@render check()}
      </div>
      {#if hasPast}
        <div class={choiceClass}>
          <Checkbox
            class={overlayClass}
            bind:checked={
              () => filter.past, (next) => (filter.past = next === true)
            }
            aria-labelledby="{TITLE_ID}-past"
          />
          <span
            class="pointer-events-none inline-flex items-center rounded-md border-2 border-dotted border-map-muted bg-map-stone p-0.5 text-map-muted"
            aria-hidden="true"><GearIcon kind="pot" size={14} /></span
          >
          <span class="pointer-events-none flex-1"
            ><span id="{TITLE_ID}-past">Past trips</span><span
              class="flex items-center gap-2 text-sm font-normal text-muted-foreground"
              aria-hidden="true"><UncollectedMark size={14} />Uncollected</span
            ></span
          >
          {@render check()}
        </div>
      {/if}
      <div class={choiceClass}>
        <Checkbox
          class={overlayClass}
          bind:checked={
            () => filter.timeInWater,
            (next) => (filter.timeInWater = next === true)
          }
          aria-labelledby="{TITLE_ID}-time"
        />
        <span
          class="pointer-events-none rounded-tag bg-map-stone px-1.5 py-0.5 text-xs leading-tight font-semibold text-map-ink tabular-nums outline-1 outline-border"
          aria-hidden="true">2 h 5 min</span
        >
        <span id="{TITLE_ID}-time" class="pointer-events-none flex-1"
          >Time in the water</span
        >
        {@render check()}
      </div>
    </div>
  </fieldset>

  {#if multiDay}
    <div class="mt-5">
      <p
        id="{TITLE_ID}-days"
        class="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase"
      >
        Days on this trip
      </p>
      <RadioGroup
        class="grid grid-cols-3 gap-1 rounded-control bg-muted p-1 ring-1 ring-border/80 ring-inset"
        aria-labelledby="{TITLE_ID}-days"
        name="map-filter-days"
        bind:value={
          () => filter.days, (next) => (filter.days = next as DaySelection)
        }
      >
        {#each DAY_CHOICES as choice (choice.days)}
          <Radio value={choice.days} class={dayChoiceClass}>
            {choice.name}
            <SelectedCheck shown={filter.days === choice.days} />
          </Radio>
        {/each}
      </RadioGroup>
    </div>
  {/if}

  {#snippet footer()}
    <UiButton variant="primary" class="flex-1" onclick={onclose}>Done</UiButton>
  {/snippet}
</Sheet>

{#snippet check()}
  <span
    class="pointer-events-none flex size-6 items-center justify-center rounded-tag border-2 border-input bg-card text-transparent peer-data-checked:border-primary peer-data-checked:bg-primary peer-data-checked:text-primary-foreground"
    aria-hidden="true"
  >
    <Icon name="check" size={16} />
  </span>
{/snippet}

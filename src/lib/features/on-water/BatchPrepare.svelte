<script lang="ts">
  import { tick } from 'svelte';
  import { KIND_NAMES, type ActiveGear } from '#lib/features/trip/index.js';
  import { FOCUS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { savedBait, type SetupChoices } from './setup-options';
  import Confirm from './Confirm.svelte';
  import { PROBLEM } from './controls';
  import DetailsFields from './DetailsFields.svelte';
  import { checkDetails, emptyDraft } from './details-draft';
  import { setupOf, type PrepSetup } from './next-drop-prep';
  import RepeatSetup from './RepeatSetup.svelte';
  import type { GearBoard, GearRoster, RosterGear } from './roster.svelte';
  import Sheet from './Sheet.svelte';

  let {
    roster,
    board,
    gear,
    suggestions,
    prior,
    onprepared
  }: {
    roster: GearRoster;
    board: GearBoard;
    gear: ActiveGear | null;
    suggestions: SetupChoices;
    prior: PrepSetup | null;
    onprepared: (setup: PrepSetup) => void;
  } = $props();

  let open = $state(false);
  let asking = $state(false);
  let heading = $state<HTMLSpanElement>();
  let opener: HTMLElement | null = null;
  let draft = $state(emptyDraft());
  let choices = $state.raw<readonly RosterGear[]>([]);
  let selected = $state.raw<readonly RosterGear[]>([]);
  let problem = $state('');
  let missingSetup = $state(false);
  const empty = $derived(!draft.bait.trim() && !draft.depth.trim());
  const all = $derived(selected.length === choices.length);
  const dirty = $derived(
    selected.length > 0 || draft.bait !== '' || draft.depth !== ''
  );
  const available = $derived(
    board.slots
      .filter((slot) => slot.state === 'available')
      .map((slot) => slot.item)
  );

  const start = (event: MouseEvent) => {
    if (event.currentTarget instanceof HTMLElement)
      opener = event.currentTarget;
    choices = available;
    selected = [];
    draft = emptyDraft();
    missingSetup = false;
    problem = '';
    open = true;
  };

  const leave = () => {
    if (dirty) asking = true;
    else open = false;
  };

  const toggle = (item: RosterGear) => {
    selected = selected.includes(item)
      ? selected.filter((other) => other !== item)
      : choices.filter((other) => other === item || selected.includes(other));
  };

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    if (!selected.length) return;
    problem = '';
    const checked = checkDetails(draft);
    if (!checked) {
      document.getElementById('batch-depth')?.focus();
      return;
    }
    const setup = setupOf({
      ...checked,
      bait: savedBait(draft.bait, '', suggestions.baits)
    });
    if (!setup) {
      missingSetup = true;
      document.getElementById('batch-depth')?.focus();
      return;
    }
    const outcome = roster.prepareMany(selected, setup, gear);
    if (outcome === 'stale') {
      choices = available;
      selected = selected.filter((item) => choices.includes(item));
      problem = 'Gear changed, review selection';
      return;
    }
    if (outcome === 'failed') {
      problem = "Couldn't save preparation";
      return;
    }
    onprepared(setup);
    open = false;
    await tick();
    if (!opener?.isConnected)
      document.querySelector<HTMLElement>('main h1')?.focus();
  };
</script>

<UiButton
  size="compact"
  variant="accent-outline"
  aria-haspopup="dialog"
  onclick={start}
>
  Prepare several
</UiButton>

<Sheet {open} onclose={leave} returnFocus={() => opener}>
  {#snippet title()}
    <span bind:this={heading} tabindex="-1" class="rounded-control {FOCUS}"
      >Prepare several</span
    >
  {/snippet}
  <form
    id="batch-form"
    class="grid gap-4"
    onsubmit={(event) => void save(event)}
    novalidate
  >
    <RepeatSetup bind:draft {prior} {heading} />
    <DetailsFields
      bind:draft
      {suggestions}
      idPrefix="batch"
      setupOnly
      onescape={leave}
    />
    <div class="grid min-w-0 gap-2">
      <div class="flex flex-wrap items-center justify-between gap-x-2">
        <span class="text-sm font-semibold tabular-nums"
          >{choices.length} available</span
        >
        <UiButton
          type="button"
          size="compact"
          onclick={() => {
            selected = all ? [] : choices;
          }}
        >
          {all ? 'Clear selection' : 'Select all available'}
        </UiButton>
      </div>
      <div class="flex flex-wrap gap-2">
        {#each choices as item (item.code)}
          {@const chosen = selected.includes(item)}
          <UiButton
            type="button"
            size="compact"
            variant={chosen ? 'accent-outline' : 'outline'}
            class="min-h-12 max-w-full min-w-[min(8rem,100%)] flex-auto justify-start gap-1.5 px-2 text-left [overflow-wrap:anywhere]"
            aria-description={KIND_NAMES[item.kind]}
            aria-pressed={chosen}
            onclick={() => {
              toggle(item);
            }}
          >
            <Icon name={chosen ? 'box-checked' : 'box'} size={20} />
            {item.code}
          </UiButton>
        {/each}
      </div>
    </div>
  </form>
  <Confirm
    open={asking}
    title="Unsaved changes"
    keep="Keep editing"
    go="Discard changes"
    onkeep={() => {
      asking = false;
    }}
    ongo={() => {
      asking = false;
      open = false;
    }}
    returnFocus={open ? () => heading : 'none'}
  />
  {#snippet footer()}
    {#if problem}
      <p role="alert" class="w-full {PROBLEM}">{problem}</p>
    {:else if empty && missingSetup}
      <p role="alert" class="w-full {PROBLEM}">Enter a depth or bait</p>
    {/if}
    <UiButton
      type="submit"
      form="batch-form"
      variant="primary"
      class="w-full"
      aria-live="polite"
      disabled={!selected.length}
    >
      {selected.length
        ? `Prepare ${String(selected.length)}`
        : 'Prepare selected'}
    </UiButton>
  {/snippet}
</Sheet>

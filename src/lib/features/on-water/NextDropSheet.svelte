<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { tick, untrack } from 'svelte';
  import { FOCUS } from '#lib/shared/control-states.js';
  import {
    KIND_NAMES,
    KINDS,
    type DropDetails,
    type Kind
  } from '#lib/features/trip/index.js';
  import { baitKey, type BaitChoice, type BaitSearch } from './bait-options';
  import Confirm from './Confirm.svelte';
  import { ACTION_BUTTON, QUIET_BUTTON } from './controls';
  import DetailsFields from './DetailsFields.svelte';
  import {
    checkDetails,
    draftOf,
    emptyDraft,
    type DetailsDraft
  } from './details-draft';
  import GearIcon from './GearIcon.svelte';
  import type { Notice } from './on-water.svelte';
  import SelectedCheck from './SelectedCheck.svelte';
  import Sheet from './Sheet.svelte';

  const FORM_ID = 'next-drop-form';
  const ID_PREFIX = 'next-drop';
  const FIELDS = ['label', 'bait', 'depth', 'notes'] as const;

  let {
    open,
    kind = $bindable('pot'),
    details,
    prepared,
    baits,
    onsave,
    onclear,
    onclose,
    returnFocus,
    notice
  }: {
    open: boolean;
    kind?: Kind;
    details: DropDetails;
    prepared: boolean;
    baits: readonly BaitChoice[];
    onsave: (details: DropDetails) => boolean;
    onclear: () => void;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
    notice: Notice | null;
  } = $props();

  let opened = $state.raw<DetailsDraft>(emptyDraft());
  let draft = $state<DetailsDraft>(emptyDraft());
  let baitSearch = $state<BaitSearch>({ query: '', refused: false });
  let asking = $state(false);
  let discarding = $state(false);
  let editingFocus: Element | null = null;

  $effect.pre(() => {
    if (!open) return;
    untrack(() => {
      opened = draftOf(details);
      draft = { ...opened };
      baitSearch = { query: '', refused: false };
      asking = false;
    });
  });

  const dirty = $derived(
    FIELDS.some((field) => draft[field] !== opened[field]) ||
      baitKey(baitSearch.query) !== ''
  );

  const leave = () => {
    if (asking) {
      asking = false;
      return;
    }
    if (!dirty) {
      onclose();
      return;
    }
    const active = document.activeElement;
    if (active?.closest('[role="dialog"]')) editingFocus = active;
    asking = true;
  };

  const editing = () =>
    editingFocus instanceof HTMLElement && editingFocus.isConnected
      ? editingFocus
      : null;

  const discard = async () => {
    if (discarding) return;
    discarding = true;
    await tick();
    discarding = false;
    asking = false;
    onclose();
  };

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    const checked = checkDetails(draft, baitSearch.query);
    if (checked.valid) {
      if (onsave(checked.details)) onclose();
      return;
    }
    if (checked.invalid.includes('bait')) baitSearch.refused = true;
    const first = checked.invalid[0] === 'bait' ? 'bait-search' : 'depth';
    await tick();
    document.getElementById(`${ID_PREFIX}-${first}`)?.focus();
  };

  const clear = () => {
    onclear();
    onclose();
  };
</script>

<Sheet
  {open}
  onclose={leave}
  onbackdrop={() => {
    if (!dirty && !asking) onclose();
  }}
  {returnFocus}
  {notice}
>
  {#snippet title()}Next drop{/snippet}

  <form id={FORM_ID} class="grid gap-4" onsubmit={save} novalidate>
    <div class="grid gap-2">
      <span
        id="{ID_PREFIX}-kind-label"
        class="text-sm font-medium text-muted-foreground">Gear</span
      >
      <RadioGroup
        class="grid grid-cols-2 gap-2"
        aria-labelledby="{ID_PREFIX}-kind-label"
        name="{ID_PREFIX}-kind"
        bind:value={() => kind, (next) => (kind = next as Kind)}
      >
        {#each KINDS as option (option)}
          <Radio
            value={option}
            class="flex min-h-12 cursor-pointer touch-manipulation items-center justify-center gap-2 rounded-control border border-input text-base font-medium data-checked:border-primary-ink data-checked:bg-accent data-checked:text-accent-foreground {FOCUS}"
          >
            <GearIcon kind={option} />
            {KIND_NAMES[option]}
            <SelectedCheck shown={kind === option} />
          </Radio>
        {/each}
      </RadioGroup>
    </div>
    <DetailsFields
      bind:draft
      bind:baitSearch
      {baits}
      idPrefix={ID_PREFIX}
      onescape={leave}
    />
  </form>

  <Confirm
    open={asking && !discarding}
    title="Unsaved changes"
    keep="Keep editing"
    go="Discard changes"
    onkeep={() => {
      asking = false;
    }}
    ongo={() => void discard()}
    returnFocus={open ? editing : 'none'}
  />

  {#snippet footer()}
    <Button type="submit" form={FORM_ID} class="flex-[1_1_7rem] {ACTION_BUTTON}"
      >Save</Button
    >
    {#if prepared}
      <Button class="grow {QUIET_BUTTON}" onclick={clear}>Clear</Button>
    {/if}
  {/snippet}
</Sheet>

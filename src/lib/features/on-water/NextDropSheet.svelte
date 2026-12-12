<script lang="ts">
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { tick, untrack } from 'svelte';
  import { FOCUS } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import {
    KIND_NAMES,
    KINDS,
    type DropDetails,
    type Kind
  } from '#lib/features/trip/index.js';
  import { baitKey, type BaitChoice, type BaitSearch } from './bait-options';
  import Confirm from './Confirm.svelte';
  import DetailsFields from './DetailsFields.svelte';
  import {
    checkDetails,
    draftOf,
    emptyDraft,
    type DetailsDraft
  } from './details-draft';
  import GearIcon from './GearIcon.svelte';
  import type { Notice } from './on-water.svelte';
  import type { RosterGear } from './roster.svelte';
  import Sheet from './Sheet.svelte';

  const FORM_ID = 'next-drop-form';
  const ID_PREFIX = 'next-drop';
  const ALL_FIELDS = ['label', 'bait', 'depth', 'notes'] as const;
  const CODED_FIELDS = ['bait', 'depth', 'notes'] as const;

  let {
    open,
    target = null,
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
    target?: RosterGear | null;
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

  const coded = $derived(target !== null);

  $effect.pre(() => {
    if (!open) return;
    untrack(() => {
      opened = draftOf(details);
      draft = { ...opened };
      baitSearch = { query: '', refused: false };
      asking = false;
    });
  });

  const dirty = $derived.by(() => {
    const fields = coded ? CODED_FIELDS : ALL_FIELDS;
    return (
      fields.some((field) => draft[field] !== opened[field]) ||
      baitKey(baitSearch.query) !== ''
    );
  });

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
    const toCheck = coded ? { ...draft, label: '' } : draft;
    const checked = checkDetails(toCheck, baitSearch.query);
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

{#snippet kindPicker()}
  <div class="grid gap-2">
    <span
      id="{ID_PREFIX}-kind-label"
      class="text-sm font-medium text-muted-foreground">Gear</span
    >
    <RadioGroup
      class="grid min-h-12 grid-cols-2 gap-1 rounded-control border border-border bg-muted p-0.5"
      aria-labelledby="{ID_PREFIX}-kind-label"
      name="{ID_PREFIX}-kind"
      bind:value={() => kind, (next) => (kind = next as Kind)}
    >
      {#each KINDS as option (option)}
        <Radio
          value={option}
          class="flex min-h-11 cursor-pointer touch-manipulation items-center justify-center gap-1.5 rounded-md px-2 text-base font-medium text-muted-foreground data-checked:bg-primary data-checked:text-primary-foreground {FOCUS}"
        >
          <GearIcon kind={option} size={18} />
          {KIND_NAMES[option]}
        </Radio>
      {/each}
    </RadioGroup>
  </div>
{/snippet}

{#snippet targetIcon()}
  {#if target}
    <span
      class="grid size-9 flex-none place-items-center rounded-control border border-primary-ink bg-accent text-accent-foreground"
    >
      <GearIcon kind={target.kind} size={20} />
    </span>
  {/if}
{/snippet}

{#snippet targetSubtitle()}
  <p class="mt-0.5 text-sm text-muted-foreground">Next drop</p>
{/snippet}

<Sheet
  {open}
  icon={target ? targetIcon : undefined}
  subtitle={target ? targetSubtitle : undefined}
  onclose={leave}
  onbackdrop={() => {
    if (!dirty && !asking) onclose();
  }}
  {returnFocus}
  {notice}
>
  {#snippet title()}{target ? target.code : 'Next drop'}{/snippet}

  <form id={FORM_ID} class="grid gap-4" onsubmit={save} novalidate>
    <DetailsFields
      bind:draft
      bind:baitSearch
      {baits}
      idPrefix={ID_PREFIX}
      hideLabel={coded}
      gear={coded ? undefined : kindPicker}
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
    <UiButton
      type="submit"
      form={FORM_ID}
      variant="action"
      class="flex-[1_1_7rem]">Save</UiButton
    >
    {#if prepared}
      <UiButton variant="outline" class="grow" onclick={clear}>Clear</UiButton>
    {/if}
  {/snippet}
</Sheet>

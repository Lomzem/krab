<script lang="ts">
  import { tick, untrack } from 'svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { type DropDetails, type Kind } from '#lib/features/trip/index.js';
  import { savedBait, type BaitChoice } from './bait-options';
  import Confirm from './Confirm.svelte';
  import DetailsFields from './DetailsFields.svelte';
  import {
    checkDetails,
    draftOf,
    emptyDraft,
    type DetailsDraft
  } from './details-draft';
  import GearIcon from './GearIcon.svelte';
  import KindField from './KindField.svelte';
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
  let asking = $state(false);
  let discarding = $state(false);
  let editingFocus: Element | null = null;

  const coded = $derived(target !== null);

  $effect.pre(() => {
    if (!open) return;
    untrack(() => {
      opened = draftOf(details);
      draft = { ...opened };
      asking = false;
    });
  });

  const pending = $derived({
    ...draft,
    bait: savedBait(draft.bait, opened.bait, baits)
  });

  const dirty = $derived(
    (coded ? CODED_FIELDS : ALL_FIELDS).some(
      (field) => pending[field] !== opened[field]
    )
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
    const checked = checkDetails(coded ? { ...pending, label: '' } : pending);
    if (checked) {
      if (onsave(checked)) onclose();
      return;
    }
    await tick();
    document.getElementById(`${ID_PREFIX}-depth`)?.focus();
  };

  const clear = () => {
    onclear();
    onclose();
  };
</script>

{#snippet kindPicker()}
  <KindField bind:kind idPrefix={ID_PREFIX} />
{/snippet}

{#snippet targetIcon()}
  {#if target}
    <span
      class="grid size-10 flex-none place-items-center rounded-control bg-accent text-accent-foreground"
    >
      <GearIcon kind={target.kind} size={24} />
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
      variant="primary"
      class="flex-[2_1_9rem]">Save</UiButton
    >
    {#if prepared}
      <UiButton variant="outline" class="flex-[1_1_5rem]" onclick={clear}
        >Clear</UiButton
      >
    {/if}
  {/snippet}
</Sheet>

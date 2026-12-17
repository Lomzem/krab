<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { FOCUS } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { type DropDetails, type Kind } from '#lib/features/trip/index.js';
  import { savedBait, type SetupChoices } from './setup-options';
  import Confirm from './Confirm.svelte';
  import { PROBLEM } from './controls';
  import DetailsFields from './DetailsFields.svelte';
  import {
    checkDetails,
    draftOf,
    emptyDraft,
    type DetailsDraft
  } from './details-draft';
  import GearIcon from './GearIcon.svelte';
  import KindField from './KindField.svelte';
  import type { PrepSetup } from './next-drop-prep';
  import RepeatSetup from './RepeatSetup.svelte';
  import type { Notice } from './on-water.svelte';
  import type { RosterGear } from './roster.svelte';
  import Sheet from './Sheet.svelte';

  const FORM_ID = 'next-drop-form';
  const ID_PREFIX = 'next-drop';
  const ALL_FIELDS = ['label', 'bait', 'depth', 'notes'] as const;
  const CODED_FIELDS = ['bait', 'depth', 'notes'] as const;
  const SAVE_FAILED = "Couldn't save preparation";
  const CLEAR_FAILED = "Couldn't clear preparation";

  let {
    open,
    target = null,
    kind = 'pot',
    details,
    prepared,
    suggestions,
    prior = null,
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
    suggestions: SetupChoices;
    prior?: PrepSetup | null;
    onsave: (details: DropDetails, kind: Kind) => boolean;
    onclear: () => boolean;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
    notice: Notice | null;
  } = $props();

  let opened = $state.raw<DetailsDraft>(emptyDraft());
  let draft = $state<DetailsDraft>(emptyDraft());
  let openedKind = $state<Kind>('pot');
  let draftKind = $state<Kind>('pot');
  let openedSuggestions = $state.raw<SetupChoices>({ baits: [], depths: [] });
  let openedPrior = $state.raw<PrepSetup | null>(null);
  let asking = $state(false);
  let discarding = $state(false);
  const draftVersion = $derived({ ...draft, kind: draftKind });
  let saveError = $state.raw<{
    attempt: typeof draftVersion;
    message: string;
  } | null>(null);
  let editingFocus: Element | null = null;
  let heading = $state<HTMLSpanElement>();

  const coded = $derived(target !== null);
  $effect.pre(() => {
    if (!open) return;
    untrack(() => {
      opened = draftOf(details);
      draft = { ...opened };
      openedKind = kind;
      draftKind = kind;
      openedSuggestions = suggestions;
      openedPrior = prior;
      asking = false;
    });
  });

  const pending = $derived({
    ...draft,
    bait: savedBait(draft.bait, opened.bait, openedSuggestions.baits)
  });

  const dirty = $derived(
    (!coded && draftKind !== openedKind) ||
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

  const commit = async (action: 'save' | 'clear') => {
    saveError = null;
    let saved: boolean;
    if (action === 'clear') {
      saved = onclear();
    } else {
      const checked = checkDetails(coded ? { ...pending, label: '' } : pending);
      if (!checked) {
        await tick();
        document.getElementById(`${ID_PREFIX}-depth`)?.focus();
        return;
      }
      saved = onsave(checked, draftKind);
    }
    if (!saved) {
      saveError = {
        attempt: draftVersion,
        message: action === 'clear' ? CLEAR_FAILED : SAVE_FAILED
      };
      return;
    }
    onclose();
  };

  const save = (event: SubmitEvent) => {
    event.preventDefault();
    void commit('save');
  };
</script>

{#snippet kindPicker()}
  <KindField bind:kind={draftKind} idPrefix={ID_PREFIX} />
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
  {#snippet title()}<span
      bind:this={heading}
      tabindex="-1"
      class="rounded-control {FOCUS}">{target ? target.code : 'Next drop'}</span
    >{/snippet}

  <form id={FORM_ID} class="grid gap-4" onsubmit={save} novalidate>
    <RepeatSetup bind:draft prior={openedPrior} {heading} />
    {#key opened}
      <DetailsFields
        bind:draft
        suggestions={openedSuggestions}
        idPrefix={ID_PREFIX}
        hideLabel={coded}
        gear={coded ? undefined : kindPicker}
        onescape={leave}
      />
    {/key}
    {#if prepared}
      <UiButton
        type="button"
        variant="destructive-ghost"
        size="compact"
        class="-ml-3 justify-self-start"
        onclick={() => void commit('clear')}>Clear preparation</UiButton
      >
    {/if}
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
    {#if saveError?.attempt === draftVersion}
      {#key saveError}
        <p role="alert" class="w-full {PROBLEM}">{saveError.message}</p>
      {/key}
    {/if}
    <UiButton type="submit" form={FORM_ID} variant="primary" class="w-full"
      >Save</UiButton
    >
  {/snippet}
</Sheet>

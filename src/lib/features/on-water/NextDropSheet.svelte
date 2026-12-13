<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { FOCUS } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { type DropDetails, type Kind } from '#lib/features/trip/index.js';
  import { savedBait, type BaitChoice } from './bait-options';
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
    nextTarget = null,
    kind = 'pot',
    details,
    prepared,
    baits,
    prior = null,
    onsave,
    onnext,
    onclear,
    onclose,
    returnFocus,
    notice
  }: {
    open: boolean;
    target?: RosterGear | null;
    nextTarget?: RosterGear | null;
    kind?: Kind;
    details: DropDetails;
    prepared: boolean;
    baits: readonly BaitChoice[];
    prior?: PrepSetup | null;
    onsave: (details: DropDetails, kind: Kind) => boolean;
    onnext?: () => void;
    onclear: () => boolean;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
    notice: Notice | null;
  } = $props();

  let opened = $state.raw<DetailsDraft>(emptyDraft());
  let draft = $state<DetailsDraft>(emptyDraft());
  let openedKind = $state<Kind>('pot');
  let draftKind = $state<Kind>('pot');
  let session = $state(0);
  let asking = $state(false);
  let discarding = $state(false);
  let saveError = $state<string | null>(null);
  let editingFocus: Element | null = null;
  let heading = $state<HTMLSpanElement>();
  let form = $state<HTMLFormElement>();

  const coded = $derived(target !== null);
  const openedTarget = $derived(open ? (target?.code ?? '') : null);
  const draftSignature = $derived(
    `${draftKind}\0${draft.label}\0${draft.bait}\0${draft.depth}\0${draft.notes}`
  );

  $effect.pre(() => {
    if (openedTarget === null) return;
    untrack(() => {
      opened = draftOf(details);
      draft = { ...opened };
      openedKind = kind;
      draftKind = kind;
      asking = false;
      saveError = null;
      session += 1;
    });
  });

  $effect(() => {
    if (draftSignature !== '') {
      untrack(() => {
        saveError = null;
      });
    }
  });

  const pending = $derived({
    ...draft,
    bait: savedBait(draft.bait, opened.bait, baits)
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

  const commit = async (advance: boolean) => {
    saveError = null;
    const checked = checkDetails(coded ? { ...pending, label: '' } : pending);
    if (!checked) {
      await tick();
      document.getElementById(`${ID_PREFIX}-depth`)?.focus();
      return;
    }
    if (!onsave(checked, draftKind)) {
      saveError = SAVE_FAILED;
      return;
    }
    if (advance && nextTarget && onnext) {
      onnext();
      await tick();
      form?.parentElement?.scrollTo({ top: 0 });
      heading?.focus();
      return;
    }
    onclose();
  };

  const save = (event: SubmitEvent) => {
    event.preventDefault();
    void commit(false);
  };

  const clear = () => {
    saveError = null;
    if (!onclear()) {
      saveError = CLEAR_FAILED;
      return;
    }
    onclose();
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

  <form
    bind:this={form}
    id={FORM_ID}
    class="grid gap-4"
    onsubmit={save}
    novalidate
  >
    <RepeatSetup bind:draft {prior} {heading} />
    <DetailsFields
      bind:draft
      {baits}
      idPrefix={ID_PREFIX}
      {session}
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
    {#if saveError}
      <p role="alert" class="w-full {PROBLEM}">{saveError}</p>
    {/if}
    <UiButton
      type="submit"
      form={FORM_ID}
      variant="primary"
      class={nextTarget ? 'flex-[1_1_5.5rem]' : 'flex-[2_1_9rem]'}
      >Save</UiButton
    >
    {#if nextTarget}
      <div
        class="grid min-w-0 flex-[2_1_9.5rem] gap-1 text-center [overflow-wrap:anywhere]"
      >
        <UiButton
          type="button"
          variant="accent-outline"
          aria-describedby="next-drop-destination"
          onclick={() => void commit(true)}>Save and next</UiButton
        >
        <span
          id="next-drop-destination"
          class="text-sm font-medium text-primary-ink">{nextTarget.code}</span
        >
      </div>
    {/if}
    {#if prepared}
      <UiButton variant="outline" class="flex-[1_1_5rem]" onclick={clear}
        >Clear</UiButton
      >
    {/if}
  {/snippet}
</Sheet>

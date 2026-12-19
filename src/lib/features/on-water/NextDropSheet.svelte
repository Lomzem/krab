<script lang="ts" module>
  import type { DropDetails, Kind } from '#lib/features/trip/index.js';
  import type { RosterGear } from './roster.svelte';

  export type NextDropSaveInput = {
    readonly details: DropDetails | null;
    readonly kind: Kind;
    readonly code: string;
    readonly identityChanged: boolean;
    readonly also: readonly RosterGear[];
  };
</script>

<script lang="ts">
  import {
    Collapsible,
    CollapsiblePanel,
    CollapsibleTrigger
  } from '@ui-sdk/svelte/collapsible';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { tick, untrack } from 'svelte';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import { KIND_NAMES, KINDS } from '#lib/features/trip/index.js';
  import { savedBait, type SetupChoices } from './setup-options';
  import AlsoPrepare from './AlsoPrepare.svelte';
  import Confirm from './Confirm.svelte';
  import { KIND_CHOICE, PROBLEM } from './controls';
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
  import {
    preparationChoices,
    type GearBoard,
    type SaveGearOutcome
  } from './roster.svelte';
  import Sheet from './Sheet.svelte';

  const FORM_ID = 'next-drop-form';
  const ID_PREFIX = 'next-drop';
  const ALL_FIELDS = ['label', 'bait', 'depth', 'notes'] as const;
  const CODED_FIELDS = ['bait', 'depth', 'notes'] as const;
  const SAVE_FAILED = "Couldn't save preparation";
  const RENAME_FAILED = "Couldn't save gear, retry";
  const CLEAR_FAILED = "Couldn't clear preparation";

  let {
    open,
    shared = false,
    target = null,
    liveTarget = null,
    board,
    kind = 'pot',
    details,
    prepared,
    suggestions,
    prior = null,
    onsave,
    onclear,
    onremove,
    onclose,
    returnFocus,
    notice
  }: {
    open: boolean;
    shared?: boolean;
    target?: RosterGear | null;
    liveTarget?: RosterGear | null;
    board: GearBoard;
    kind?: Kind;
    details: DropDetails;
    prepared: boolean;
    suggestions: SetupChoices;
    prior?: PrepSetup | null;
    onsave: (
      input: NextDropSaveInput
    ) => Promise<SaveGearOutcome> | SaveGearOutcome;
    onclear: () => boolean;
    onremove?: () => Promise<boolean> | boolean;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
    notice: Notice | null;
  } = $props();

  let opened = $state.raw<DetailsDraft>(emptyDraft());
  let fieldsVersion = $state(0);
  let draft = $state<DetailsDraft>(emptyDraft());
  let openedPrepared = $state(false);
  let openedKind = $state<Kind>('pot');
  let draftKind = $state<Kind>('pot');
  let openedCode = $state('');
  let draftCode = $state('');
  let identityOpen = $state(false);
  let also = $state.raw<readonly RosterGear[]>([]);
  let openedSuggestions = $state.raw<SetupChoices>({ baits: [], depths: [] });
  let openedPrior = $state.raw<PrepSetup | null>(null);
  let asking = $state(false);
  let discarding = $state(false);
  let askingRemove = $state(false);
  let removingBusy = $state(false);
  let removingDone = $state(false);
  let removeFailed = $state(false);
  let saving = $state(false);
  let closingSelf = $state(false);
  const draftVersion = $derived({
    ...draft,
    kind: draftKind,
    code: draftCode,
    also
  });
  let saveError = $state.raw<{
    attempt: typeof draftVersion;
    message: string;
  } | null>(null);
  let identityFailure = $state.raw<{
    attempt: typeof draftVersion;
    message: string;
  } | null>(null);
  let editingFocus: Element | null = null;
  let removeOpener: HTMLElement | null = null;
  let heading = $state<HTMLSpanElement>();

  const coded = $derived(target !== null);
  const removedRemotely = $derived(
    open &&
      shared &&
      coded &&
      !closingSelf &&
      !saving &&
      !removingBusy &&
      liveTarget === null
  );

  $effect.pre(() => {
    if (!open) {
      untrack(() => {
        asking = false;
        askingRemove = false;
        discarding = false;
        removingDone = false;
        identityOpen = false;
        draft = emptyDraft();
        opened = emptyDraft();
        saveError = null;
        identityFailure = null;
      });
      return;
    }
    untrack(() => {
      also = [];
      opened = draftOf(details);
      draft = { ...opened };
      fieldsVersion += 1;
      openedPrepared = prepared;
      openedKind = target ? target.kind : kind;
      draftKind = openedKind;
      openedCode = target ? target.code : '';
      draftCode = openedCode;
      identityOpen = false;
      openedSuggestions = suggestions;
      openedPrior = prior;
      asking = false;
      askingRemove = false;
      removeFailed = false;
      removingBusy = false;
      removingDone = false;
      saving = false;
      closingSelf = false;
      saveError = null;
      identityFailure = null;
    });
  });

  const pending = $derived({
    ...draft,
    bait: savedBait(draft.bait, opened.bait, openedSuggestions.baits)
  });

  const identityDirty = $derived(
    coded && (draftCode.trim() !== openedCode || draftKind !== openedKind)
  );
  const prepDirty = $derived(
    (coded ? CODED_FIELDS : ALL_FIELDS).some(
      (field) => pending[field] !== opened[field]
    )
  );
  const dirty = $derived(
    also.length > 0 ||
      (!coded && draftKind !== openedKind) ||
      identityDirty ||
      prepDirty
  );

  const choices = $derived(target ? preparationChoices(board, target) : []);
  const stale = $derived(also.filter((item) => !choices.includes(item)));
  const saveTarget = $derived(
    identityDirty && !prepDirty ? liveTarget : target
  );
  const targetChanged = $derived(
    coded && !board.available.some((slot) => slot.item === saveTarget)
  );
  const blocked = $derived(
    saving || removingBusy || targetChanged || stale.length > 0
  );

  const identityCue = $derived(
    target
      ? `${KIND_NAMES[draftKind]} · ${draftCode.trim() || target.code}`
      : ''
  );
  const identityError = $derived(
    identityFailure?.attempt === draftVersion ? identityFailure.message : null
  );

  $effect(() => {
    if (identityDirty) identityOpen = true;
  });

  $effect(() => {
    if (!removedRemotely) return;
    if (askingRemove) askingRemove = false;
    if (asking) asking = false;
    if (!dirty) {
      closingSelf = true;
      onclose();
    }
  });

  const closeNow = () => {
    closingSelf = true;
    asking = false;
    askingRemove = false;
    identityOpen = false;
    onclose();
  };

  const revealIdentity = () => {
    void tick().then(() => {
      document
        .getElementById(`${ID_PREFIX}-identity-panel`)
        ?.scrollIntoView({ block: 'nearest' });
    });
  };

  const leave = () => {
    if (saving || removingBusy) return;
    if (askingRemove) {
      askingRemove = false;
      return;
    }
    if (asking) {
      asking = false;
      return;
    }
    if (!dirty || removedRemotely) {
      closeNow();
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

  const removeReturn = () => (removeOpener?.isConnected ? removeOpener : null);

  const discard = async () => {
    if (discarding) return;
    discarding = true;
    await tick();
    discarding = false;
    closeNow();
  };

  const focusGearName = async (select = false) => {
    identityOpen = true;
    await tick();
    const field = document.getElementById(`${ID_PREFIX}-gear-name`);
    field?.focus();
    if (select && field instanceof HTMLInputElement) field.select();
  };

  const commitClear = () => {
    if (blocked) return;
    saveError = null;
    if (!onclear()) {
      saveError = { attempt: draftVersion, message: CLEAR_FAILED };
      return;
    }
    if (identityDirty) {
      const clean = emptyDraft();
      opened = clean;
      draft = { ...clean };
      fieldsVersion += 1;
      openedPrepared = false;
      return;
    }
    closeNow();
  };

  const commitSave = async () => {
    if (blocked) return;
    saveError = null;
    identityFailure = null;
    const wantsPrep =
      also.length > 0 ||
      !coded ||
      prepDirty ||
      (!identityDirty && !openedPrepared);
    let checked: DropDetails | null = null;
    if (wantsPrep) {
      checked = checkDetails(coded ? { ...pending, label: '' } : pending);
      if (!checked) {
        await tick();
        document.getElementById(`${ID_PREFIX}-depth`)?.focus();
        return;
      }
    }
    saving = true;
    const outcome = await onsave({
      details: checked,
      kind: draftKind,
      code: draftCode,
      also,
      identityChanged: identityDirty
    });
    if (outcome.kind === 'saved') {
      closingSelf = true;
      saving = false;
      identityOpen = false;
      await tick();
      onclose();
      return;
    }
    saving = false;
    if (outcome.kind === 'empty' || outcome.kind === 'duplicate') {
      identityFailure = {
        attempt: draftVersion,
        message: outcome.kind === 'empty' ? 'Enter a name' : 'Name already used'
      };
      await focusGearName(outcome.kind === 'duplicate');
      return;
    }
    if (outcome.kind === 'gone') {
      if (!dirty) closeNow();
      return;
    }
    if (outcome.kind === 'rename-failed') {
      if (outcome.prepSaved) {
        opened = draftOf(outcome.prepSaved);
        openedPrepared = true;
      }
      identityOpen = true;
    }
    saveError = {
      attempt: draftVersion,
      message: outcome.kind === 'rename-failed' ? RENAME_FAILED : SAVE_FAILED
    };
  };

  const confirmRemove = async () => {
    if (!onremove || blocked) return;
    removingBusy = true;
    removeFailed = false;
    const removed = await onremove();
    if (!removed) {
      removingBusy = false;
      removeFailed = true;
      return;
    }
    closingSelf = true;
    removingBusy = false;
    identityOpen = false;
    removingDone = true;
    await tick();
    removingDone = false;
    askingRemove = false;
    onclose();
  };

  const save = (event: SubmitEvent) => {
    event.preventDefault();
    void commitSave();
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
    if (!dirty && !asking && !askingRemove && !saving && !removingBusy)
      closeNow();
  }}
  {returnFocus}
  {notice}
>
  {#snippet banner()}
    {#if removedRemotely}
      <div
        role="alert"
        class="fixed top-2 right-14 left-4 z-30 mx-auto flex w-fit max-w-[calc(100%-4.5rem)] items-center justify-between gap-3 rounded-control border border-input bg-card px-3 py-1.5 text-base font-medium text-foreground shadow-sm"
      >
        <span>Removed by crew</span>
        <UiButton size="compact" variant="outline" onclick={closeNow}
          >Close</UiButton
        >
      </div>
    {/if}
  {/snippet}

  {#snippet title()}<span
      bind:this={heading}
      tabindex="-1"
      class="rounded-control {FOCUS}">{target ? target.code : 'Next drop'}</span
    >{/snippet}

  <form id={FORM_ID} class="grid gap-4" onsubmit={save} novalidate>
    {#if open && target && !identityDirty && choices.length > 0 && !removedRemotely && !targetChanged}
      <AlsoPrepare {choices} bind:selected={also} />
    {/if}
    <RepeatSetup bind:draft prior={openedPrior} {heading} />
    {#key fieldsVersion}
      <DetailsFields
        bind:draft
        suggestions={openedSuggestions}
        idPrefix={ID_PREFIX}
        hideLabel={coded}
        gear={coded ? undefined : kindPicker}
        onescape={leave}
      />
    {/key}
    {#if openedPrepared && !also.length}
      <UiButton
        type="button"
        variant="destructive-ghost"
        size="compact"
        class="-ml-3 justify-self-start"
        aria-disabled={blocked}
        onclick={commitClear}>Clear preparation</UiButton
      >
    {/if}
    {#if coded && target && !also.length}
      <Collapsible
        bind:open={identityOpen}
        onOpenChange={(next) => {
          if (next) revealIdentity();
        }}
        class="grid border-t border-border pt-2"
      >
        <CollapsibleTrigger
          type="button"
          class="-mx-2 flex min-h-12 min-w-0 touch-manipulation items-center gap-3 rounded-control px-2 text-left {FOCUS} {PRESS} active:bg-muted"
          aria-description={identityOpen ? undefined : identityCue}
        >
          <span class="shrink-0 text-base font-semibold text-muted-foreground"
            >Name and type</span
          >
          <span
            class="min-w-0 flex-1 truncate text-right text-sm text-muted-foreground"
            aria-hidden="true">{identityOpen ? '' : identityCue}</span
          >
          <Icon
            name="forward"
            size={18}
            class={[
              'text-muted-foreground transition-transform duration-80 ease-out motion-reduce:transition-none',
              identityOpen && 'rotate-90'
            ]}
          />
        </CollapsibleTrigger>
        <CollapsiblePanel
          id="{ID_PREFIX}-identity-panel"
          class="grid min-w-0 gap-4 pt-3"
        >
          <RadioGroup
            class="grid min-h-12 grid-cols-2 gap-1 rounded-control bg-muted p-0.5"
            aria-label="Gear type"
            name="{ID_PREFIX}-type"
            bind:value={() => draftKind, (next) => (draftKind = next as Kind)}
          >
            {#each KINDS as option (option)}
              <Radio
                value={option}
                class="{KIND_CHOICE} min-h-11 flex-wrap gap-x-1.5 rounded-tag px-1 text-control {FOCUS}"
              >
                <GearIcon kind={option} size={18} />
                {KIND_NAMES[option]}
              </Radio>
            {/each}
          </RadioGroup>
          <div class="grid min-w-0 gap-1.5">
            <label class="text-sm font-semibold" for="{ID_PREFIX}-gear-name"
              >Gear name</label
            >
            <UiInput
              id="{ID_PREFIX}-gear-name"
              class="text-control"
              bind:value={draftCode}
              autocomplete="off"
              autocorrect="off"
              spellcheck={false}
              enterkeyhint="done"
              aria-invalid={identityError ? 'true' : undefined}
              aria-describedby={identityError
                ? `${ID_PREFIX}-gear-name-error`
                : undefined}
            />
            {#if identityError}
              <p id="{ID_PREFIX}-gear-name-error" role="alert" class={PROBLEM}>
                {identityError}
              </p>
            {/if}
          </div>
          {#if onremove}
            <UiButton
              type="button"
              size="compact"
              variant="destructive-ghost"
              class="-ml-3 justify-self-start"
              aria-label="Remove {target.code}"
              aria-haspopup="dialog"
              aria-disabled={blocked}
              onclick={(event: MouseEvent) => {
                if (blocked) return;
                if (event.currentTarget instanceof HTMLElement) {
                  removeOpener = event.currentTarget;
                }
                removeFailed = false;
                askingRemove = true;
              }}
            >
              <Icon name="trash" size={18} />
              Remove
            </UiButton>
          {/if}
        </CollapsiblePanel>
      </Collapsible>
    {/if}
  </form>

  <Confirm
    open={open && asking && !discarding}
    title="Unsaved changes"
    keep="Keep editing"
    go="Discard changes"
    onkeep={() => {
      asking = false;
    }}
    ongo={() => void discard()}
    returnFocus={open ? editing : 'none'}
  />

  <Confirm
    open={open && askingRemove && !removingDone}
    title="Remove {target?.code ?? ''}?"
    keep="Keep gear"
    go="Remove"
    busy={removingBusy}
    onkeep={() => {
      askingRemove = false;
    }}
    ongo={() => void confirmRemove()}
    returnFocus={open ? removeReturn : 'none'}
  >
    {#if openedPrepared}
      <p>Also removes saved preparation</p>
    {/if}
    {#if removeFailed}
      <p role="alert" class={PROBLEM}>Couldn't remove gear</p>
    {/if}
  </Confirm>

  {#snippet footer()}
    {#if targetChanged && !removedRemotely && !saving && !closingSelf && !removingBusy}
      <p role="alert" class="w-full {PROBLEM}">
        Gear changed, reopen to prepare
      </p>
    {:else if stale.length && !removedRemotely && !saving && !closingSelf}
      <div class="flex w-full flex-wrap items-center gap-2">
        <p role="alert" class="w-full truncate {PROBLEM}">
          Unavailable: {stale.length === 1 ? stale[0].code : stale.length}
        </p>
        <UiButton
          type="button"
          size="compact"
          class="w-full"
          onclick={() => (also = also.filter((item) => choices.includes(item)))}
          >Deselect unavailable</UiButton
        >
      </div>
    {:else if saveError?.attempt === draftVersion}
      {#key saveError}
        <p role="alert" class="w-full {PROBLEM}">{saveError.message}</p>
      {/key}
    {/if}
    <UiButton
      type="submit"
      form={FORM_ID}
      variant="primary"
      class="w-full"
      aria-disabled={blocked}
      >{also.length && !blocked
        ? `Save for ${String(also.length + 1)}`
        : 'Save'}</UiButton
    >
  {/snippet}
</Sheet>

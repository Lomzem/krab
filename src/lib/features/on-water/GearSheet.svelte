<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import {
    canUndoCollect,
    canUndoLift,
    isInWater,
    type Drop
  } from '#lib/features/trip/index.js';
  import { catchDraftOf, draftChanged } from './details-draft';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { PROBLEM } from './controls';
  import type { GearSheetSession, Loss } from './gear-sheet.svelte';
  import type { GearRoster } from './roster.svelte';
  import Confirm from './Confirm.svelte';
  import DayMarker from './DayMarker.svelte';
  import GearDetailsForm from './GearDetailsForm.svelte';
  import GearIcon from './GearIcon.svelte';
  import Sheet from './Sheet.svelte';
  import type { Notice, SaveProblem } from './on-water.svelte';

  const PROBLEMS: Record<Exclude<SaveProblem, 'depth'>, string> = {
    changed: "Couldn't save, drop changed",
    label: "Couldn't change label",
    catch: 'Catch needs whole numbers',
    uncollected: "Couldn't save, gear in water",
    kind: "Couldn't save, gear dropped again",
    gone: "Couldn't save, drop is gone",
    storage: "Couldn't save"
  };

  const FORM_ID = 'gear-sheet-form';

  const ASKS: Record<Loss, { text: string; keep: string; go: string }> = {
    draft: {
      text: 'Unsaved changes',
      keep: 'Keep editing',
      go: 'Discard changes'
    },
    catch: {
      text: 'Clears the catch',
      keep: 'Keep catch',
      go: 'Undo collect'
    }
  };

  let {
    session,
    roster,
    now,
    denied = false,
    returnFocus,
    notice,
    direction
  }: {
    session: GearSheetSession;
    roster: GearRoster;
    now: number;
    denied?: boolean;
    returnFocus: (() => HTMLElement | null | undefined) | 'none';
    notice: Notice | null;
    direction?: Snippet<[Drop]>;
  } = $props();

  const subject = $derived(session.subject);
  const heading = $derived(session.title);
  const open = $derived(session.open);
  const busy = $derived(session.busy);
  const asking = $derived(session.asking);
  const shown = $derived(asking && ASKS[asking]);

  const failure = $derived.by(() => {
    const problem = session.problem;
    if (problem === null || problem === 'depth') return null;
    if (problem === 'catch' && subject?.drop.collectedAt !== null) return null;
    return PROBLEMS[problem];
  });

  let titleElement = $state<HTMLSpanElement>();
  let editingFocus: Element | null = null;

  const askShown = () => {
    const active = document.activeElement;
    if (active?.closest('[role="dialog"]')) editingFocus = active;
  };

  const editing = () =>
    editingFocus instanceof HTMLElement && editingFocus.isConnected
      ? editingFocus
      : null;

  $effect.pre(() => {
    if (asking !== null) untrack(askShown);
  });

  const dismiss = () => {
    session.dismiss();
  };

  let discarding = $state(false);

  const discard = async () => {
    if (discarding) return;
    discarding = true;
    await tick();
    discarding = false;
    session.discard();
  };

  let entered = false;
  let returning = false;

  const enter = () => {
    entered = true;
    void goto(resolve('/'), { state: { gearSheet: true }, shallow: true });
  };

  $effect(() => {
    if (open && !entered && !returning) enter();
    if (!open && entered) {
      entered = false;
      returning = true;
      history.back();
    }
  });

  $effect(() => {
    const onSheetEntry = page.state.gearSheet;
    untrack(() => {
      if (returning) {
        returning = false;
        if (open && !entered) enter();
        return;
      }
      if (onSheetEntry) return;
      if (!entered) return;
      entered = false;
      if (!open) return;
      if (session.dismiss() !== 'left') enter();
    });
  });

  const collectLeads = $derived(
    subject !== null && isInWater(subject.drop) && subject.trip.endedAt === null
  );

  const undoAction = $derived.by(() => {
    if (!subject) return null;
    const { trip, drop } = subject;
    if (canUndoCollect(trip, drop))
      return {
        label: 'Undo collect',
        control: 'undo-collect',
        run: () => {
          session.undoCollect();
        }
      };
    if (canUndoLift(trip, drop))
      return {
        label: 'Undo',
        description: 'Mark as back in water',
        control: 'undo-lift',
        run: () => {
          session.undoLift();
        }
      };
    return null;
  });

  const detailsChanged = $derived.by(() => {
    const draft = session.draft;
    if (!subject || !draft) return false;
    const { drop, gear } = subject;
    return draftChanged(drop, gear.kind, {
      ...draft.of(drop),
      catch: catchDraftOf(drop.catch)
    });
  });

  const saveAction = $derived.by(() => {
    if (!session.dirty)
      return {
        label: 'Done',
        variant: collectLeads ? 'outline' : 'primary'
      } as const;
    return detailsChanged
      ? ({ label: 'Save', variant: 'primary' } as const)
      : ({ label: 'Save catch', variant: 'action' } as const);
  });
  const saveLabel = $derived(
    session.draft?.recovered && session.dirty ? 'Retry save' : saveAction.label
  );
</script>

<Sheet
  {open}
  onclose={dismiss}
  closeOnOutsidePress={!session.dirty || !busy}
  swipeToClose={!session.dirty}
  {returnFocus}
  {notice}
  noticeInContent={notice?.offer.action === 'undo-collect' &&
    !notice.offer.failed &&
    subject?.trip.endedAt === null &&
    notice.offer.dropId === subject.drop.id}
>
  {#snippet banner()}
    {#if session.remoteDeleted}
      <div
        role="alert"
        class="fixed top-2 right-14 left-4 z-30 mx-auto flex w-fit max-w-[calc(100%-4.5rem)] items-center justify-between gap-3 rounded-control border border-input bg-card px-3 py-1.5 text-base font-medium text-foreground shadow-sm"
      >
        <span>Removed by crew</span>
        <UiButton
          size="compact"
          variant="outline"
          onclick={() => {
            session.close();
          }}>Close</UiButton
        >
      </div>
    {:else if session.remoteUpdated}
      <div
        role="status"
        class="fixed top-2 right-14 left-4 z-30 mx-auto flex w-fit max-w-[calc(100%-4.5rem)] items-center justify-between gap-3 rounded-control border border-input bg-card px-3 py-1.5 text-base font-medium text-foreground shadow-sm"
      >
        <span>Updated by crew</span>
        <UiButton
          size="compact"
          variant="accent-outline"
          onclick={() => {
            session.refreshFromRemote();
          }}>Refresh</UiButton
        >
      </div>
    {/if}
  {/snippet}

  {#snippet icon()}
    {#if subject}
      <span
        class={[
          'grid size-9 flex-none place-items-center rounded-control',
          collectLeads
            ? 'border border-border bg-card text-action'
            : 'bg-accent text-accent-foreground'
        ]}><GearIcon kind={subject.gear.kind} size={20} /></span
      >
    {/if}
  {/snippet}

  {#snippet title()}
    <span bind:this={titleElement} class="min-w-0 [overflow-wrap:anywhere]"
      >{heading.name}</span
    >
    <span class="grid shrink-0 text-sm font-medium text-muted-foreground">
      <span
        class="invisible col-start-1 row-start-1 before:content-['Saving']"
        aria-hidden="true"
      ></span>
      <span role="status" class="col-start-1 row-start-1"
        >{heading.saving ? 'Saving' : ''}</span
      >
    </span>
  {/snippet}

  {#snippet subtitle()}
    {#if subject?.drop.label}
      <p
        class="mt-1 line-clamp-2 text-base leading-snug [overflow-wrap:anywhere]"
      >
        {subject.drop.label}
      </p>
    {/if}
    {#if subject?.day}
      <p class="mt-1 text-sm font-medium text-muted-foreground">
        <DayMarker day={subject.day} />
      </p>
    {/if}
  {/snippet}

  {#if subject && session.draft}
    {#key session.draft}
      <GearDetailsForm
        {session}
        {roster}
        draft={session.draft}
        formId={FORM_ID}
        {now}
        {denied}
        {direction}
      />
    {/key}
    {#if !undoAction && !session.readOnly}
      <UiButton
        variant="destructive"
        size="compact"
        class="mt-6"
        aria-disabled={busy || session.saving || session.remoteDeleted}
        pending={session.pendingControl === 'delete'}
        onclick={() => {
          session.deleteDrop();
        }}>Delete drop</UiButton
      >
    {/if}
  {/if}

  <Confirm
    open={shown !== null && !discarding}
    sheetAnchor={titleElement}
    title={shown?.text ?? ''}
    keep={shown?.keep ?? ''}
    go={shown?.go ?? ''}
    onkeep={() => {
      session.keepEditing();
    }}
    ongo={() => void discard()}
    returnFocus={open ? editing : 'none'}
  />

  {#snippet footer()}
    {#if failure}
      <p role="alert" class="mb-1 basis-full {PROBLEM}">
        {failure}
      </p>
    {/if}
    {#if undoAction && !session.remoteDeleted && !session.readOnly}
      <UiButton
        class="min-w-0 flex-[1_1_8rem] px-2"
        aria-description={undoAction.description}
        aria-disabled={busy || session.saving}
        pending={session.pendingControl === undoAction.control}
        onclick={undoAction.run}>{undoAction.label}</UiButton
      >
    {/if}
    <UiButton
      type="submit"
      form={FORM_ID}
      variant={saveAction.variant}
      pending={session.writing}
      aria-disabled={busy || session.saving || session.remoteDeleted}
      class="min-w-0 flex-[1_1_8rem] px-2"
    >
      <span class="inline-grid place-items-center">
        <span
          class={['col-start-1 row-start-1', session.writing && 'invisible']}
          aria-hidden={session.writing || undefined}>{saveLabel}</span
        >
        <span
          class={['col-start-1 row-start-1', !session.writing && 'invisible']}
          aria-hidden="true">Saving…</span
        >
      </span>
      {#if session.writing}<span class="sr-only">{saveLabel}</span>{/if}
    </UiButton>
    <span class="sr-only" role="status">{session.writing ? 'Saving' : ''}</span>
  {/snippet}
</Sheet>

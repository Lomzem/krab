<script lang="ts">
  import { untrack } from 'svelte';
  import {
    formatInviteCode,
    type SharedSessionController,
    type SharedStatus
  } from '#lib/features/cloud-sync/index.js';
  import {
    EDITABLE_FIELDS,
    KIND_NAMES,
    sanitizeDisplayName,
    type Catch,
    type SharedConflict,
    type SharedEditableField,
    type SharedMember,
    type SharedOp,
    type SharedRecoveryItem
  } from '#lib/features/trip/index.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import Confirm from './Confirm.svelte';
  import { PROBLEM } from './controls';
  import type { Notice } from './on-water.svelte';
  import Sheet from './Sheet.svelte';

  const NAME_ID = 'crew-display-name';

  const STATUS_TEXT: Record<SharedStatus, string> = {
    live: 'Live',
    connecting: 'Connecting',
    reconnecting: 'Reconnecting',
    offline: 'Offline',
    error: 'Offline',
    idle: 'Offline'
  };

  const STATUS_DOT: Record<SharedStatus, string> = {
    live: 'bg-primary-ink',
    connecting: 'bg-warning',
    reconnecting: 'bg-warning',
    offline: 'bg-destructive',
    error: 'bg-destructive',
    idle: 'bg-muted-foreground'
  };

  const FIELD_LABELS: Record<string, string> = {
    label: 'Label',
    bait: 'Bait',
    depthFt: 'Depth',
    notes: 'Notes',
    catch: 'Catch',
    kind: 'Gear type',
    gearId: 'Gear label',
    code: 'Gear name',
    active: 'Status'
  };

  const OP_LABELS: Record<SharedOp['type'], string> = {
    placeDrop: 'Drop',
    editDrop: 'Details',
    changeKind: 'Gear type',
    reassignDrop: 'Gear label',
    collectDrop: 'Collect',
    bringAboard: 'Lift',
    moveDrop: 'Move',
    deleteDrop: 'Delete',
    restoreDrop: 'Restore',
    undoDrop: 'Undo',
    undoRetrieval: 'Undo',
    undoMove: 'Undo',
    upsertRosterGear: 'Gear name',
    renameRosterGear: 'Gear name',
    removeRosterGear: 'Remove gear',
    endSession: 'End trip'
  };

  const BORDERED = 'border border-input';

  type FieldValue = string | number | Catch | null | undefined;

  const catchText = (value: Catch): string => {
    const species = [value.dungeness, value.rock, value.unspecified];
    let kept = 0;
    let released = 0;
    for (const item of species) {
      kept += item?.kept ?? 0;
      released += item?.released ?? 0;
    }
    return `${String(kept)} kept · ${String(released)} released`;
  };

  const valueText = (field: SharedEditableField, value: FieldValue): string => {
    if (value === undefined || value === null || value === '') return 'Empty';
    if (typeof value === 'object') return catchText(value);
    if (field === 'depthFt') return `${String(value)} ft`;
    return String(value);
  };

  let {
    open,
    shared,
    onclose,
    onend,
    returnFocus,
    notice
  }: {
    open: boolean;
    shared: SharedSessionController;
    onclose: () => void;
    onend: () => void;
    returnFocus: () => HTMLElement | null | undefined;
    notice: Notice | null;
  } = $props();

  const session = $derived(shared.session);
  const isHost = $derived(session?.role === 'host');
  const formattedCode = $derived(
    session ? formatInviteCode(session.inviteCode) : ''
  );
  const statusText = $derived(STATUS_TEXT[shared.status]);
  const statusDot = $derived(STATUS_DOT[shared.status]);
  const memberList = $derived.by((): readonly SharedMember[] => {
    if (shared.members.length > 0) return shared.members;
    if (!session || !shared.owner) return [];
    return [
      {
        userId: shared.owner,
        displayName: session.displayName,
        role: session.role,
        joinedAt: session.startedAt
      }
    ];
  });

  let nameDraft = $state('');
  let nameBusy = $state(false);
  let nameFeedback = $state<{
    readonly text: string;
    readonly error: boolean;
  } | null>(null);
  let inviteBusy = $state(false);
  let inviteFeedback = $state<{
    readonly text: string;
    readonly error: boolean;
  } | null>(null);
  let removing = $state.raw<SharedMember | null>(null);
  let removeBusy = $state(false);
  let removeOpener: HTMLElement | null = null;
  let leaveOpen = $state(false);
  let leaveBusy = $state(false);
  let leaveButton = $state<HTMLButtonElement>();
  let conflictBusyId = $state<string | null>(null);
  let conflictFeedback = $state<string | null>(null);

  const nameFeedbackRole = $derived.by(() => {
    if (!nameFeedback) return undefined;
    return nameFeedback.error ? 'alert' : 'status';
  });

  $effect(() => {
    if (!open || !shared.active) return;
    return shared.watchCrew();
  });

  $effect.pre(() => {
    if (!open) {
      removing = null;
      leaveOpen = false;
      inviteFeedback = null;
      nameFeedback = null;
      conflictFeedback = null;
      return;
    }
    const currentName = session?.displayName ?? '';
    untrack(() => {
      nameDraft = currentName;
    });
  });

  const inviteUrl = () => {
    const code = session?.inviteCode ?? '';
    return `${location.origin}/?join=${encodeURIComponent(code)}`;
  };

  const writeClipboard = (value: string): Promise<boolean> =>
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(value))
      .then(
        () => true,
        () => false
      );

  const copyCode = async () => {
    if (!formattedCode) return;
    const ok = await writeClipboard(formattedCode);
    inviteFeedback = ok
      ? { text: 'Code copied', error: false }
      : { text: "Couldn't copy", error: true };
  };

  const copyLink = async () => {
    if (!session) return;
    const ok = await writeClipboard(inviteUrl());
    inviteFeedback = ok
      ? { text: 'Link copied', error: false }
      : { text: "Couldn't copy", error: true };
  };

  const shareLink = async () => {
    if (!session) return;
    const url = inviteUrl();
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      const outcome = await navigator.share({ title: 'Krab trip', url }).then(
        () => 'shared' as const,
        (cause: unknown) =>
          cause instanceof DOMException && cause.name === 'AbortError'
            ? ('cancelled' as const)
            : ('fallback' as const)
      );
      if (outcome === 'shared') {
        inviteFeedback = { text: 'Link shared', error: false };
        return;
      }
      if (outcome === 'cancelled') return;
    }
    await copyLink();
  };

  const rotateCode = async () => {
    if (!isHost || inviteBusy) return;
    inviteBusy = true;
    inviteFeedback = null;
    const res = await shared.rotateInvite();
    inviteBusy = false;
    if (res.kind === 'ok') {
      inviteFeedback = { text: 'New code ready', error: false };
      return;
    }
    inviteFeedback = {
      text: res.kind === 'offline' ? 'Offline' : "Couldn't rotate code",
      error: true
    };
  };

  const saveName = async (event: SubmitEvent) => {
    event.preventDefault();
    if (nameBusy) return;
    const trimmed = nameDraft.trim();
    if (trimmed.length === 0) {
      nameFeedback = { text: 'Enter a name', error: true };
      return;
    }
    if (trimmed.includes('@')) {
      nameFeedback = { text: 'No @ in name', error: true };
      return;
    }
    const clean = sanitizeDisplayName(trimmed);
    if (clean === null) {
      nameFeedback = { text: 'Enter a name', error: true };
      return;
    }
    nameBusy = true;
    nameFeedback = null;
    const res = await shared.updateDisplayName(clean);
    nameBusy = false;
    if (res.kind === 'ok') {
      nameDraft = res.displayName;
      nameFeedback = { text: 'Name saved', error: false };
      return;
    }
    nameFeedback = {
      text: res.kind === 'offline' ? 'Offline' : "Couldn't save name",
      error: true
    };
  };

  const confirmRemove = async () => {
    const target = removing;
    if (!target || removeBusy) return;
    removeBusy = true;
    const res = await shared.removeMember(target.userId);
    removeBusy = false;
    removing = null;
    if (res.kind === 'ok') {
      inviteFeedback = { text: 'New code ready', error: false };
      return;
    }
    inviteFeedback = {
      text: res.kind === 'offline' ? 'Offline' : "Couldn't remove member",
      error: true
    };
  };

  const confirmLeave = async () => {
    if (leaveBusy) return;
    leaveBusy = true;
    const res = await shared.leaveSession();
    leaveBusy = false;
    leaveOpen = false;
    if (res.kind === 'ok') {
      onclose();
      return;
    }
    inviteFeedback = {
      text: res.kind === 'offline' ? 'Offline' : "Couldn't leave trip",
      error: true
    };
  };

  const gearNameFor = (dropId: string | undefined): string | null => {
    if (dropId === undefined) return null;
    const view = shared.replayed;
    const gear = view?.gear[view.drops[dropId]?.gearId ?? ''];
    if (!gear) return null;
    return gear.code ?? `${KIND_NAMES[gear.kind]} ${String(gear.number)}`;
  };

  const conflictGearName = (conflict: SharedConflict): string => {
    const gear = conflict.serverGear;
    if (gear) {
      return gear.code ?? `${KIND_NAMES[gear.kind]} ${String(gear.number)}`;
    }
    return gearNameFor(conflict.dropId) ?? 'Gear';
  };

  const conflictValues = (conflict: SharedConflict) => {
    const dropId = conflict.dropId;
    const crewDrop =
      (dropId === undefined ? undefined : shared.confirmed?.drops[dropId]) ??
      conflict.serverDrop;
    const patch = conflict.localPatch;
    if (!patch || !crewDrop) return [];
    return EDITABLE_FIELDS.filter(
      (field) =>
        conflict.conflictedFields.includes(field) && patch[field] !== undefined
    ).map((field) => ({
      field,
      label: FIELD_LABELS[field] ?? 'Field',
      draft: valueText(field, patch[field]),
      crew: valueText(field, crewDrop[field])
    }));
  };

  const recoveryName = (item: SharedRecoveryItem): string =>
    item.dropName ??
    gearNameFor('dropId' in item.op ? item.op.dropId : undefined) ??
    'Gear';

  const recoveryAction = (item: SharedRecoveryItem): string => {
    const op = item.op;
    if (op.type !== 'editDrop') return OP_LABELS[op.type];
    const fields = EDITABLE_FIELDS.filter(
      (field) => op.patch[field] !== undefined
    ).map((field) => FIELD_LABELS[field] ?? 'Field');
    return fields.length > 0 ? fields.join(', ') : OP_LABELS.editDrop;
  };

  const conflictFieldSummary = (conflict: SharedConflict): string => {
    const first = conflict.conflictedFields[0];
    if (!first) return 'Changed by crew';
    return `${FIELD_LABELS[first] ?? 'Field'} changed`;
  };

  const keepLatest = async (conflictId: string) => {
    if (conflictBusyId !== null) return;
    conflictBusyId = conflictId;
    conflictFeedback = null;
    await shared.resolveConflictKeepLatest(conflictId);
    conflictBusyId = null;
  };

  const reapply = async (conflictId: string) => {
    if (conflictBusyId !== null) return;
    conflictBusyId = conflictId;
    conflictFeedback = null;
    const outcome = await shared.resolveConflictReapply(conflictId);
    conflictBusyId = null;
    if (outcome.kind === 'ok') conflictFeedback = 'Edit reapplied';
    else if (outcome.kind === 'deleted') conflictFeedback = 'Drop removed';
    else conflictFeedback = "Couldn't reapply";
  };
</script>

<Sheet
  open={open && session !== null}
  {onclose}
  {returnFocus}
  {notice}
  footer={session !== null ? actions : undefined}
>
  {#snippet title()}Crew{/snippet}

  {#if session}
    <div class="grid gap-4">
      <div
        class="flex min-h-6 items-center justify-between gap-2 text-base font-medium"
      >
        <p role="status" class="flex items-center gap-2">
          <span class="size-2 rounded-full {statusDot}" aria-hidden="true"
          ></span>
          <span>{statusText}</span>
        </p>
        <p class="text-sm text-muted-foreground tabular-nums">
          {shared.pendingCount > 0
            ? `${String(shared.pendingCount)} pending`
            : ''}
        </p>
      </div>

      <section aria-labelledby="crew-invite-heading" class="grid gap-2">
        <div class="flex min-h-6 items-baseline justify-between gap-2">
          <h3 id="crew-invite-heading" class="text-base font-semibold">
            Invite code
          </h3>
          <p
            role={inviteFeedback ? 'status' : undefined}
            class={[
              'truncate text-sm font-medium',
              inviteFeedback?.error
                ? 'text-destructive'
                : 'text-muted-foreground'
            ]}
          >
            {inviteFeedback?.text ?? ''}
          </p>
        </div>
        <div
          class="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-card px-3 py-2"
        >
          <p
            data-invite-code
            class="text-title font-semibold tracking-widest tabular-nums"
          >
            {formattedCode}
          </p>
          {#if isHost}
            <UiButton
              size="compact"
              variant="outline"
              class={BORDERED}
              aria-disabled={inviteBusy}
              onclick={() => void rotateCode()}
            >
              <Icon name="refresh" size={16} />
              New code
            </UiButton>
          {/if}
        </div>
        <UiButton
          size="compact"
          variant="primary"
          class="w-full"
          onclick={() => void shareLink()}
        >
          <Icon name="share" size={16} />
          Share link
        </UiButton>
        <div class="grid grid-cols-2 gap-2">
          <UiButton
            size="compact"
            variant="outline"
            class={BORDERED}
            onclick={() => void copyLink()}
          >
            <Icon name="copy" size={16} />
            Copy link
          </UiButton>
          <UiButton
            size="compact"
            variant="outline"
            class={BORDERED}
            onclick={() => void copyCode()}
          >
            <Icon name="copy" size={16} />
            Copy code
          </UiButton>
        </div>
      </section>

      <form
        class="grid gap-2 border-t border-border pt-3"
        onsubmit={saveName}
        novalidate
      >
        <div class="flex min-h-6 items-baseline justify-between gap-2">
          <label class="text-base font-semibold" for={NAME_ID}
            >Display name</label
          >
          <p
            role={nameFeedbackRole}
            class={[
              'truncate text-sm font-medium',
              nameFeedback?.error ? 'text-destructive' : 'text-muted-foreground'
            ]}
          >
            {nameFeedback?.text ?? ''}
          </p>
        </div>
        <div class="flex gap-2">
          <UiInput
            id={NAME_ID}
            class="min-w-0 flex-1 text-control"
            maxlength={24}
            placeholder="Crew name"
            bind:value={nameDraft}
            autocomplete="off"
            oninput={() => {
              nameFeedback = null;
            }}
          />
          <UiButton
            type="submit"
            size="compact"
            variant="outline"
            class="shrink-0 {BORDERED}"
            aria-disabled={nameBusy}>Save name</UiButton
          >
        </div>
      </form>

      <section
        aria-labelledby="crew-members-heading"
        class="grid gap-2 border-t border-border pt-3"
      >
        <h3
          id="crew-members-heading"
          class="text-base font-semibold tabular-nums"
        >
          Crew {session.memberCount}
        </h3>
        <ul
          class="max-h-48 divide-y divide-border overflow-y-auto rounded-panel border border-border bg-card"
        >
          {#each memberList as member (member.userId)}
            <li
              class="flex min-h-12 items-center justify-between gap-2 px-3 py-1.5"
            >
              <div class="min-w-0 flex-1">
                <p class="truncate text-base font-semibold">
                  {member.displayName}
                </p>
                <p class="text-sm text-muted-foreground">
                  {member.role === 'host' ? 'Host' : 'Crew'}
                </p>
              </div>
              {#if isHost && member.role !== 'host'}
                <UiButton
                  size="compact"
                  variant="destructive-ghost"
                  aria-label="Remove {member.displayName}"
                  aria-haspopup="dialog"
                  onclick={(event: MouseEvent) => {
                    if (event.currentTarget instanceof HTMLElement) {
                      removeOpener = event.currentTarget;
                    }
                    removing = member;
                  }}>Remove</UiButton
                >
              {/if}
            </li>
          {/each}
        </ul>
      </section>

      {#if shared.conflicts.length > 0}
        <section
          aria-labelledby="crew-conflicts-heading"
          class="grid gap-2 border-t border-border pt-3"
        >
          <h3 id="crew-conflicts-heading" class="text-base font-semibold">
            Edit conflict
          </h3>
          <ul class="grid gap-2">
            {#each shared.conflicts as conflict (conflict.id)}
              {@const values = conflictValues(conflict)}
              <li
                class="grid gap-2 rounded-panel border border-border bg-card p-3"
              >
                <div class="flex items-baseline justify-between gap-2">
                  <p class="truncate text-base font-semibold">
                    {conflictGearName(conflict)}
                  </p>
                  <p class="shrink-0 text-sm text-muted-foreground">
                    {conflictFieldSummary(conflict)}
                  </p>
                </div>
                {#each values as value (value.field)}
                  {#if values.length > 1}
                    <p class="text-sm font-semibold">{value.label}</p>
                  {/if}
                  <dl
                    class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm"
                    data-conflict-field={value.field}
                  >
                    <dt class="text-muted-foreground">Draft</dt>
                    <dd class="truncate font-medium" data-conflict-draft>
                      {value.draft}
                    </dd>
                    <dt class="text-muted-foreground">Crew</dt>
                    <dd class="truncate font-medium" data-conflict-crew>
                      {value.crew}
                    </dd>
                  </dl>
                {/each}
                <div class="grid grid-cols-2 gap-2">
                  <UiButton
                    size="compact"
                    variant="outline"
                    class={BORDERED}
                    aria-disabled={conflictBusyId !== null}
                    onclick={() => void reapply(conflict.id)}>Reapply</UiButton
                  >
                  <UiButton
                    size="compact"
                    variant="primary"
                    aria-disabled={conflictBusyId !== null}
                    onclick={() => void keepLatest(conflict.id)}
                    >Keep latest</UiButton
                  >
                </div>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
      {#if conflictFeedback}
        <p role="status" class="text-sm font-medium text-muted-foreground">
          {conflictFeedback}
        </p>
      {/if}

      {#if shared.recovery.length > 0}
        <section
          aria-labelledby="crew-recovery-heading"
          class="grid gap-2 border-t border-border pt-3"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 id="crew-recovery-heading" class="text-base font-semibold">
              Unsent edits
            </h3>
            <UiButton
              size="compact"
              variant="outline"
              class={BORDERED}
              onclick={() => void shared.dismissRecovery()}>Dismiss</UiButton
            >
          </div>
          <p role="status" class={PROBLEM}>
            {shared.recovery.length} unsent
          </p>
          <ul
            class="max-h-40 divide-y divide-border overflow-y-auto rounded-panel border border-border bg-card"
          >
            {#each shared.recovery as item (item.id)}
              <li
                class="flex min-h-10 items-center gap-2 px-3 py-1.5 text-sm"
                data-recovery-item
              >
                <span class="truncate font-semibold">{recoveryName(item)}</span>
                <span class="text-muted-foreground" aria-hidden="true">·</span>
                <span class="truncate text-muted-foreground"
                  >{recoveryAction(item)}</span
                >
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  {/if}

  <Confirm
    open={removing !== null}
    title="Remove {removing?.displayName ?? ''}?"
    keep="Keep member"
    go="Remove"
    busy={removeBusy}
    onkeep={() => {
      removing = null;
    }}
    ongo={() => void confirmRemove()}
    returnFocus={() => (removeOpener?.isConnected ? removeOpener : null)}
  >
    <p>Rotates invite code</p>
  </Confirm>

  <Confirm
    open={leaveOpen}
    title="Leave shared trip?"
    keep="Stay in trip"
    go="Leave trip"
    busy={leaveBusy}
    onkeep={() => {
      leaveOpen = false;
    }}
    ongo={() => void confirmLeave()}
    returnFocus={() => (leaveButton?.isConnected ? leaveButton : null)}
  >
    <p>Trip kept in Past trips</p>
  </Confirm>
</Sheet>

{#snippet actions()}
  {#if isHost}
    <UiButton
      variant="destructive"
      class="w-full"
      onclick={() => {
        onclose();
        onend();
      }}>End trip</UiButton
    >
  {:else}
    <UiButton
      attach={(node: HTMLButtonElement) => {
        leaveButton = node;
      }}
      variant="destructive"
      class="w-full"
      aria-haspopup="dialog"
      onclick={() => {
        leaveOpen = true;
      }}>Leave trip</UiButton
    >
  {/if}
{/snippet}

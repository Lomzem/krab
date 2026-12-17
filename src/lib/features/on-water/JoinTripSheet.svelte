<script lang="ts">
  import { untrack } from 'svelte';
  import {
    extractInviteCode,
    formatInviteCode,
    type CloudSync,
    type PreviewSharedOutcome,
    type SharedSessionController
  } from '#lib/features/cloud-sync/index.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import { PROBLEM } from './controls';
  import type { Notice } from './on-water.svelte';
  import Sheet from './Sheet.svelte';

  const CODE_ID = 'join-trip-code';

  let {
    open,
    cloud,
    shared,
    hasActiveSolo,
    soloTripId,
    blockedByUnsaved,
    onclose,
    onsignin,
    onjoined,
    onendcurrent,
    returnFocus,
    notice
  }: {
    open: boolean;
    cloud: CloudSync;
    shared: SharedSessionController;
    hasActiveSolo: boolean;
    soloTripId: string | null;
    blockedByUnsaved: boolean;
    onclose: () => void;
    onsignin: () => void;
    onjoined: (alreadyMember: boolean) => void;
    onendcurrent: () => void;
    returnFocus: () => HTMLElement | null | undefined;
    notice: Notice | null;
  } = $props();

  let rawCode = $state('');
  let preview = $state.raw<PreviewSharedOutcome | null>(null);
  let busy = $state<'preview' | 'join' | null>(null);
  let problem = $state<string | null>(null);
  let copyMessage = $state('');
  let autoCheckedCode = '';

  const pendingCode = $derived(shared.pendingJoin?.code ?? null);
  const effectiveCode = $derived(extractInviteCode(rawCode) ?? pendingCode);
  const displayCode = $derived(
    pendingCode ? formatInviteCode(pendingCode) : null
  );
  const currentSession = $derived(shared.session);
  const isHostOfOther = $derived(
    shared.active && currentSession?.role === 'host'
  );
  const isMemberOfOther = $derived(
    shared.active && currentSession?.role === 'member'
  );

  const errorText = (kind: string): string => {
    if (kind === 'offline') return 'Offline';
    if (kind === 'not-found') return 'Code not found';
    if (kind === 'expired') return 'Invite expired';
    if (kind === 'ended') return 'Trip ended';
    if (kind === 'removed') return 'Removed from trip';
    if (kind === 'full') return 'Crew is full';
    if (kind === 'rate-limited') return 'Too many tries';
    if (kind === 'host-must-end') return 'End current trip first';
    if (kind === 'already-in-session') return 'Already in another trip';
    return "Couldn't join trip";
  };

  const runPreview = async (code: string) => {
    if (busy !== null) return;
    const clean = extractInviteCode(code);
    if (!clean) {
      problem = 'Enter 6-character code';
      return;
    }
    busy = 'preview';
    problem = null;
    preview = null;
    const res = await shared.previewInvite(clean);
    busy = null;
    if (res.kind === 'ok' && res.alreadyMember) {
      onjoined(true);
      return;
    }
    if (res.kind === 'ok') {
      preview = res;
      return;
    }
    preview = res;
    problem = errorText(res.kind);
  };

  $effect.pre(() => {
    if (!open) {
      preview = null;
      problem = null;
      copyMessage = '';
      autoCheckedCode = '';
      return;
    }
    const pending = shared.pendingJoin?.code ?? '';
    untrack(() => {
      rawCode = pending ? formatInviteCode(pending) : '';
      preview = null;
      problem = null;
      copyMessage = '';
    });
  });

  $effect(() => {
    if (!open || !cloud.verified) return;
    const pending = pendingCode;
    if (!pending || autoCheckedCode === pending) return;
    autoCheckedCode = pending;
    void runPreview(pending);
  });

  const copyPendingCode = async () => {
    if (!displayCode) return;
    const ok = await Promise.resolve()
      .then(() => navigator.clipboard.writeText(displayCode))
      .then(
        () => true,
        () => false
      );
    copyMessage = ok ? 'Code copied' : "Couldn't copy";
  };

  const submitCode = (event: SubmitEvent) => {
    event.preventDefault();
    const clean = extractInviteCode(rawCode);
    if (!clean) {
      problem = 'Enter 6-character code';
      return;
    }
    rawCode = formatInviteCode(clean);
    void runPreview(clean);
  };

  const confirmJoin = async () => {
    if (busy !== null || blockedByUnsaved || !effectiveCode) return;
    busy = 'join';
    problem = null;
    const res = await shared.joinSession({
      code: effectiveCode,
      endSoloTripId: !shared.active && hasActiveSolo ? soloTripId : null,
      replaceSessionId: isMemberOfOther
        ? (currentSession?.sessionId ?? null)
        : null
    });
    busy = null;
    if (res.kind === 'ok') {
      onjoined(res.alreadyMember);
      return;
    }
    problem = errorText(res.kind);
    if (res.kind === 'offline') preview = { kind: 'offline' };
  };

  const cancelInvite = () => {
    if (preview?.kind !== 'offline') shared.clearPendingJoin();
    onclose();
  };

  const handleClose = () => {
    if (cloud.verified && preview?.kind !== 'offline') {
      shared.clearPendingJoin();
    }
    onclose();
  };
</script>

<Sheet {open} onclose={handleClose} {returnFocus} {notice}>
  {#snippet title()}Join trip{/snippet}

  <div class="grid gap-4">
    {#if displayCode}
      <div
        class="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-secondary px-3 py-2.5"
      >
        <div>
          <p class="text-sm text-muted-foreground">Invite code</p>
          <p class="text-title font-semibold tracking-widest tabular-nums">
            {displayCode}
          </p>
        </div>
        <UiButton
          size="compact"
          variant="outline"
          onclick={() => void copyPendingCode()}
        >
          <Icon name="copy" size={16} />
          Copy code
        </UiButton>
      </div>
      {#if copyMessage}
        <p role="status" class="text-sm font-medium text-muted-foreground">
          {copyMessage}
        </p>
      {/if}
    {/if}

    {#if !cloud.verified}
      <div class="grid gap-3">
        <p class="text-base text-muted-foreground">Sign in to join</p>
        <UiButton
          variant="primary"
          class="w-full"
          onclick={() => {
            onclose();
            onsignin();
          }}>Sign in</UiButton
        >
      </div>
    {:else}
      <form class="grid gap-3" onsubmit={submitCode} novalidate>
        <div class="grid gap-1.5">
          <label class="text-base font-semibold" for={CODE_ID}>Trip code</label>
          <UiInput
            id={CODE_ID}
            class="text-control tracking-widest uppercase tabular-nums"
            placeholder="ABC-DEF"
            bind:value={
              () => rawCode,
              (next: string) => {
                const extracted = extractInviteCode(next);
                rawCode = extracted
                  ? formatInviteCode(extracted)
                  : next.toUpperCase();
                problem = null;
              }
            }
            autocomplete="off"
            autocapitalize="characters"
            spellcheck={false}
            enterkeyhint="go"
            readonly={busy !== null}
          />
        </div>
        {#if preview?.kind !== 'ok'}
          <UiButton
            type="submit"
            variant="primary"
            aria-disabled={busy !== null}
            >{busy === 'preview' ? 'Checking' : 'Check code'}</UiButton
          >
        {/if}
      </form>

      {#if problem}
        <p role="alert" class={PROBLEM}>{problem}</p>
      {/if}

      {#if preview?.kind === 'offline'}
        <UiButton
          variant="outline"
          aria-disabled={busy !== null}
          onclick={() => {
            if (effectiveCode) void runPreview(effectiveCode);
          }}>Try again</UiButton
        >
      {:else if preview?.kind === 'ok'}
        <div
          class="grid gap-3 rounded-panel border border-border bg-secondary p-3"
        >
          <p class="text-base font-semibold tabular-nums">
            {preview.memberCount} crew · {preview.dropCount} drops
          </p>
          {#if blockedByUnsaved}
            <p role="alert" class={PROBLEM}>Save drops first</p>
          {:else if isHostOfOther}
            <p class="text-base text-muted-foreground">
              End current trip first
            </p>
            <div class="flex flex-wrap gap-2">
              <UiButton variant="outline" class="flex-1" onclick={cancelInvite}
                >Keep current trip</UiButton
              >
              <UiButton
                variant="destructive"
                class="flex-1"
                onclick={() => {
                  onclose();
                  onendcurrent();
                }}>End trip</UiButton
              >
            </div>
          {:else if isMemberOfOther}
            <p class="text-base text-muted-foreground">
              Leaves current shared trip
            </p>
            <div class="flex flex-wrap gap-2">
              <UiButton
                variant="outline"
                class="flex-1"
                aria-disabled={busy !== null}
                onclick={cancelInvite}>Keep current trip</UiButton
              >
              <UiButton
                variant="primary"
                class="flex-1"
                aria-disabled={busy !== null}
                onclick={() => void confirmJoin()}
                >{busy === 'join' ? 'Switching' : 'Switch trip'}</UiButton
              >
            </div>
          {:else if hasActiveSolo}
            <p class="text-base text-muted-foreground">
              Current trip moves to Past
            </p>
            <div class="flex flex-wrap gap-2">
              <UiButton
                variant="outline"
                class="flex-1"
                aria-disabled={busy !== null}
                onclick={cancelInvite}>Keep current trip</UiButton
              >
              <UiButton
                variant="primary"
                class="flex-1"
                aria-disabled={busy !== null}
                onclick={() => void confirmJoin()}
                >{busy === 'join'
                  ? 'Joining'
                  : 'End current trip and join'}</UiButton
              >
            </div>
          {:else}
            <div class="flex flex-wrap gap-2">
              <UiButton
                variant="outline"
                class="flex-1"
                aria-disabled={busy !== null}
                onclick={cancelInvite}>Cancel</UiButton
              >
              <UiButton
                variant="primary"
                class="flex-1"
                aria-disabled={busy !== null}
                onclick={() => void confirmJoin()}
                >{busy === 'join' ? 'Joining' : 'Join trip'}</UiButton
              >
            </div>
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</Sheet>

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

  const FORM_ID = 'join-trip-form';
  const BORDERED = 'border border-input';

  let rawCode = $state('');
  let preview = $state.raw<PreviewSharedOutcome | null>(null);
  let previewCode = $state<string | null>(null);
  let busy = $state<'preview' | 'join' | null>(null);
  let problem = $state<string | null>(null);
  let copyMessage = $state('');
  let changingCode = $state(false);
  let autoCheckedCode = '';
  let cooldownNow = $state(Date.now());

  const canJoinDirect = $derived(cloud.verified || cloud.guestEligible);
  const cooldownSeconds = $derived(
    Math.max(0, Math.ceil((shared.joinCooldownUntil - cooldownNow) / 1000))
  );
  const inCooldown = $derived(cooldownSeconds > 0);
  const pendingCode = $derived(shared.pendingJoin?.code ?? null);
  const typedCode = $derived(extractInviteCode(rawCode));
  const displayCode = $derived(
    pendingCode ? formatInviteCode(pendingCode) : null
  );
  const showInvite = $derived(displayCode !== null && !changingCode);
  const currentSession = $derived(shared.session);
  const isHostOfOther = $derived(
    shared.active && currentSession?.role === 'host'
  );
  const isMemberOfOther = $derived(
    shared.active && currentSession?.role === 'member'
  );
  const readyPreview = $derived(
    preview?.kind === 'ok' && previewCode !== null && previewCode === typedCode
      ? preview
      : null
  );
  const checkingInvite = $derived(
    showInvite &&
      canJoinDirect &&
      readyPreview === null &&
      !inCooldown &&
      problem === null &&
      (busy === 'preview' || preview === null)
  );
  const hasFooter = $derived(
    !canJoinDirect ? cloud.canShare : readyPreview === null || !blockedByUnsaved
  );

  const dropsText = (count: number) =>
    `${String(count)} ${count === 1 ? 'drop' : 'drops'}`;

  const errorText = (kind: string): string => {
    if (kind === 'offline') return 'Offline';
    if (kind === 'not-found') return 'Code not found';
    if (kind === 'expired') return 'Invite expired';
    if (kind === 'ended') return 'Trip ended';
    if (kind === 'source-ended') return 'Sync current trip first';
    if (kind === 'removed') return 'Removed from trip';
    if (kind === 'left') return 'Left trip';
    if (kind === 'full') return 'Crew is full';
    if (kind === 'rate-limited') return 'Too many tries';
    if (kind === 'host-must-end') return 'End current trip first';
    if (kind === 'already-in-session') return 'Already in another trip';
    return "Couldn't join trip";
  };

  const clearPreview = () => {
    preview = null;
    previewCode = null;
  };

  const runPreview = async (code: string) => {
    if (busy !== null || inCooldown) return;
    const clean = extractInviteCode(code);
    if (!clean) {
      problem = 'Enter 6-character code';
      return;
    }
    busy = 'preview';
    problem = null;
    clearPreview();
    const res = await shared.previewInvite(clean);
    busy = null;
    cooldownNow = Date.now();
    if (!open) return;
    if (res.kind === 'ok' && res.alreadyMember) {
      onjoined(true);
      return;
    }
    if (typedCode !== clean) return;
    preview = res;
    previewCode = clean;
    if (res.kind !== 'ok') problem = errorText(res.kind);
  };

  $effect.pre(() => {
    if (!open) {
      clearPreview();
      problem = null;
      copyMessage = '';
      changingCode = false;
      autoCheckedCode = '';
      return;
    }
    const pending = shared.pendingJoin?.code ?? '';
    untrack(() => {
      rawCode = pending ? formatInviteCode(pending) : '';
      clearPreview();
      problem = null;
      copyMessage = '';
      changingCode = false;
      cooldownNow = Date.now();
    });
  });

  $effect(() => {
    if (!open || shared.joinCooldownUntil <= Date.now()) return;
    cooldownNow = Date.now();
    const timer = setInterval(() => {
      cooldownNow = Date.now();
      if (cooldownNow >= shared.joinCooldownUntil) clearInterval(timer);
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  });

  $effect(() => {
    if (!open || !canJoinDirect) return;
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

  const setRawCode = (next: string) => {
    const extracted = extractInviteCode(next);
    rawCode = extracted ? formatInviteCode(extracted) : next.toUpperCase();
    if (extracted !== previewCode) clearPreview();
    problem = null;
  };

  const submitCode = (event: SubmitEvent) => {
    event.preventDefault();
    const clean = typedCode;
    if (!clean) {
      problem = 'Enter 6-character code';
      return;
    }
    rawCode = formatInviteCode(clean);
    void runPreview(clean);
  };

  const confirmJoin = async () => {
    const target = readyPreview;
    const code = target ? previewCode : null;
    if (
      busy !== null ||
      blockedByUnsaved ||
      inCooldown ||
      code === null ||
      target === null
    ) {
      return;
    }
    busy = 'join';
    problem = null;
    const res = await shared.joinSession({
      code,
      targetSessionId: target.sessionId,
      endSoloTripId: !shared.active && hasActiveSolo ? soloTripId : null,
      replaceSessionId: isMemberOfOther
        ? (currentSession?.sessionId ?? null)
        : null
    });
    busy = null;
    cooldownNow = Date.now();
    if (!open) return;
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
    if (canJoinDirect && preview?.kind !== 'offline') {
      shared.clearPendingJoin();
    }
    onclose();
  };
</script>

<Sheet
  {open}
  onclose={handleClose}
  {returnFocus}
  {notice}
  footer={hasFooter ? actions : undefined}
>
  {#snippet title()}Join trip{/snippet}

  <div class="grid gap-4">
    {#if showInvite}
      <div class="grid gap-2 rounded-panel border border-border bg-card p-3">
        <div class="flex min-h-5 items-baseline justify-between gap-2">
          <p class="text-sm text-muted-foreground">Invite code</p>
          <p
            role="status"
            class="truncate text-sm font-medium text-muted-foreground"
          >
            {copyMessage}
          </p>
        </div>
        <p
          data-invite-code
          class="text-title font-semibold tracking-widest tabular-nums"
        >
          {displayCode}
        </p>
        <div class={['grid gap-2', canJoinDirect && 'min-[23rem]:grid-cols-2']}>
          <UiButton
            size="compact"
            variant="outline"
            class={BORDERED}
            onclick={() => void copyPendingCode()}
          >
            <Icon name="copy" size={16} />
            Copy code
          </UiButton>
          {#if canJoinDirect}
            <UiButton
              size="compact"
              variant="outline"
              class={BORDERED}
              aria-disabled={busy !== null}
              onclick={() => {
                if (busy !== null) return;
                changingCode = true;
                rawCode = '';
                clearPreview();
                problem = null;
              }}
            >
              <Icon name="edit" size={16} />
              Change code
            </UiButton>
          {/if}
        </div>
      </div>
    {/if}

    {#if !canJoinDirect}
      <p class="text-base text-muted-foreground">Sign in to join</p>
    {:else}
      {#if !showInvite}
        <form
          id={FORM_ID}
          class="grid gap-1.5"
          onsubmit={submitCode}
          novalidate
        >
          <label class="text-base font-semibold" for={CODE_ID}>Trip code</label>
          <UiInput
            id={CODE_ID}
            class="text-control tracking-widest uppercase tabular-nums"
            placeholder="ABC-DEF"
            bind:value={() => rawCode, setRawCode}
            autocomplete="off"
            autocapitalize="characters"
            spellcheck={false}
            enterkeyhint="go"
            readonly={busy !== null}
          />
        </form>
      {/if}

      {#if inCooldown}
        <p role="alert" class={PROBLEM}>
          Too many tries · {cooldownSeconds}s
        </p>
      {:else if problem}
        <p role="alert" class={PROBLEM}>{problem}</p>
      {/if}

      {#if readyPreview}
        <div class="grid gap-2 rounded-panel border border-border bg-card p-3">
          <p class="text-base font-semibold tabular-nums">
            {readyPreview.memberCount} crew · {dropsText(
              readyPreview.dropCount
            )}
          </p>
          {#if blockedByUnsaved}
            <p role="alert" class={PROBLEM}>Save drops first</p>
          {:else if isHostOfOther}
            <p class="text-base text-muted-foreground">
              End current trip first
            </p>
          {:else if isMemberOfOther}
            <p class="text-base text-muted-foreground">
              Leaves current shared trip
            </p>
          {:else if hasActiveSolo}
            <p class="text-base text-muted-foreground">
              Current trip moves to Past
            </p>
          {/if}
        </div>
      {:else if checkingInvite}
        <div class="grid gap-2 rounded-panel border border-border bg-card p-3">
          <p class="text-base font-semibold text-muted-foreground">
            Checking code
          </p>
        </div>
      {/if}

      {#if !cloud.verified && cloud.canShare && !shared.active}
        <UiButton
          variant="outline"
          size="compact"
          class="w-full {BORDERED}"
          aria-disabled={busy === 'join'}
          onclick={() => {
            if (busy === 'join') return;
            onclose();
            onsignin();
          }}>Sign in</UiButton
        >
      {/if}
    {/if}
  </div>
</Sheet>

{#snippet keepCurrent()}
  <UiButton
    variant="outline"
    class="w-full {BORDERED}"
    aria-disabled={busy !== null}
    onclick={cancelInvite}>Keep current trip</UiButton
  >
{/snippet}

{#snippet actions()}
  {#if !canJoinDirect}
    {#if cloud.canShare}
      <UiButton
        variant="primary"
        class="w-full"
        onclick={() => {
          onclose();
          onsignin();
        }}>Sign in</UiButton
      >
    {/if}
  {:else if preview?.kind === 'offline'}
    <UiButton
      variant="outline"
      class="w-full {BORDERED}"
      aria-disabled={busy !== null || inCooldown}
      onclick={() => {
        if (typedCode) void runPreview(typedCode);
      }}>Try again</UiButton
    >
  {:else if readyPreview === null}
    <UiButton
      type={showInvite ? 'button' : 'submit'}
      form={showInvite ? undefined : FORM_ID}
      variant="primary"
      class="w-full"
      aria-disabled={busy !== null || inCooldown}
      onclick={() => {
        if (showInvite && typedCode) void runPreview(typedCode);
      }}>{busy === 'preview' ? 'Checking' : 'Check code'}</UiButton
    >
  {:else if isHostOfOther}
    <div class="grid w-full gap-2">
      <UiButton
        variant="destructive"
        class="w-full"
        onclick={() => {
          onclose();
          onendcurrent();
        }}>End trip</UiButton
      >
      {@render keepCurrent()}
    </div>
  {:else if isMemberOfOther}
    <div class="grid w-full gap-2">
      <UiButton
        variant="primary"
        class="w-full"
        aria-disabled={busy !== null || inCooldown}
        onclick={() => void confirmJoin()}
        >{busy === 'join' ? 'Switching' : 'Switch trip'}</UiButton
      >
      {@render keepCurrent()}
    </div>
  {:else if hasActiveSolo}
    <div class="grid w-full gap-2">
      <UiButton
        variant="primary"
        class="w-full"
        aria-disabled={busy !== null || inCooldown}
        onclick={() => void confirmJoin()}
        >{busy === 'join' ? 'Joining' : 'End current trip and join'}</UiButton
      >
      {@render keepCurrent()}
    </div>
  {:else}
    <div class="grid w-full grid-cols-2 gap-2">
      <UiButton
        variant="outline"
        class={BORDERED}
        aria-disabled={busy !== null}
        onclick={cancelInvite}>Cancel</UiButton
      >
      <UiButton
        variant="primary"
        aria-disabled={busy !== null || inCooldown}
        onclick={() => void confirmJoin()}
        >{busy === 'join' ? 'Joining' : 'Join trip'}</UiButton
      >
    </div>
  {/if}
{/snippet}

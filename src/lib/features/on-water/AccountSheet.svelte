<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { onMount, tick, untrack } from 'svelte';
  import type { OfflineAccess } from '#lib/features/app-shell/index.js';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type {
    AuthProblem,
    CloudStatus,
    CloudSync,
    Provider,
    SharedSessionController
  } from '#lib/features/cloud-sync/index.js';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import Confirm from './Confirm.svelte';
  import { PROBLEM } from './controls';
  import Sheet from './Sheet.svelte';

  const EMAIL_ID = 'account-email';
  const CODE_ID = 'account-code';
  const PROBLEM_ID = 'account-problem';
  const CHECK_ID = 'account-check';
  const BACK_UP_ID = 'account-back-up';
  const RETRY_SIGN_OUT_ID = 'retry-sign-out';

  type Busy = 'check' | 'send' | 'verify' | Provider | 'sign-out' | null;
  type PendingSignIn =
    | { readonly kind: 'social'; readonly provider: Provider }
    | { readonly kind: 'send' }
    | { readonly kind: 'check' };
  type Problem =
    | AuthProblem
    | 'check-failed'
    | 'no-email'
    | 'short-code'
    | 'send-failed';

  const SIGN_IN: Record<Provider, { label: string; mark: string }> = {
    google: { label: 'Continue with Google', mark: '/icons/google.svg' },
    facebook: { label: 'Continue with Facebook', mark: '/icons/facebook.svg' }
  };

  const PROBLEMS: Record<Problem, string> = {
    'check-failed': "Couldn't check account",
    'different-account': 'Another account is active',
    'session-conflict': 'Session already open',
    'email-required': 'Verify email to continue',
    'no-email': 'Enter an email address',
    'short-code': 'Enter the 6-digit code',
    'send-failed': "Couldn't send code",
    email: 'Check the email address',
    code: 'Wrong code',
    expired: 'Code expired',
    busy: 'Too many tries',
    offline: 'No connection',
    failed: "Couldn't sign in"
  };

  let {
    open,
    offline,
    cloud,
    shared = null,
    onshare,
    onjoin,
    oncrew,
    onclose,
    returnFocus
  }: {
    open: boolean;
    offline: OfflineAccess;
    cloud: CloudSync;
    shared?: SharedSessionController | null;
    onshare?: () => void;
    onjoin?: () => void;
    oncrew?: () => void;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
  } = $props();

  let destination = $state('');
  let email = $state('');
  let code = $state('');
  let busy = $state<Busy>(null);
  let problem = $state<Problem | 'no-session' | null>(null);
  let signOutConfirm = $state(false);
  let signOutButton = $state<HTMLButtonElement>();
  let pendingSignIn = $state.raw<PendingSignIn | null>(null);
  let signInOpener: HTMLElement | null = null;

  const status = $derived<CloudStatus>(cloud.status);
  const activeGuest = $derived(Boolean(shared?.active && shared.isGuest));
  const showSharedSignedOut = $derived(
    cloud.sharedConfigured && !cloud.expired
  );
  const codeReady = $derived(/^\d{6}$/.test(code));
  const emailInvalid = $derived(problem === 'email' || problem === 'no-email');
  const codeInvalid = $derived(
    problem === 'short-code' || problem === 'code' || problem === 'expired'
  );
  const signingOut = $derived(busy === 'sign-out' || cloud.signOutFailed);
  const sessionConflict = $derived(
    problem === 'session-conflict' || problem === 'different-account'
  );
  const backupText = $derived.by(() => {
    if (cloud.checking) return 'Checking account';
    if (status.kind !== 'signed-in') return '';
    if (cloud.rememberedOnly)
      return status.phase === 'offline' ? 'Offline' : "Couldn't check account";
    if (status.phase === 'syncing') return 'Backing up';
    if (status.phase === 'error') return 'Backup failed';
    if (status.pending === 0) return 'Backed up';
    return status.phase === 'offline' ? 'Offline' : 'Not backed up';
  });

  $effect.pre(() => {
    if (!open) {
      code = '';
      problem = null;
      pendingSignIn = null;
      return;
    }
    untrack(() => {
      void offline.refresh();
      cloud.openAccount();
      if (shared && shared.pendingRevocationCount > 0) {
        void shared.drainPendingRevocations();
      }
    });
  });

  $effect(() => {
    if (!activeGuest) pendingSignIn = null;
  });

  $effect.pre(() => {
    if (status.kind !== 'signed-in' && !cloud.signOutFailed) return;
    destination = '';
    email = '';
    code = '';
    problem = null;
  });

  const focus = async (id: string) => {
    await tick();
    if (open) document.getElementById(id)?.focus();
  };

  $effect(() => {
    if (busy !== 'check' || cloud.checking) return;
    busy = null;
    if (!open) return;
    if (status.kind === 'signed-out' && sessionConflict) {
      void focus(CHECK_ID);
      return;
    }
    if (
      status.kind === 'signed-out' &&
      !cloud.expired &&
      !cloud.signOutFailed
    ) {
      problem = cloud.noSession ? 'no-session' : 'check-failed';
      void focus(CHECK_ID);
      return;
    }
    void focus(status.kind === 'signed-in' ? BACK_UP_ID : EMAIL_ID);
  });

  const social = async (provider: Provider, returning = false) => {
    if (busy) return;
    busy = provider;
    problem = null;
    const result = returning
      ? await cloud.finishSocial()
      : await cloud.startSocial(provider);
    problem = result === 'email' ? 'failed' : result;
    if (returning) await goto(resolve('/'), { shallow: true, replace: true });
    if (!problem && status.kind === 'signed-in') await focus(BACK_UP_ID);
    if (problem === 'email-required') await focus(EMAIL_ID);
    if (sessionConflict) await focus(PROBLEM_ID);
    busy = null;
  };

  onMount(() => {
    if (cloud.returningProvider) void social(cloud.returningProvider, true);
  });

  const send = async () => {
    if (busy) return;
    const address = destination || email.trim();
    busy = 'send';
    problem = null;
    const failure = await cloud.sendCode(address);
    busy = null;
    if (status.kind === 'signed-in') {
      await focus(BACK_UP_ID);
      return;
    }
    if (failure) {
      problem = failure === 'failed' ? 'send-failed' : failure;
      if (sessionConflict) await focus(PROBLEM_ID);
      else await focus(destination ? CODE_ID : EMAIL_ID);
      return;
    }
    code = '';
    destination = address;
    await focus(CODE_ID);
  };

  const verify = async () => {
    if (!codeReady) {
      problem = 'short-code';
      await focus(CODE_ID);
      return;
    }
    busy = 'verify';
    problem = null;
    problem = await cloud.verifyCode(code);
    busy = null;
    if (sessionConflict) await focus(PROBLEM_ID);
    else await focus(problem ? CODE_ID : BACK_UP_ID);
  };

  const runSignIn = (action: PendingSignIn) => {
    if (action.kind === 'social') {
      void social(action.provider);
      return;
    }
    if (action.kind === 'send') {
      void send();
      return;
    }
    if (busy) return;
    busy = 'check';
    cloud.openAccount(true);
  };

  const requestSignIn = (
    action: PendingSignIn,
    opener?: HTMLElement | null
  ) => {
    if (busy) return;
    if (activeGuest) {
      signInOpener =
        opener ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      pendingSignIn = action;
      return;
    }
    runSignIn(action);
  };

  const confirmGuestSignIn = () => {
    const action = pendingSignIn;
    pendingSignIn = null;
    if (action) runSignIn(action);
  };

  const submit = (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault();
    if (busy) return;
    if (destination) {
      void verify();
    } else if (!email.trim() || !event.currentTarget.checkValidity()) {
      problem = email.trim() ? 'email' : 'no-email';
      void focus(EMAIL_ID);
    } else {
      requestSignIn(
        { kind: 'send' },
        event.submitter instanceof HTMLElement ? event.submitter : null
      );
    }
  };

  const changeEmail = async () => {
    if (busy) return;
    problem = null;
    destination = '';
    code = '';
    await focus(EMAIL_ID);
  };

  const signOut = async () => {
    if (busy) return;
    signOutConfirm = false;
    busy = 'sign-out';
    await cloud.signOut();
    busy = null;
    if (cloud.signOutFailed) await focus(RETRY_SIGN_OUT_ID);
    else await changeEmail();
  };

  const requestSignOut = () => {
    if (busy) return;
    if (shared && shared.pendingCount > 0) {
      signOutConfirm = true;
      return;
    }
    void signOut();
  };

  const label = 'text-base font-semibold';
</script>

<Sheet
  {open}
  {onclose}
  {returnFocus}
  footer={!signingOut && status.kind === 'signed-in' ? actions : undefined}
>
  {#snippet title()}Account{/snippet}

  {#if status.kind === 'unconfigured'}
    <p class="text-base text-muted-foreground">Cloud sync unavailable</p>
    {#if showSharedSignedOut}
      {@render sharedSection(false)}
    {/if}
  {:else if signingOut}
    {#if busy === 'sign-out'}
      <p role="status">Signing out</p>
    {:else}
      <div class="grid gap-3">
        <p role="alert" class={PROBLEM}>Sign-out incomplete</p>
        <p>Trip backup stopped</p>
        <UiButton
          id={RETRY_SIGN_OUT_ID}
          variant="primary"
          onclick={() => void signOut()}
        >
          Retry sign-out
        </UiButton>
      </div>
    {/if}
  {:else if status.kind === 'signed-in'}
    {#if cloud.rememberedOnly && !status.email}
      <p class="mb-4 font-semibold">Remembered on this phone</p>
    {/if}
    <dl class="grid gap-4">
      {#if status.email}
        <div class="grid gap-1">
          <dt class="text-sm font-medium text-muted-foreground">
            {cloud.rememberedOnly || cloud.checking
              ? 'Remembered on this phone'
              : 'Email'}
          </dt>
          <dd class="text-control font-semibold break-all">{status.email}</dd>
        </div>
      {/if}
      <div
        class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 border-t border-border pt-4"
      >
        <dt class="text-base text-muted-foreground">Trip backup</dt>
        <dd class="text-base font-semibold" role="status">{backupText}</dd>
      </div>
    </dl>
    {#if cloud.sharedConfigured}
      {@render sharedSection(true)}
    {/if}
  {:else if cloud.checking}
    <p role="status">Checking account</p>
  {:else}
    <form class="mx-auto grid max-w-md gap-3" onsubmit={submit} novalidate>
      {#if !destination}
        {#if cloud.expired}
          <p class="text-control font-semibold" role="status">
            Session expired
          </p>
        {/if}
        {#if cloud.providers.length > 0}
          <div class="grid gap-3">
            {#each cloud.providers as provider (provider)}
              <Button
                type="button"
                class={[
                  'flex min-h-13 touch-manipulation items-center justify-center gap-2.5 rounded-control bg-provider px-3 py-3 text-control font-medium text-provider-foreground not-aria-disabled:hover:brightness-95 not-aria-disabled:active:brightness-90 aria-disabled:opacity-60',
                  FOCUS,
                  PRESS
                ]}
                aria-disabled={busy !== null}
                onclick={(event: MouseEvent) => {
                  requestSignIn(
                    { kind: 'social', provider },
                    event.currentTarget instanceof HTMLElement
                      ? event.currentTarget
                      : null
                  );
                }}
              >
                <img
                  src={SIGN_IN[provider].mark}
                  alt=""
                  width="20"
                  height="20"
                  class="size-5 shrink-0 object-contain"
                />
                <span
                  >{busy === provider
                    ? 'Signing in'
                    : SIGN_IN[provider].label}</span
                >
              </Button>
            {/each}
          </div>
        {/if}
        <div class="grid gap-2">
          <label class={label} for={EMAIL_ID}>Email</label>
          <UiInput
            id={EMAIL_ID}
            class="text-control"
            type="email"
            placeholder="name@example.com"
            bind:value={email}
            autocomplete="email"
            autocapitalize="off"
            spellcheck="false"
            inputmode="email"
            enterkeyhint="send"
            readonly={busy !== null}
            oninput={() => (problem = null)}
            aria-invalid={emailInvalid ? 'true' : undefined}
            aria-describedby={emailInvalid ? PROBLEM_ID : undefined}
          />
        </div>
      {:else}
        <p class="pb-1 text-base text-muted-foreground">
          Code sent to <span class="font-medium break-all text-foreground"
            >{destination}</span
          >
        </p>
        <div class="grid gap-2">
          <label class={label} for={CODE_ID}>6-digit code</label>
          <UiInput
            id={CODE_ID}
            class="text-control tracking-widest tabular-nums"
            bind:value={
              () => code, (next: string) => (code = next.replace(/[\s-]/g, ''))
            }
            autocomplete="one-time-code"
            inputmode="numeric"
            readonly={busy !== null}
            oninput={() => (problem = null)}
            enterkeyhint="done"
            aria-invalid={codeInvalid ? 'true' : undefined}
            aria-describedby={codeInvalid ? PROBLEM_ID : undefined}
          />
        </div>
      {/if}
      <div id="clerk-captcha" class="empty:hidden"></div>
      {#if problem && problem !== 'no-session'}
        <p id={PROBLEM_ID} class={PROBLEM} role="alert" tabindex="-1">
          {PROBLEMS[problem]}
        </p>
      {/if}
      {#if sessionConflict}
        <UiButton
          type="button"
          aria-disabled={busy !== null}
          onclick={() => void signOut()}>Sign out</UiButton
        >
      {/if}
      {#if !destination}
        <UiButton
          type="submit"
          variant={email.trim() ? 'primary' : 'outline'}
          aria-disabled={busy !== null}
          >{busy === 'send' ? 'Sending' : 'Send code'}</UiButton
        >
      {:else}
        <UiButton
          type="submit"
          variant="primary"
          aria-disabled={busy !== null || !codeReady}
          >{busy === 'verify' ? 'Checking' : 'Verify'}</UiButton
        >
        <div class="flex flex-wrap gap-2">
          <UiButton
            type="button"
            size="compact"
            class="grow"
            aria-disabled={busy !== null}
            onclick={() => void send()}
            >{busy === 'send' ? 'Sending' : 'Resend code'}</UiButton
          >
          <UiButton
            type="button"
            size="compact"
            class="grow"
            aria-disabled={busy !== null}
            onclick={() => void changeEmail()}>Change email</UiButton
          >
        </div>
      {/if}
      {#if sessionConflict || (!destination && !cloud.expired)}
        {#if problem === 'no-session'}
          <p role="status" class="text-center">No session found</p>
        {/if}
        <Button
          id={CHECK_ID}
          type="button"
          class={[
            'min-h-11 touch-manipulation rounded-control px-3 py-2 text-base font-medium text-muted-foreground underline underline-offset-4 aria-disabled:opacity-60',
            FOCUS,
            PRESS
          ]}
          aria-disabled={busy !== null}
          onclick={(event: MouseEvent) => {
            requestSignIn(
              { kind: 'check' },
              event.currentTarget instanceof HTMLElement
                ? event.currentTarget
                : null
            );
          }}>Check existing session</Button
        >
      {/if}
    </form>
    {#if !destination && showSharedSignedOut}
      <div class="mx-auto max-w-md">
        {@render sharedSection(false)}
      </div>
    {/if}
  {/if}
  {#if offline.status}
    <div
      class="mx-auto mt-4 flex max-w-md flex-wrap items-center justify-between gap-2 border-t border-border pt-3"
    >
      <p role="status" class="text-base text-muted-foreground">
        {#if offline.status === 'ready'}
          Krab opens offline
        {:else if offline.status === 'failed'}
          Can't reopen offline
        {:else}
          Preparing offline access
        {/if}
      </p>
      {#if offline.status === 'failed'}
        <UiButton size="compact" onclick={() => void offline.refresh(true)}
          >Retry</UiButton
        >
      {/if}
    </div>
  {/if}
  <Confirm
    open={signOutConfirm}
    title="Unsent crew edits?"
    keep="Stay signed in"
    go="Sign out"
    onkeep={() => {
      signOutConfirm = false;
    }}
    ongo={() => void signOut()}
    returnFocus={() => (signOutButton?.isConnected ? signOutButton : null)}
  >
    <p>Pending edits stay unsent</p>
  </Confirm>
  <Confirm
    open={pendingSignIn !== null}
    title="Leave shared trip?"
    keep="Stay in trip"
    go="Leave trip"
    onkeep={() => {
      pendingSignIn = null;
    }}
    ongo={confirmGuestSignIn}
    returnFocus={() => (signInOpener?.isConnected ? signInOpener : null)}
  >
    <p>Trip kept in Past trips</p>
  </Confirm>
</Sheet>

{#snippet sharedSection(allowShare: boolean)}
  {@const showCrew = Boolean(shared?.active && shared.session)}
  {@const showShare = !showCrew && allowShare && cloud.canShare}
  {@const showJoin =
    !showCrew && cloud.canJoin && (allowShare || cloud.guestEligible)}
  {@const showRecovery = Boolean(shared && shared.recovery.length > 0)}
  {#if showCrew || showShare || showJoin || showRecovery}
    <div class="mt-4 grid gap-3 border-t border-border pt-4">
      <p class="text-base font-semibold">Shared trip</p>
      {#if showCrew && shared?.session}
        <UiButton
          size="compact"
          variant="outline"
          aria-haspopup="dialog"
          onclick={() => {
            onclose();
            oncrew?.();
          }}>Crew {shared.session.memberCount}</UiButton
        >
      {:else if showShare || showJoin}
        <div class="flex flex-wrap gap-2">
          {#if showShare}
            <UiButton
              size="compact"
              variant="outline"
              class="flex-1"
              aria-haspopup="dialog"
              onclick={() => {
                onclose();
                onshare?.();
              }}>Share trip</UiButton
            >
          {/if}
          {#if showJoin}
            <UiButton
              size="compact"
              variant="outline"
              class="flex-1"
              aria-haspopup="dialog"
              onclick={() => {
                onclose();
                onjoin?.();
              }}>Join trip</UiButton
            >
          {/if}
        </div>
      {/if}
      {#if showRecovery && shared}
        <div
          role="status"
          class="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-secondary p-3"
        >
          <p class="font-semibold text-destructive">
            Unsent edits · {shared.recovery.length}
          </p>
          <UiButton
            size="compact"
            variant="outline"
            onclick={() => void shared.dismissRecovery()}>Dismiss</UiButton
          >
        </div>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet actions()}
  {#if status.kind === 'signed-in'}
    <UiButton
      id={BACK_UP_ID}
      variant="primary"
      class="flex-[1_1_7rem]"
      aria-disabled={cloud.checking || status.phase === 'syncing'}
      onclick={() => {
        if (!cloud.checking && status.phase !== 'syncing') void cloud.syncNow();
      }}>{cloud.rememberedOnly ? 'Retry connection' : 'Back up now'}</UiButton
    >
    <UiButton
      attach={(node: HTMLButtonElement) => {
        signOutButton = node;
      }}
      variant="outline"
      class="grow"
      aria-disabled={busy !== null}
      onclick={requestSignOut}>Sign out</UiButton
    >
  {/if}
{/snippet}

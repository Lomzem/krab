<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { onMount, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type {
    AuthProblem,
    CloudStatus,
    CloudSync,
    Provider
  } from '#lib/features/cloud-sync/index.js';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import { PROBLEM } from './controls';
  import Sheet from './Sheet.svelte';

  const FORM_ID = 'account-form';
  const EMAIL_ID = 'account-email';
  const CODE_ID = 'account-code';
  const PROBLEM_ID = 'account-problem';
  const SYNC_NOW_ID = 'account-sync-now';
  const CODE_LENGTH = 6;

  type Step = 'email' | 'code';
  type Busy = 'send' | 'verify' | Provider | 'sign-out' | null;
  type Problem = AuthProblem | 'no-email' | 'short-code' | 'send-failed';

  const SIGN_IN: Record<Provider, { label: string; mark: string }> = {
    google: { label: 'Continue with Google', mark: '/icons/google.png' },
    facebook: { label: 'Continue with Facebook', mark: '/icons/facebook.svg' }
  };

  const PROBLEMS: Record<Problem, string> = {
    'email-required': 'Verify email to continue',
    'no-email': 'Enter an email address',
    'short-code': 'Enter the 6 digit code',
    'send-failed': "Couldn't send code",
    email: 'Check the email address',
    code: 'Wrong code',
    expired: 'Code expired',
    busy: 'Too many tries',
    offline: 'No connection',
    failed: "Couldn't sign in"
  };

  const SYNC_TEXT = {
    syncing: 'Syncing',
    offline: 'Offline',
    error: 'Sync failed'
  } as const;

  let {
    open,
    cloud,
    onclose,
    returnFocus
  }: {
    open: boolean;
    cloud: CloudSync;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
  } = $props();

  let step = $state<Step>('email');
  let email = $state('');
  let code = $state('');
  let busy = $state<Busy>(null);
  let problem = $state<Problem | null>(null);

  const status = $derived<CloudStatus>(cloud.status);
  const codeReady = $derived(
    code.trim().length === CODE_LENGTH && /^\d+$/.test(code.trim())
  );
  const syncText = $derived.by(() => {
    if (status.kind !== 'signed-in') return '';
    if (status.phase !== 'idle') return SYNC_TEXT[status.phase];
    return status.pending > 0 ? 'Pending changes' : 'Synced';
  });

  $effect.pre(() => {
    if (!open) return;
    untrack(() => {
      problem = null;
      code = '';
      if (busy === null) step = 'email';
    });
  });

  const focus = async (id: string) => {
    await tick();
    document.getElementById(id)?.focus();
  };

  const social = async (provider: Provider, returning = false) => {
    if (busy) return;
    busy = provider;
    problem = null;
    if (returning) {
      problem = await cloud.finishSocial();
      await goto(resolve('/'), { shallow: true, replace: true });
      if (!problem && open) await focus(SYNC_NOW_ID);
      if (problem === 'email-required' && open) await focus(EMAIL_ID);
    } else {
      problem = await cloud.startSocial(provider);
    }
    busy = null;
  };

  onMount(() => {
    if (cloud.returningProvider) void social(cloud.returningProvider, true);
  });

  const send = async () => {
    if (busy) return;
    if (email.trim() === '') {
      problem = 'no-email';
      await focus(EMAIL_ID);
      return;
    }
    busy = 'send';
    const failure = await cloud.sendCode(email);
    problem = failure === 'failed' ? 'send-failed' : failure;
    busy = null;
    if (problem) {
      await focus(step === 'email' ? EMAIL_ID : CODE_ID);
      return;
    }
    code = '';
    step = 'code';
    await focus(CODE_ID);
  };

  const verify = async () => {
    if (busy) return;
    if (!codeReady) {
      problem = 'short-code';
      await focus(CODE_ID);
      return;
    }
    busy = 'verify';
    problem = await cloud.verifyCode(code);
    busy = null;
    if (problem) {
      await focus(CODE_ID);
      return;
    }
    step = 'email';
    code = '';
    await focus(SYNC_NOW_ID);
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    void (step === 'email' ? send() : verify());
  };

  const back = async () => {
    if (busy) return;
    problem = null;
    step = 'email';
    await focus(EMAIL_ID);
  };

  const signOut = async () => {
    if (busy) return;
    busy = 'sign-out';
    await cloud.signOut();
    busy = null;
    step = 'email';
    await focus(EMAIL_ID);
  };

  const label = 'text-base font-semibold';
</script>

<Sheet
  {open}
  {onclose}
  {returnFocus}
  footer={status.kind === 'signed-in' || step === 'code' ? actions : undefined}
>
  {#snippet title()}Account{/snippet}

  {#if status.kind === 'unconfigured'}
    <p class="text-base text-muted-foreground">Cloud sync unavailable</p>
  {:else if status.kind === 'signed-in'}
    <dl class="grid gap-5">
      <div class="grid gap-1">
        <dt class="text-sm font-medium text-muted-foreground">Email</dt>
        <dd class="text-control font-semibold break-all">{status.email}</dd>
      </div>
      <div
        class="flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-4"
      >
        <dt class="text-base text-muted-foreground">Sync</dt>
        <dd class="text-base font-semibold" role="status">{syncText}</dd>
      </div>
    </dl>
  {:else}
    <form
      id={FORM_ID}
      class="mx-auto grid max-w-md gap-3"
      onsubmit={submit}
      novalidate
    >
      {#if step === 'email'}
        {#if cloud.providers.length > 0}
          <div class="mb-3 grid gap-3">
            {#each cloud.providers as provider (provider)}
              <Button
                type="button"
                class={[
                  'flex min-h-13 touch-manipulation items-center justify-center gap-2.5 rounded-control bg-provider px-3 py-3 text-control font-medium text-provider-foreground not-aria-disabled:hover:brightness-95 not-aria-disabled:active:brightness-90 aria-disabled:opacity-60',
                  FOCUS,
                  PRESS
                ]}
                aria-disabled={busy !== null}
                onclick={() => void social(provider)}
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
          <label class={label} for={EMAIL_ID}>
            {cloud.providers.length
              ? 'Or sign in with email'
              : 'Sign in with email'}
          </label>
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
            aria-invalid={problem ? 'true' : undefined}
            aria-describedby={problem ? PROBLEM_ID : undefined}
          />
        </div>
      {:else}
        <p class="pb-1 text-base text-muted-foreground">
          Code sent to <span class="font-medium break-all text-foreground"
            >{email.trim()}</span
          >
        </p>
        <div class="grid gap-2">
          <label class={label} for={CODE_ID}>6-digit code</label>
          <UiInput
            id={CODE_ID}
            class="text-control tracking-widest tabular-nums"
            bind:value={code}
            autocomplete="one-time-code"
            inputmode="numeric"
            maxlength={CODE_LENGTH}
            enterkeyhint="done"
            aria-invalid={problem ? 'true' : undefined}
            aria-describedby={problem ? PROBLEM_ID : undefined}
          />
        </div>
      {/if}
      <div id="clerk-captcha" class="empty:hidden"></div>
      {#if problem}
        <p id={PROBLEM_ID} class={PROBLEM} role="alert">
          {PROBLEMS[problem]}
        </p>
      {/if}
      {#if step === 'email'}
        <UiButton
          type="submit"
          variant={email.trim() ? 'primary' : 'outline'}
          aria-disabled={busy !== null}
          >{busy === 'send' ? 'Sending' : 'Send code'}</UiButton
        >
      {/if}
    </form>
  {/if}
</Sheet>

{#snippet actions()}
  {#if status.kind === 'signed-in'}
    <UiButton
      id={SYNC_NOW_ID}
      variant="primary"
      class="flex-[1_1_7rem]"
      aria-disabled={status.phase === 'syncing'}
      onclick={() => {
        if (status.phase !== 'syncing') void cloud.syncNow();
      }}>Sync now</UiButton
    >
    <UiButton
      variant="outline"
      class="grow"
      aria-disabled={busy !== null}
      onclick={() => void signOut()}
      >{busy === 'sign-out' ? 'Signing out' : 'Sign out'}</UiButton
    >
  {:else}
    <UiButton
      type="submit"
      form={FORM_ID}
      variant="primary"
      class="flex-[1_1_7rem]"
      aria-disabled={busy !== null || !codeReady}
      >{busy === 'verify' ? 'Checking' : 'Verify'}</UiButton
    >
    <UiButton
      variant="outline"
      class="grow"
      aria-disabled={busy !== null}
      onclick={() => void send()}>Resend code</UiButton
    >
    <UiButton
      variant="outline"
      class="grow"
      aria-disabled={busy !== null}
      onclick={() => void back()}>Back</UiButton
    >
  {/if}
{/snippet}

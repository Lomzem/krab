<script lang="ts">
  import { tick } from 'svelte';
  import type { SharedSessionController } from '#lib/features/cloud-sync/index.js';
  import Confirm from './Confirm.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import {
    OP_LABELS,
    opValues,
    RECOVERY_REASONS,
    writeClipboard
  } from './crew-text';

  let {
    shared,
    inAccount = false
  }: { shared: SharedSessionController; inAccount?: boolean } = $props();
  let selection = $state.raw<{ id: string; owner: string } | null>(null);
  let opener: HTMLElement | null = null;
  const selected = $derived(
    shared.recovery.find(
      (item) => item.id === selection?.id && item.owner === selection.owner
    )
  );
  let busy = $state(false);
  let error = $state('');
  let copied = $state('');
  let section = $state<HTMLElement>();
  let reviewHeight = $state(0);
  let heading = $state<HTMLHeadingElement>();
  let undoButton = $state<HTMLButtonElement>();

  const copy = async (id: string, text: string) => {
    copied = '';
    error = '';
    if (await writeClipboard(text)) copied = id;
    else error = "Couldn't copy";
  };

  const discard = async () => {
    if (busy || !selected) return;
    if (section && shared.recovery.length === 1) {
      reviewHeight = Math.min(section.offsetHeight, window.innerHeight / 2);
    }
    busy = true;
    error = '';
    const discarded = await shared.discardRecovery(selected.id);
    selection = null;
    busy = false;
    if (!discarded) {
      error = "Couldn't discard";
      return;
    }
    await tick();
    undoButton?.focus();
  };

  const undo = async () => {
    if (busy) return;
    busy = true;
    error = '';
    const restored = await shared.undoDiscardRecovery();
    busy = false;
    if (!restored) {
      error = "Couldn't restore";
      return;
    }
    await tick();
    heading?.focus();
  };
</script>

{#if shared.recovery.length > 0 || shared.canUndoDiscard || busy}
  <section
    bind:this={section}
    style:min-height={busy || shared.canUndoDiscard
      ? `${String(reviewHeight)}px`
      : undefined}
    aria-label="Unsent edits"
    class={[
      'grid content-start gap-2',
      inAccount && 'mb-4 border-b border-border pb-4'
    ]}
  >
    {#if shared.canUndoDiscard}
      <div
        class="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-secondary px-3 py-1"
      >
        <p role="status" class="font-semibold">Edit discarded</p>
        <UiButton
          attach={(node: HTMLButtonElement) => {
            undoButton = node;
          }}
          size="compact"
          variant="outline"
          aria-disabled={busy}
          onclick={() => void undo()}>Undo</UiButton
        >
      </div>
    {/if}
    {#if error}
      <p role="alert" class="text-destructive">{error}</p>
    {/if}
    {#if shared.recovery.length > 0}
      <h3
        bind:this={heading}
        tabindex="-1"
        class="font-semibold text-destructive"
      >
        Unsent edits · {shared.recovery.length}
      </h3>
      <ul
        class="divide-y divide-border rounded-panel border border-border bg-card"
      >
        {#each shared.recovery as item (item.id)}
          {@const values = opValues(item.op)}
          {@const action = OP_LABELS[item.op.type]}
          <li class="grid gap-2 px-3 py-2 text-sm" data-recovery-item>
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <p class="min-w-0 font-semibold [overflow-wrap:anywhere]">
                {item.dropName ?? 'Gear'} · {action}
              </p>
              <p class="text-muted-foreground">
                {RECOVERY_REASONS[item.reason]}
              </p>
            </div>
            {#if values.length > 0}
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
                {#each values as value (value.label)}
                  <dt class="text-muted-foreground">{value.label}</dt>
                  <dd
                    class="font-medium [overflow-wrap:anywhere] whitespace-pre-wrap select-text"
                  >
                    {value.text}
                  </dd>
                {/each}
              </dl>
            {/if}
            <div class="flex flex-wrap items-center justify-between gap-2">
              {#if values.length > 0}
                {@const text =
                  values.length === 1
                    ? values[0].text
                    : values.map((v) => v.label + ': ' + v.text).join('\n')}
                <UiButton
                  size="compact"
                  variant="outline"
                  onclick={() => void copy(item.id, text)}
                >
                  {copied === item.id ? 'Copied' : 'Copy'}
                </UiButton>
              {/if}
              <UiButton
                size="compact"
                variant="destructive-ghost"
                aria-disabled={busy}
                aria-haspopup="dialog"
                onclick={(event: MouseEvent) => {
                  if (busy) return;
                  opener =
                    event.currentTarget instanceof HTMLElement
                      ? event.currentTarget
                      : null;
                  selection = { id: item.id, owner: item.owner };
                }}>Discard</UiButton
              >
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<Confirm
  open={selected !== undefined}
  title="Discard unsent edit?"
  keep="Keep edit"
  go="Discard edit"
  {busy}
  onkeep={() => {
    selection = null;
  }}
  ongo={() => void discard()}
  returnFocus={() => (opener?.isConnected ? opener : (undoButton ?? heading))}
>
  {#if selected}
    <p class="font-semibold [overflow-wrap:anywhere]">
      {selected.dropName ?? 'Gear'} · {OP_LABELS[selected.op.type]}
    </p>
    {#each opValues(selected.op) as value (value.label)}
      <p class="[overflow-wrap:anywhere] whitespace-pre-wrap">
        {value.label} · {value.text}
      </p>
    {/each}
  {/if}
</Confirm>

<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { tick } from 'svelte';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import { emptyDraft, type DetailsDraft } from './details-draft';
  import {
    applySetup,
    canReuseSetup,
    setupSummary,
    type PrepSetup
  } from './next-drop-prep';

  let {
    draft = $bindable(emptyDraft()),
    prior,
    heading
  }: {
    draft?: DetailsDraft;
    prior: PrepSetup | null;
    heading: HTMLElement | undefined;
  } = $props();

  const reusable = $derived(canReuseSetup(draft, prior) ? prior : null);

  const reuse = (event: MouseEvent) => {
    if (!reusable) return;
    draft = applySetup(draft, reusable);
    if (event.detail === 0) void tick().then(() => heading?.focus());
  };
</script>

{#if reusable}
  <Button
    type="button"
    class="flex min-h-11 w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-control bg-secondary px-3 py-2.5 text-left text-base [overflow-wrap:anywhere] text-secondary-foreground active:brightness-95 {FOCUS} {PRESS}"
    onclick={reuse}
  >
    <span class="font-semibold text-primary-ink">Repeat setup</span>
    <span class="font-medium text-foreground tabular-nums"
      >{setupSummary(reusable)}</span
    >
  </Button>
{/if}

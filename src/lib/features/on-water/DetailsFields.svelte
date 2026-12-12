<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import { Button } from '@ui-sdk/svelte/button';
  import Icon from '#lib/shared/Icon.svelte';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import UiTextarea from '#lib/shared/ui/UiTextarea.svelte';
  import BaitField from './BaitField.svelte';
  import { PROBLEM } from './controls';
  import type { BaitChoice, BaitSearch } from './bait-options';
  import {
    depthAccepted,
    emptyDraft,
    type DetailsDraft
  } from './details-draft';

  const DEPTH_PROBLEM = 'Enter 0 or more feet';

  let {
    draft = $bindable(emptyDraft()),
    baitSearch = $bindable({ query: '', refused: false }),
    baits,
    idPrefix,
    onescape,
    hideLabel = false,
    gear
  }: {
    draft?: DetailsDraft;
    baitSearch?: BaitSearch;
    baits: readonly BaitChoice[];
    idPrefix: string;
    onescape: () => void;
    gear?: Snippet;
    hideLabel?: boolean;
  } = $props();

  let addingNotes = $state(false);

  const depthError = $derived(
    depthAccepted(draft.depth) ? null : DEPTH_PROBLEM
  );

  const label = 'text-sm font-medium text-muted-foreground';
</script>

<div class="@container grid min-w-0 gap-3">
  <div id="{idPrefix}-depth-field" class="grid scroll-my-3 gap-2">
    <label class={label} for="{idPrefix}-depth"
      >Depth<span class="sr-only"> (ft)</span></label
    >
    <div
      class="grid grid-cols-[1fr_1fr_minmax(0,1.35fr)] gap-2 @max-[17rem]:grid-cols-2"
    >
      {#each ['70', '140'] as feet (feet)}
        <UiButton
          size="compact"
          variant={draft.depth === feet ? 'primary' : 'outline'}
          aria-pressed={draft.depth === feet}
          onclick={() => {
            draft.depth = feet;
          }}>{feet} ft</UiButton
        >
      {/each}
      <div
        class="relative flex min-w-0 items-center @max-[17rem]:col-span-full"
      >
        <UiInput
          id="{idPrefix}-depth"
          class="pr-9 tabular-nums"
          bind:value={draft.depth}
          inputmode="decimal"
          autocomplete="off"
          enterkeyhint="next"
          aria-invalid={depthError ? 'true' : undefined}
          aria-describedby={depthError ? `${idPrefix}-depth-error` : undefined}
        />
        <span
          class="pointer-events-none absolute right-3 text-base text-muted-foreground"
          aria-hidden="true">ft</span
        >
      </div>
    </div>
    {#if depthError}
      <p id="{idPrefix}-depth-error" class={PROBLEM}>
        {depthError}
      </p>
    {/if}
  </div>

  {#if gear || !hideLabel}
    <div
      class={[
        'grid items-start gap-3',
        gear && !hideLabel && 'grid-cols-[1.25fr_1fr] @max-[17rem]:grid-cols-1'
      ]}
    >
      {@render gear?.()}
      {#if !hideLabel}
        <div class="grid min-w-0 gap-2">
          <label class={label} for="{idPrefix}-label">Label</label>
          <UiInput
            id="{idPrefix}-label"
            bind:value={draft.label}
            autocomplete="off"
            enterkeyhint="next"
          />
        </div>
      {/if}
    </div>
  {/if}
  <BaitField
    bind:bait={draft.bait}
    bind:search={baitSearch}
    choices={baits}
    {idPrefix}
    {onescape}
  />
  {#if addingNotes || draft.notes}
    <div class="grid gap-2">
      <label class={label} for="{idPrefix}-notes">Notes</label>
      <UiTextarea
        id="{idPrefix}-notes"
        bind:value={draft.notes}
        rows={3}
        oninput={() => {
          addingNotes = true;
        }}
      />
    </div>
  {:else}
    <Button
      class="flex min-h-11 items-center gap-2 justify-self-start rounded-control text-base font-medium text-primary-ink {FOCUS} {PRESS}"
      onclick={() => {
        addingNotes = true;
        void tick().then(() =>
          document.getElementById(`${idPrefix}-notes`)?.focus()
        );
      }}><Icon name="plus" size={20} />Add notes</Button
    >
  {/if}
</div>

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
  import type { SetupChoices } from './setup-options';
  import { depthOf, emptyDraft, type DetailsDraft } from './details-draft';

  const DEPTH_PROBLEM = 'Enter 0 or more feet';

  let {
    draft = $bindable(emptyDraft()),
    suggestions,
    idPrefix,
    onescape,
    hideLabel = false,
    setupOnly = false,
    gear
  }: {
    draft?: DetailsDraft;
    suggestions: SetupChoices;
    idPrefix: string;
    onescape: () => void;
    gear?: Snippet;
    hideLabel?: boolean;
    setupOnly?: boolean;
  } = $props();

  let addingNotes = $state(false);

  const depth = $derived(depthOf(draft.depth));
  const depthError = $derived(depth ? null : DEPTH_PROBLEM);
  const wideDepths = $derived(
    suggestions.depths.some((feet) => String(feet).length > 5)
  );

  const label = 'text-sm font-semibold';
</script>

<div class="@container grid min-w-0 gap-4">
  <div id="{idPrefix}-depth-field" class="grid min-w-0 scroll-my-3 gap-1.5">
    <label class={label} for="{idPrefix}-depth"
      >Depth<span class="sr-only"> (ft)</span></label
    >
    <div
      class={[
        'grid items-center gap-2',
        wideDepths && 'grid-cols-2',
        !wideDepths &&
          suggestions.depths.length === 1 &&
          'grid-cols-[minmax(0,2fr)_minmax(0,1fr)]',
        !wideDepths &&
          suggestions.depths.length === 2 &&
          'grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] @max-[17rem]:grid-cols-2'
      ]}
    >
      <div
        class={[
          'relative flex min-w-0 items-center',
          suggestions.depths.length === 2 &&
            (wideDepths ? 'col-span-full' : '@max-[17rem]:col-span-full')
        ]}
      >
        <UiInput
          id="{idPrefix}-depth"
          class="pr-9 text-control tabular-nums"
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
      {#each suggestions.depths as feet (feet)}
        {@const selected = depth?.depthFt === feet}
        <UiButton
          type="button"
          size="compact"
          class="min-h-12 min-w-0 px-2 [overflow-wrap:anywhere] tabular-nums"
          variant={selected ? 'accent-outline' : 'outline'}
          aria-pressed={selected}
          onclick={() => {
            draft.depth = String(feet);
          }}>{feet} ft</UiButton
        >
      {/each}
    </div>
    {#if depthError}
      <p id="{idPrefix}-depth-error" class={PROBLEM}>
        {depthError}
      </p>
    {/if}
  </div>

  {#if !setupOnly && (gear || !hideLabel)}
    <div
      class={[
        'grid items-start gap-3',
        gear && !hideLabel && 'grid-cols-[1.35fr_1fr] @max-[19rem]:grid-cols-1'
      ]}
    >
      {@render gear?.()}
      {#if !hideLabel}
        <div class="grid min-w-0 gap-1.5">
          <label class={label} for="{idPrefix}-label">Label</label>
          <UiInput
            id="{idPrefix}-label"
            class="text-control"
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
    choices={suggestions.baits}
    {idPrefix}
    {onescape}
  />
  {#if !setupOnly && (addingNotes || draft.notes)}
    <div class="grid min-w-0 gap-1.5">
      <label class={label} for="{idPrefix}-notes">Notes</label>
      <UiTextarea
        id="{idPrefix}-notes"
        class="text-control"
        bind:value={draft.notes}
        rows={3}
        oninput={() => {
          addingNotes = true;
        }}
      />
    </div>
  {:else if !setupOnly}
    <Button
      class="flex min-h-11 touch-manipulation items-center gap-2 justify-self-start rounded-control pr-3 text-control font-semibold text-primary-ink {FOCUS} {PRESS}"
      onclick={() => {
        addingNotes = true;
        void tick().then(() =>
          document.getElementById(`${idPrefix}-notes`)?.focus()
        );
      }}><Icon name="plus" size={20} />Add notes</Button
    >
  {/if}
</div>

<script lang="ts">
  import { elementRef } from '#lib/shared/element-ref.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import Confirm from './Confirm.svelte';
  import type {
    GearSheetSession,
    LabelChoice,
    LabelRoster
  } from './gear-sheet.svelte';

  let { session, roster }: { session: GearSheetSession; roster: LabelRoster } =
    $props();

  const choices = $derived(session.labelChoices(roster));
  const locked = $derived(session.labelLocked());
  let open = $state(false);
  let trigger = $state<HTMLButtonElement>();
  let swap = $state.raw<LabelChoice | null>(null);

  const apply = (choice: LabelChoice) => {
    swap = null;
    open = false;
    trigger?.focus();
    session.reassign(choice);
  };
</script>

{#if choices.length}
  <div class="grid gap-2">
    <UiButton
      size="compact"
      class="justify-self-start"
      attach={elementRef<HTMLButtonElement>((element) => {
        trigger = element;
      })}
      aria-expanded={open}
      aria-disabled={locked && !open}
      onclick={() => {
        if (!locked || open) open = !open;
      }}>Change label</UiButton
    >
    {#if session.dirty}
      <p class="text-sm text-muted-foreground">Save changes first</p>
    {:else if open}
      <div class="flex flex-wrap gap-2">
        {#each choices as choice (choice.code)}
          {@const disabled = session.labelLocked(choice.swapId)}
          <UiButton
            size="compact"
            class="max-w-full flex-col gap-0 py-2 [overflow-wrap:anywhere]"
            aria-disabled={disabled}
            aria-haspopup={choice.swapId === null ? undefined : 'dialog'}
            onclick={() => {
              if (disabled) return;
              if (choice.swapId === null) apply(choice);
              else swap = choice;
            }}
          >
            {choice.code}
            {#if choice.swapId !== null}
              <span class="text-sm font-medium text-muted-foreground"
                >In water</span
              >
            {/if}
          </UiButton>
        {/each}
      </div>
    {/if}
  </div>

  <Confirm
    open={swap !== null}
    title="Swap labels"
    keep="Cancel"
    go="Swap labels"
    returnFocus={() => trigger}
    onkeep={() => {
      swap = null;
    }}
    ongo={() => {
      if (swap) apply(swap);
    }}
  >
    <p class="[overflow-wrap:anywhere]">
      {session.subject?.name} and {swap?.code}
    </p>
  </Confirm>
{/if}

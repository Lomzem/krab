<script lang="ts">
  import { elementRef } from '#lib/shared/element-ref.js';
  import Icon from '#lib/shared/Icon.svelte';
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

  $effect.pre(() => {
    if (!swap) return;
    const sheet = trigger?.closest<HTMLElement>('[role="dialog"]');
    if (!sheet || sheet.inert) return;
    sheet.inert = true;
    return () => {
      sheet.inert = false;
    };
  });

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
      class="justify-self-start pr-2"
      attach={elementRef<HTMLButtonElement>((element) => {
        trigger = element;
      })}
      aria-expanded={open}
      aria-disabled={locked && !open}
      onclick={() => {
        if (!locked || open) open = !open;
      }}
      >Change label<Icon
        name="forward"
        size={18}
        class={[
          'transition-transform duration-80 ease-out motion-reduce:transition-none',
          open && 'rotate-90'
        ]}
      /></UiButton
    >
    {#if session.dirty}
      <p class="text-sm text-muted-foreground">Save changes first</p>
    {:else if open}
      <div class="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2">
        {#each choices as choice (choice.code)}
          {@const disabled = session.labelLocked(choice.swapId)}
          <UiButton
            size="compact"
            class="min-w-0 flex-col gap-0 py-1.5 [overflow-wrap:anywhere]"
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
    container={trigger?.ownerDocument.body}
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
      {session.subject?.name} becomes <strong>{swap?.code}</strong>
    </p>
    <p class="[overflow-wrap:anywhere]">
      {swap?.code} becomes <strong>{session.subject?.name}</strong>
    </p>
    <p class="text-muted-foreground">Times and positions stay unchanged</p>
  </Confirm>
{/if}

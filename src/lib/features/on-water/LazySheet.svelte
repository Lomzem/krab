<script lang="ts" generics="View">
  import type { Snippet } from 'svelte';
  import type { lazyView } from '#lib/shared/lazy-view.svelte.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import Sheet from './Sheet.svelte';

  type SheetProps = {
    open: boolean;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
  };

  let {
    source,
    title: label,
    open,
    onclose,
    returnFocus,
    children
  }: SheetProps & {
    source: ReturnType<typeof lazyView<View>>;
    title: string;
    children: Snippet<[View, SheetProps]>;
  } = $props();

  let waiting = $state(false);

  $effect(() => {
    if (!open || source.ready) return;
    waiting = false;
    void source.request();
    const timer = setTimeout(() => {
      waiting = true;
    }, 100);
    return () => {
      clearTimeout(timer);
    };
  });
</script>

{#if source.view}
  {@render children(source.view, {
    open: open && source.ready,
    onclose,
    returnFocus
  })}
{:else if open || waiting || source.failed}
  <Sheet open={open && (waiting || source.failed)} {onclose} {returnFocus}>
    {#snippet title()}{label}{/snippet}
    {#if source.failed}
      <p role="alert" class="mb-3 text-control font-semibold">
        Couldn't load {label}
      </p>
      <UiButton
        variant="primary"
        size="compact"
        onclick={() => {
          waiting = true;
          void source.request();
        }}>Retry</UiButton
      >
    {:else}
      <p role="status" class="text-base text-muted-foreground">Loading</p>
    {/if}
  </Sheet>
{/if}

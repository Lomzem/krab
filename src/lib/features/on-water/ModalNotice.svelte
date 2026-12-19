<script lang="ts">
  import DismissNotice from './DismissNotice.svelte';
  import type { Notice } from './on-water.svelte';

  let {
    notice,
    openedAt,
    inContent = false,
    returnFocus
  }: {
    notice: Notice | null;
    openedAt: number;
    inContent?: boolean;
    returnFocus?: () => void;
  } = $props();

  const shown = $derived(notice && notice.key > openedAt ? notice : null);
  let banner: HTMLDivElement | undefined;

  $effect.pre(() => {
    if (!shown && banner?.contains(document.activeElement)) {
      if (returnFocus) returnFocus();
      else banner.closest<HTMLElement>('[role="dialog"]')?.focus();
    }
  });
</script>

<div
  bind:this={banner}
  class={inContent || !shown
    ? 'sr-only'
    : 'mx-auto my-2 flex w-fit max-w-full flex-none items-center gap-2 rounded-control bg-inverse pr-1 pl-3 text-base leading-snug font-medium text-inverse-foreground shadow-sm'}
>
  <p role={shown ? 'status' : undefined} class="[overflow-wrap:anywhere]">
    {shown?.text}
  </p>
  {#if shown && !inContent}
    <DismissNotice notice={shown} />
  {/if}
</div>

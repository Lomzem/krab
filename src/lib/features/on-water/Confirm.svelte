<script lang="ts">
  import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogTitle
  } from '@ui-sdk/svelte/alert-dialog';
  import { elementRef } from '#lib/shared/element-ref.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { untrack, type Snippet } from 'svelte';
  import { doublePressGuard } from './double-press';
  import { openModal } from './modal.svelte';
  import type { Notice } from './on-water.svelte';

  let {
    open,
    sheetAnchor,
    title,
    keep,
    go,
    goVariant = 'destructive',
    busy = false,
    onkeep,
    ongo,
    returnFocus,
    notice = null,
    children
  }: {
    open: boolean;
    sheetAnchor?: HTMLElement;
    title: string;
    keep: string;
    go?: string;
    goVariant?: 'destructive' | 'primary';
    busy?: boolean;
    onkeep: () => void;
    ongo: () => void;
    returnFocus: (() => HTMLElement | null | undefined) | 'none';
    notice?: Notice | null;
    children?: Snippet;
  } = $props();

  const finalFocus = $derived.by(() => {
    const target = returnFocus;
    return target === 'none' ? 'none' : () => target() ?? undefined;
  });

  let keepButton = $state<HTMLButtonElement>();
  let openedAt = $state(0);
  const said = $derived(notice && notice.key > openedAt ? notice.text : '');

  const presses = doublePressGuard();

  export const focusKeep = () => {
    keepButton?.focus();
  };

  $effect(() => () => {
    presses.stop();
  });

  $effect(() => (open ? openModal() : undefined));

  $effect.pre(() => {
    if (!open) return;
    const dialog = sheetAnchor?.closest<HTMLElement>('[role="dialog"]');
    const sheet =
      dialog?.closest<HTMLElement>('[data-slot="drawer-viewport"]') ?? dialog;
    if (!sheet || sheet.inert) return;
    sheet.inert = true;
    return () => {
      sheet.inert = false;
    };
  });

  const keepUnlessBusy = () => {
    if (!busy) onkeep();
  };

  const asked = $derived(open ? title : null);

  $effect.pre(() => {
    if (asked === null) return;
    untrack(() => {
      presses.absorb();
      presses.forget();
      openedAt = notice?.key ?? 0;
    });
    return () => {
      presses.absorb();
      presses.forget();
    };
  });
</script>

<svelte:window
  onpointerdowncapture={presses.note}
  onkeydowncapture={presses.forget}
/>

<AlertDialog
  {open}
  container={sheetAnchor?.ownerDocument.body}
  onDismissAttempt={({ reason }) => {
    if (reason === 'outside-press') keepUnlessBusy();
  }}
  onOpenChange={(next, details) => {
    if (next) return;
    details.cancel();
    keepUnlessBusy();
  }}
>
  <AlertDialogContent
    initialFocus={() => keepButton}
    {finalFocus}
    class="fixed inset-0 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(24rem,calc(100%-2rem))] overflow-y-auto overscroll-contain rounded-panel border border-input bg-card p-5 text-foreground shadow-md backdrop:bg-overlay"
  >
    <AlertDialogTitle class="text-title font-semibold [overflow-wrap:anywhere]"
      >{title}</AlertDialogTitle
    >
    {#if children}
      <AlertDialogDescription>
        {#snippet render({ props })}
          <div {...props} class="mt-2 space-y-1 text-base leading-normal">
            {@render children?.()}
          </div>
        {/snippet}
      </AlertDialogDescription>
    {/if}
    <p
      role={said ? 'status' : undefined}
      class={said
        ? 'pointer-events-none fixed top-2 right-4 left-4 z-30 mx-auto w-fit max-w-[calc(100%-2rem)] rounded-control bg-inverse px-3 py-1.5 text-base leading-snug font-medium text-inverse-foreground shadow-sm'
        : 'sr-only'}
    >
      {said}
    </p>
    <div class="mt-5 flex flex-wrap gap-2">
      <UiButton
        attach={elementRef<HTMLButtonElement>((element) => {
          keepButton = element;
        })}
        variant="outline"
        class="flex-1 basis-36"
        aria-disabled={busy}
        onclick={keepUnlessBusy}>{keep}</UiButton
      >
      {#if go}
        <UiButton
          variant={goVariant}
          class="flex-1 basis-36"
          aria-disabled={busy}
          onclick={() => {
            if (!busy) ongo();
          }}>{go}</UiButton
        >
      {/if}
    </div>
  </AlertDialogContent>
</AlertDialog>

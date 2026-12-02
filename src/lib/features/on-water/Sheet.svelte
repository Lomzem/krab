<script lang="ts">
  import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogTitle,
    type DialogOpenChangeDetails
  } from '@ui-sdk/svelte/dialog';
  import Icon from '#lib/shared/Icon.svelte';
  import { FOCUS } from '#lib/shared/control-states.js';
  import { untrack, type Snippet } from 'svelte';
  import { doublePressGuard } from './double-press';
  import { openModal } from './modal.svelte';
  import type { Notice } from './on-water.svelte';

  type Dismissal = 'outside-press' | 'swipe';

  let {
    open,
    icon,
    title,
    subtitle,
    onclose,
    onbackdrop,
    returnFocus,
    notice = null,
    describedBy,
    children,
    footer
  }: {
    open: boolean;
    icon?: Snippet;
    title: Snippet;
    subtitle?: Snippet;
    onclose: () => void;
    onbackdrop?: () => void;
    returnFocus: (() => HTMLElement | null | undefined) | 'none';
    notice?: Notice | null;
    describedBy?: string;
    children: Snippet;
    footer?: Snippet;
  } = $props();

  const finalFocus = $derived.by(() => {
    const target = returnFocus;
    return target === 'none' ? 'none' : () => target() ?? undefined;
  });

  let openedAt = $state(0);
  const said = $derived(notice && notice.key > openedAt ? notice.text : '');

  const backdropped = (reason: string): reason is Dismissal =>
    reason === 'outside-press' || reason === 'swipe';

  const presses = doublePressGuard();

  $effect(() => () => {
    presses.stop();
  });

  $effect(() => (open ? openModal() : undefined));

  $effect.pre(() => {
    if (!open) return;
    untrack(() => {
      presses.stop();
      presses.forget();
      openedAt = notice?.key ?? 0;
    });
    return () => {
      presses.absorb();
      presses.forget();
    };
  });

  const changeOpen = (next: boolean, details: DialogOpenChangeDetails) => {
    if (next) return;
    details.cancel();
    if (backdropped(details.reason)) (onbackdrop ?? onclose)();
    else onclose();
  };
</script>

<Dialog {open} presentation="sheet" onOpenChange={changeOpen}>
  <DialogContent
    aria-describedby={describedBy}
    {finalFocus}
    class="flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-card text-foreground shadow-xl [--sheet-backdrop:color-mix(in_oklab,var(--color-scrim)_40%,transparent)]"
    onpointerdown={presses.note}
    onkeydown={presses.forget}
  >
    <span
      class="mx-auto mt-2 block h-1 w-10 flex-none rounded-full bg-input"
      aria-hidden="true"
    ></span>
    <header
      class="flex items-center gap-3 border-b border-border pt-1 pr-2 pb-2 pl-4"
    >
      {@render icon?.()}
      <div class="min-w-0 flex-1">
        <DialogTitle class="flex items-center gap-2 text-title font-semibold"
          >{@render title()}</DialogTitle
        >
        {@render subtitle?.()}
      </div>
      <DialogClose
        class="flex size-11 flex-none touch-manipulation items-center justify-center rounded-control text-muted-foreground {FOCUS}"
      >
        <Icon name="close" />
        <span class="sr-only">Close</span>
      </DialogClose>
    </header>
    <div
      class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-6 [&_:focus]:scroll-my-4"
    >
      {@render children()}
    </div>
    <p
      class={said &&
        'border-t border-border px-4 pt-3 text-base leading-snug font-medium'}
    >
      {said}
    </p>
    {#if footer}
      <footer
        class="relative flex flex-wrap gap-2 bg-card px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-4px_12px_-8px_var(--color-scrim)]"
      >
        {@render footer()}
      </footer>
    {/if}
  </DialogContent>
</Dialog>

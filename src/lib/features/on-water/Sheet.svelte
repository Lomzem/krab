<script lang="ts">
  import {
    Drawer,
    DrawerBackdrop,
    DrawerClose,
    DrawerContent,
    DrawerTitle,
    type DrawerOpenChangeReason
  } from '@ui-sdk/svelte/drawer';
  import type { DialogOpenChangeDetails } from '@ui-sdk/svelte/dialog';
  import Icon from '#lib/shared/Icon.svelte';
  import { FOCUS } from '#lib/shared/control-states.js';
  import { untrack, type Snippet } from 'svelte';
  import { doublePressGuard } from './double-press';
  import { openModal } from './modal.svelte';
  import type { Notice } from './on-water.svelte';

  let {
    open,
    icon,
    title,
    subtitle,
    banner,
    onclose,
    closeOnOutsidePress = true,
    swipeToClose = true,
    returnFocus,
    notice = null,
    noticeInContent = false,
    describedBy,
    children,
    footer
  }: {
    open: boolean;
    icon?: Snippet;
    title: Snippet;
    subtitle?: Snippet;
    banner?: Snippet;
    onclose: () => void;
    closeOnOutsidePress?: boolean;
    swipeToClose?: boolean;
    returnFocus: (() => HTMLElement | null | undefined) | 'none';
    notice?: Notice | null;
    noticeInContent?: boolean;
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

  const keepFocusOnBackdropPress = (event: MouseEvent) => {
    if (
      open &&
      event.target instanceof Element &&
      event.target.matches('[data-slot="drawer-viewport"]')
    )
      event.preventDefault();
  };

  const changeOpen = (
    next: boolean,
    details: DialogOpenChangeDetails<DrawerOpenChangeReason>
  ) => {
    if (next) return;
    details.cancel();
    if (details.reason === 'swipe' && !swipeToClose) return;
    onclose();
  };
</script>

<svelte:window onmousedown={keepFocusOnBackdropPress} />

<Drawer
  {open}
  {closeOnOutsidePress}
  physics={{ response: 0.12 }}
  onOpenChange={changeOpen}
>
  <DrawerBackdrop class="fixed inset-0 bg-overlay" />
  <DrawerContent
    aria-describedby={describedBy}
    {finalFocus}
    class="mx-auto flex max-h-[90dvh] w-full max-w-xl flex-col overflow-y-auto rounded-t-panel border-t border-border bg-card text-foreground shadow-[0_-4px_16px_-8px] shadow-scrim/20 in-data-keyboard:max-h-(--visual-viewport-height)"
    onpointerdown={presses.note}
    onkeydown={presses.forget}
  >
    <span
      class="mx-auto mt-2 block h-1 w-9 flex-none rounded-full bg-input/60"
      aria-hidden="true"
    ></span>
    <div
      class="relative flex min-h-24 flex-col overflow-y-auto in-data-keyboard:block compact:block"
    >
      <header
        class="flex flex-none items-center gap-3 border-b border-border pt-1 pr-2 pb-2.5 pl-4"
      >
        {@render icon?.()}
        <div class="min-w-0 flex-1">
          <DrawerTitle
            class="flex items-center gap-2 text-title font-semibold [overflow-wrap:anywhere]"
            >{@render title()}</DrawerTitle
          >
          {@render subtitle?.()}
        </div>
        <DrawerClose
          class="flex size-11 flex-none touch-manipulation items-center justify-center rounded-control text-muted-foreground {FOCUS}"
        >
          <Icon name="close" />
          <span class="sr-only">Close</span>
        </DrawerClose>
      </header>
      <div
        class="relative min-h-0 overflow-y-auto px-4 pt-4 pb-5 [&_:focus]:scroll-my-4"
      >
        {@render children()}
      </div>
    </div>
    {@render banner?.()}
    <p
      role={said ? 'status' : undefined}
      class={noticeInContent || !said
        ? 'sr-only'
        : 'pointer-events-none fixed top-2 right-4 left-4 z-30 mx-auto w-fit max-w-[calc(100%-2rem)] rounded-control bg-inverse px-3 py-1.5 text-base leading-snug font-medium text-inverse-foreground shadow-sm'}
    >
      {said}
    </p>
    {#if footer}
      <div
        class="flex flex-none flex-wrap gap-2 border-t border-border px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      >
        {@render footer()}
      </div>
    {/if}
  </DrawerContent>
</Drawer>

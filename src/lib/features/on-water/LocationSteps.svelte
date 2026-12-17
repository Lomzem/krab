<script lang="ts">
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import Sheet from './Sheet.svelte';

  const STEPS = {
    ios: [
      'Settings › Privacy & Security › Location Services',
      'Location Services on',
      'Safari Websites › While Using'
    ],
    android: [
      'Settings › Location on',
      'Chrome › Site settings › Location',
      'Allow this site'
    ],
    other: ['Site settings in address bar', 'Location › Allow']
  } as const;

  const platform = () => {
    if (typeof navigator === 'undefined') return 'other';
    const agent = navigator.userAgent;
    if (
      /iPhone|iPad|iPod/.test(agent) ||
      (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)
    )
      return 'ios';
    return /Android/.test(agent) ? 'android' : 'other';
  };

  let {
    open,
    onclose,
    onretry,
    returnFocus
  }: {
    open: boolean;
    onclose: () => void;
    onretry: () => void;
    returnFocus: () => HTMLElement | null | undefined;
  } = $props();

  const steps = STEPS[platform()];
</script>

<Sheet {open} {onclose} {returnFocus}>
  {#snippet title()}Turn on location{/snippet}

  <ol
    class="divide-y divide-border overflow-hidden rounded-panel border border-border bg-secondary text-base text-foreground"
  >
    {#each steps as step, index (step)}
      <li class="flex items-baseline gap-3 px-4 py-3">
        <span
          class="w-4 flex-none text-sm font-semibold text-muted-foreground tabular-nums"
          aria-hidden="true">{index + 1}</span
        >
        <span class="min-w-0 flex-1">{step}</span>
      </li>
    {/each}
  </ol>
  <UiButton variant="primary" class="mt-4 w-full" onclick={onretry}
    >Try again</UiButton
  >
</Sheet>

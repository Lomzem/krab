<script lang="ts">
  import Sheet from './Sheet.svelte';

  const STEPS = [
    'Settings › Privacy & Security › Location Services',
    'Location Services on',
    'Safari Websites › While Using',
    'Reopen Krab'
  ] as const;

  let {
    open,
    onclose,
    returnFocus
  }: {
    open: boolean;
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
  } = $props();
</script>

<Sheet {open} {onclose} {returnFocus}>
  {#snippet title()}Turn on location{/snippet}

  <ol
    class="divide-y divide-border overflow-hidden rounded-xl border border-border bg-secondary text-base text-foreground"
  >
    {#each STEPS as step, index (step)}
      <li class="flex items-baseline gap-3 px-4 py-3">
        <span
          class="w-4 flex-none text-sm font-semibold text-muted-foreground tabular-nums"
          aria-hidden="true">{index + 1}</span
        >
        <span class="min-w-0 flex-1">{step}</span>
      </li>
    {/each}
  </ol>
</Sheet>

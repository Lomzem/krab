<script lang="ts">
  let {
    count,
    label,
    spoken
  }: { count: number; label: string; spoken?: string } = $props();
</script>

<p class="text-sm font-medium text-muted-foreground">
  {#if spoken}
    <span class="sr-only">{spoken}</span>
  {/if}
  <span aria-hidden={spoken ? 'true' : undefined}>
    <strong
      class="block text-display font-bold tracking-tight text-foreground tabular-nums"
      >{count}</strong
    >
    {label}
  </span>
</p>

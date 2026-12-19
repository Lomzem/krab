<script lang="ts">
  let {
    count,
    label,
    spoken,
    inline = false
  }: {
    count: number;
    label: string;
    spoken?: string;
    inline?: boolean;
  } = $props();
</script>

<p class="text-sm font-medium text-muted-foreground">
  {#if spoken}
    <span class="sr-only">{spoken}</span>
  {/if}
  <span aria-hidden={spoken ? 'true' : undefined}>
    <strong
      class="font-semibold text-foreground tabular-nums {inline
        ? 'text-control'
        : 'block text-display'}">{count}</strong
    >
    {label}
  </span>
</p>

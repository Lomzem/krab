<script lang="ts">
  import Icon from '#lib/shared/Icon.svelte';

  let { text, blocked }: { text: string; blocked: boolean } = $props();
</script>

{#if blocked}
  <div
    role="alert"
    class="flex items-start gap-2.5 rounded-panel border border-border bg-card p-4"
  >
    <Icon name="alert" size={20} class="mt-0.5 flex-none text-warning" />
    <div>
      <p class="text-control font-semibold">Close other Krab tabs</p>
      <p class="text-sm text-muted-foreground">{text}</p>
    </div>
  </div>
{:else}
  <p role="status" class="text-base text-muted-foreground">{text}</p>
{/if}

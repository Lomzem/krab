<script lang="ts">
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';

  let {
    text,
    detail,
    damaged = false,
    onretry
  }: {
    text: string;
    detail?: string;
    damaged?: boolean;
    onretry: () => Promise<void>;
  } = $props();

  let retrying = $state(false);
  const retryLabel = $derived(damaged ? 'Reload trip' : 'Retry');

  const retry = async () => {
    if (retrying) return;
    retrying = true;
    await onretry();
    retrying = false;
  };
</script>

<div class="mx-auto w-full max-w-2xl px-4 pt-2 pb-4">
  <div
    class="flex flex-col items-start gap-3 rounded-panel border border-border bg-card p-4"
  >
    <p class="flex items-center gap-2.5 text-control font-semibold">
      <Icon name="alert" size={20} class="flex-none text-destructive" />
      <span>{text}</span>
    </p>
    {#if detail}
      <p class="text-sm text-muted-foreground">{detail}</p>
    {/if}
    <UiButton
      variant={damaged ? 'outline' : 'primary'}
      size="compact"
      aria-disabled={retrying}
      onclick={() => void retry()}
      >{retrying ? 'Loading trip' : retryLabel}</UiButton
    >
  </div>
</div>

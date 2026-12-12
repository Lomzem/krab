<script lang="ts">
  import UiButton from '#lib/shared/ui/UiButton.svelte';

  let { text, onretry }: { text: string; onretry: () => Promise<void> } =
    $props();

  let retrying = $state(false);

  const retry = async () => {
    if (retrying) return;
    retrying = true;
    await onretry();
    retrying = false;
  };
</script>

<div class="flex flex-col items-start gap-3 px-4 pt-3 pb-4">
  <p class="text-base">{text}</p>
  <UiButton
    variant="accent-outline"
    aria-disabled={retrying}
    onclick={() => void retry()}>{retrying ? 'Loading trip' : 'Retry'}</UiButton
  >
</div>

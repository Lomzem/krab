<script lang="ts">
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  let { onallow }: { onallow: () => void } = $props();
</script>

<section
  class="flex flex-wrap items-center gap-x-3 gap-y-1"
  aria-labelledby="location-intro-title"
>
  <h2
    id="location-intro-title"
    class="min-w-0 flex-1 basis-32 text-control font-semibold"
  >
    Mark and find gear
  </h2>
  <UiButton
    variant="action"
    class="min-h-16 grow basis-40 rounded-xl compact:min-h-14"
    onclick={onallow}>Turn on location</UiButton
  >
</section>

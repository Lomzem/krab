<script lang="ts">
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import type { Kind } from '#lib/features/trip/index.js';

  let {
    dropKind,
    busy,
    onallow,
    onskip
  }: {
    dropKind: Kind | null;
    busy: boolean;
    onallow: () => void;
    onskip: () => void;
  } = $props();
</script>

<section
  class="flex flex-wrap items-center gap-x-3 gap-y-2"
  aria-labelledby="location-intro-title"
>
  <div class="flex min-w-0 flex-1 basis-36 items-center gap-2.5 pl-1">
    <Icon name="location" size={20} class="flex-none text-action" />
    <h2
      id="location-intro-title"
      class="min-w-0 flex-1 text-control font-semibold text-foreground"
    >
      Mark and find gear
    </h2>
  </div>
  <UiButton
    variant="action"
    class="min-h-16 grow basis-40 rounded-control compact:min-h-14"
    onclick={onallow}>Turn on location</UiButton
  >
  <UiButton
    size="compact"
    class="w-full compact:w-auto compact:grow"
    disabled={busy}
    onclick={onskip}
  >
    {dropKind
      ? `Drop ${dropKind} without position`
      : 'Continue without location'}
  </UiButton>
</section>

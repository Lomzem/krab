<script lang="ts">
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';

  const DEADLINE_ID = 'finding-drop-position-deadline';

  let {
    deadline,
    now,
    oncancel,
    onskip
  }: {
    deadline: number;
    now: number;
    oncancel: () => void;
    onskip: () => void;
  } = $props();

  let heading = $state<HTMLHeadingElement>();
  const seconds = $derived(Math.max(1, Math.ceil((deadline - now) / 1000)));

  $effect(() => {
    heading?.focus();
  });
</script>

<section
  class="-my-1.5 flex flex-col gap-0.5 compact:my-0 compact:flex-row compact:items-center compact:gap-3"
  aria-labelledby="finding-drop-position-title"
>
  <div class="flex items-center gap-2.5 pl-1 compact:flex-1">
    <Icon name="location" size={16} class="shrink-0 text-action" />
    <div
      class="min-w-0 rounded-xs has-focus-visible:outline-2 has-focus-visible:outline-ring"
    >
      <h2
        id="finding-drop-position-title"
        aria-describedby={DEADLINE_ID}
        bind:this={heading}
        tabindex="-1"
        class="text-base leading-4 font-semibold text-foreground focus-visible:outline-none"
      >
        Waiting for position
      </h2>
      <p
        aria-hidden="true"
        class="text-xs leading-3.5 text-muted-foreground tabular-nums"
      >
        Saves without position in {seconds}s
      </p>
      <span id={DEADLINE_ID} class="sr-only">Saves without position soon</span>
    </div>
  </div>
  <div class="grid grid-cols-[auto_1fr] gap-2 compact:flex-none">
    <UiButton variant="outline" size="compact" onclick={oncancel}
      >Cancel</UiButton
    >
    <UiButton variant="action" size="compact" onclick={onskip}
      >Save without position</UiButton
    >
  </div>
</section>

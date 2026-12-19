<script lang="ts">
  import { FOCUS } from '#lib/shared/control-states.js';
  let stalled = $state(false);
  let heading = $state<HTMLHeadingElement>();

  $effect(() => {
    heading?.focus();
    const timer = setTimeout(() => {
      stalled = true;
    }, 5000);
    return () => {
      clearTimeout(timer);
    };
  });
</script>

<section
  class="flex min-h-16 flex-col items-center justify-center rounded-control border border-border bg-secondary compact:min-h-14"
  aria-labelledby="saving-drop-title"
>
  <h2
    id="saving-drop-title"
    aria-busy="true"
    bind:this={heading}
    tabindex="-1"
    class="text-control font-semibold text-foreground {FOCUS}"
  >
    Saving drop
  </h2>
  {#if stalled}
    <p role="status" class="text-base text-muted-foreground">Keep Krab open</p>
  {/if}
</section>

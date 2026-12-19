<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import Icon from '#lib/shared/Icon.svelte';
  import { FOCUS_INVERSE } from '#lib/shared/control-states.js';
  import { doublePressGuard } from './double-press';
  import type { Notice } from './on-water.svelte';

  let { notice }: { notice: Notice } = $props();
  const presses = doublePressGuard();
</script>

{#key notice.key}
  <Button
    aria-label="Dismiss notification"
    class="grid size-[44px] flex-none touch-manipulation place-items-center rounded-control active:bg-inverse-foreground/10 {FOCUS_INVERSE}"
    onpointerdown={presses.note}
    onpointercancel={presses.forget}
    onkeydown={presses.forget}
    onclick={() => {
      presses.absorb();
      notice.dismiss();
    }}
  >
    <Icon name="close" />
  </Button>
{/key}

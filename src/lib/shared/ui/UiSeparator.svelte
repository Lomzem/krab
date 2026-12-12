<script lang="ts">
  import { Separator } from '@ui-sdk/svelte/separator';
  import type { ClassValue } from 'svelte/elements';

  let {
    orientation = 'horizontal',
    class: extra
  }: {
    orientation?: 'horizontal' | 'vertical';
    class?: ClassValue;
  } = $props();
</script>

<Separator
  {orientation}
  class={[
    'bg-border',
    orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px',
    extra
  ]}
/>

<script lang="ts">
  import Icon from '#lib/shared/Icon.svelte';

  let { shown, size = 20 }: { shown: boolean; size?: number } = $props();
</script>

<Icon name="check" {size} class={shown ? undefined : 'invisible'} />

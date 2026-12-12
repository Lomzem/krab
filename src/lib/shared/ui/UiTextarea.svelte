<script lang="ts">
  import { Textarea } from '@ui-sdk/svelte/textarea';
  import type { ComponentProps } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { TEXT_FIELD } from './field';

  type TextareaProps = Omit<ComponentProps<typeof Textarea>, 'class' | 'value'>;

  let {
    value = $bindable(''),
    class: extra,
    ...rest
  }: TextareaProps & {
    value?: string;
    class?: ClassValue;
  } = $props();
</script>

<Textarea
  bind:value
  class={[TEXT_FIELD, 'field-sizing-content min-h-24 py-3', extra]}
  {...rest}
/>

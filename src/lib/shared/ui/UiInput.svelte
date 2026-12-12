<script lang="ts">
  import { Input } from '@ui-sdk/svelte/input';
  import type { ComponentProps } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { TEXT_FIELD } from './field';

  type InputProps = Omit<ComponentProps<typeof Input>, 'class' | 'value'>;

  let {
    value = $bindable(''),
    class: extra,
    ...rest
  }: InputProps & {
    value?: string;
    class?: ClassValue;
  } = $props();
</script>

<Input bind:value class={[TEXT_FIELD, 'min-h-12 py-1', extra]} {...rest} />

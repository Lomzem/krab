<script lang="ts" module>
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';

  const BASE = [
    'inline-flex touch-manipulation items-center justify-center gap-2 rounded-control py-2',
    FOCUS,
    PRESS,
    'not-aria-disabled:active:brightness-90 disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-60',
    'data-pending:cursor-progress data-pending:opacity-100 motion-safe:data-pending:animate-pulse'
  ];

  const SIZES = {
    default: 'min-h-12 px-4 text-control',
    compact: 'min-h-11 px-3 text-base'
  };

  const VARIANTS = {
    action: 'bg-action font-semibold text-action-foreground',
    primary: 'bg-primary font-semibold text-primary-foreground',
    outline: 'bg-secondary font-medium text-secondary-foreground',
    'accent-outline': 'bg-accent font-medium text-accent-foreground',
    destructive: 'bg-destructive/10 font-semibold text-destructive',
    'destructive-ghost':
      'font-medium text-destructive not-aria-disabled:active:bg-destructive/10'
  };

  export type UiButtonVariant = keyof typeof VARIANTS;
  export type UiButtonSize = keyof typeof SIZES;
</script>

<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import type { ComponentProps, Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { ClassValue } from 'svelte/elements';

  type ButtonProps = Omit<ComponentProps<typeof Button>, 'class' | 'children'>;

  let {
    variant = 'outline',
    size = 'default',
    attach,
    pending = false,
    class: extra,
    children,
    ...rest
  }: ButtonProps & {
    variant?: UiButtonVariant;
    size?: UiButtonSize;
    pending?: boolean;
    attach?: Attachment<HTMLButtonElement>;
    class?: ClassValue;
    children?: Snippet;
  } = $props();
</script>

<Button
  {@attach attach}
  class={[BASE, SIZES[size], VARIANTS[variant], extra]}
  aria-busy={pending || undefined}
  data-pending={pending || undefined}
  {...rest}
>
  {@render children?.()}
</Button>

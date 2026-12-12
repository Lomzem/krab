<script lang="ts" module>
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';

  const BASE = [
    'inline-flex touch-manipulation items-center justify-center gap-2 rounded-control py-2 font-semibold',
    FOCUS,
    PRESS,
    'disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-60'
  ];

  const SIZES = {
    default: 'min-h-12 px-4 text-control',
    compact: 'min-h-11 px-3 text-base'
  };

  const FILLED = 'active:brightness-95';
  const GHOST =
    'not-aria-disabled:hover:bg-accent not-aria-disabled:active:bg-muted';
  const OUTLINE = ['border bg-card', GHOST];

  const VARIANTS = {
    action: [FILLED, 'bg-action text-action-foreground'],
    primary: [FILLED, 'bg-primary text-primary-foreground'],
    outline: [OUTLINE, 'border-input text-foreground'],
    'accent-outline': [OUTLINE, 'border-primary-ink text-primary-ink'],
    destructive: [OUTLINE, 'border-destructive text-destructive'],
    'destructive-ghost': [GHOST, 'text-destructive']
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
    class: extra,
    children,
    ...rest
  }: ButtonProps & {
    variant?: UiButtonVariant;
    size?: UiButtonSize;
    attach?: Attachment<HTMLButtonElement>;
    class?: ClassValue;
    children?: Snippet;
  } = $props();
</script>

<Button
  {@attach attach}
  class={[BASE, SIZES[size], VARIANTS[variant], extra]}
  {...rest}
>
  {@render children?.()}
</Button>

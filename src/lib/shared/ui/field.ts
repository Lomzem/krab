import { FOCUS } from '#lib/shared/control-states.js';

export const TEXT_FIELD = [
  'w-full min-w-0 rounded-control border border-input bg-background px-3 text-control text-foreground placeholder:text-muted-foreground',
  FOCUS,
  'focus-visible:not-aria-invalid:border-ring aria-invalid:border-2 aria-invalid:border-destructive disabled:cursor-not-allowed disabled:opacity-50'
];

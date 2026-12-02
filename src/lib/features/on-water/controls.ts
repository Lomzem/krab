import { FOCUS, PRESS } from '#lib/shared/control-states.js';

const SHAPE = `inline-flex min-h-12 touch-manipulation items-center justify-center gap-2 rounded-control px-4 text-control font-semibold ${FOCUS} ${PRESS} aria-disabled:opacity-60`;

export const ACTION_BUTTON = `${SHAPE} bg-action text-action-foreground active:brightness-95`;

export const SOLID_BUTTON = `${SHAPE} bg-primary text-primary-foreground active:brightness-95`;

export const QUIET_BUTTON = `${SHAPE} border border-input bg-card text-foreground active:bg-muted`;

export const DESTRUCTIVE_BUTTON = `${SHAPE} border border-destructive bg-card text-destructive active:bg-muted`;

export const DESTRUCTIVE_TEXT_BUTTON = `${SHAPE} text-destructive active:bg-muted`;

export const PRIMARY_BUTTON = `${SHAPE} border border-primary-ink bg-card text-primary-ink active:bg-muted`;

export const PROBLEM =
  'rounded-md bg-destructive/10 px-3 py-2 text-base font-medium text-destructive';

export const DAY_CHOICE =
  'relative flex min-h-12 cursor-pointer touch-manipulation items-center justify-center gap-1 rounded-control border border-input bg-card px-2 text-center text-base font-medium data-checked:border-primary-ink data-checked:bg-accent data-checked:text-accent-foreground';

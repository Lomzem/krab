export const PROBLEM =
  'rounded-control bg-destructive/10 px-3 py-2 text-base font-medium text-destructive';

export const KIND_CHOICE =
  'flex cursor-pointer touch-manipulation items-center justify-center font-medium text-muted-foreground data-checked:bg-primary data-checked:font-semibold data-checked:text-primary-foreground';

export const DAY_CHOICE =
  'relative flex min-h-12 cursor-pointer touch-manipulation items-center justify-center gap-1 rounded-control bg-secondary px-2 text-center text-base font-medium text-secondary-foreground data-checked:bg-primary data-checked:text-primary-foreground';

export type CrewAlert = 'conflict' | 'unsent' | null;

export const crewAlertOf = (
  conflictCount: number,
  recoveryCount: number
): CrewAlert => {
  if (conflictCount > 0) return 'conflict';
  if (recoveryCount > 0) return 'unsent';
  return null;
};

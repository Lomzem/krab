export const PROBLEM =
  'rounded-control bg-destructive/10 px-3 py-2 text-base font-medium text-destructive';

export const KIND_CHOICE =
  'flex cursor-pointer touch-manipulation items-center justify-center font-medium text-muted-foreground data-checked:bg-primary data-checked:font-semibold data-checked:text-primary-foreground';

export const DAY_CHOICE =
  'flex min-h-[48px] cursor-pointer touch-manipulation items-center justify-center px-2 py-1 text-center text-base font-medium data-checked:bg-primary data-checked:font-semibold data-checked:text-primary-foreground';

export type CrewAlert = 'conflict' | 'unsent' | null;

export const crewAlertOf = (
  conflictCount: number,
  recoveryCount: number
): CrewAlert => {
  if (conflictCount > 0) return 'conflict';
  if (recoveryCount > 0) return 'unsent';
  return null;
};

import type { Catch, Fate, Species } from './types';

export const SPECIES = ['dungeness', 'rock'] as const satisfies Species[];
export const FATES = ['kept', 'released'] as const satisfies Fate[];

export const SPECIES_NAMES: Record<Species, string> = {
  dungeness: 'Dungeness',
  rock: 'Rock'
};

export const NOTHING_CAUGHT: Catch = {
  dungeness: { kept: 0, released: 0 },
  rock: { kept: 0, released: 0 }
};

const counts = (recorded: Catch) =>
  SPECIES.flatMap((species) =>
    FATES.map((fate) => ({ species, fate, count: recorded[species][fate] }))
  );

export const sameCatch = (a: Catch | null, b: Catch | null) =>
  a === null || b === null
    ? a === b
    : counts(a).every(({ species, fate, count }) => b[species][fate] === count);

export const addCatch = (a: Catch, b: Catch): Catch => ({
  dungeness: {
    kept: a.dungeness.kept + b.dungeness.kept,
    released: a.dungeness.released + b.dungeness.released
  },
  rock: {
    kept: a.rock.kept + b.rock.kept,
    released: a.rock.released + b.rock.released
  }
});

export const totalCatch = (catches: readonly (Catch | null)[]) =>
  catches.reduce<Catch | null>(
    (total, recorded) =>
      recorded === null ? total : addCatch(total ?? NOTHING_CAUGHT, recorded),
    null
  );

export const catchText = (recorded: Catch | null) => {
  if (!recorded) return 'Catch not recorded';
  const parts = counts(recorded)
    .filter(({ count }) => count > 0)
    .map(
      ({ species, fate, count }) =>
        `${String(count)} ${SPECIES_NAMES[species]} ${fate}`
    );
  return parts.length === 0 ? 'Nothing caught' : parts.join(', ');
};

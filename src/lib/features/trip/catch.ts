import type { Catch, Fate, Species, SpeciesCatch } from './types';

export const SPECIES = ['dungeness', 'rock'] as const satisfies Species[];
export const FATES = ['kept', 'released'] as const satisfies Fate[];

export const SPECIES_NAMES: Record<keyof Catch, string> = {
  dungeness: 'Dungeness',
  rock: 'Rock',
  unspecified: 'unspecified'
};

export const NOTHING_CAUGHT: Catch = {
  dungeness: { kept: 0, released: 0 },
  rock: { kept: 0, released: 0 }
};

const counts = (recorded: Catch) =>
  ([...SPECIES, 'unspecified'] as const).flatMap((species) =>
    FATES.map((fate) => ({
      species,
      fate,
      count: recorded[species]?.[fate] ?? 0
    }))
  );

export const sameCatch = (a: Catch | null, b: Catch | null) =>
  a === null || b === null
    ? a === b
    : counts(a).every(
        ({ species, fate, count }) => (b[species]?.[fate] ?? 0) === count
      );

const sum = (a?: SpeciesCatch, b?: SpeciesCatch) => ({
  kept: (a?.kept ?? 0) + (b?.kept ?? 0),
  released: (a?.released ?? 0) + (b?.released ?? 0)
});

export const addCatch = (a: Catch, b: Catch): Catch => ({
  dungeness: sum(a.dungeness, b.dungeness),
  rock: sum(a.rock, b.rock),
  ...(a.unspecified || b.unspecified
    ? { unspecified: sum(a.unspecified, b.unspecified) }
    : {})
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

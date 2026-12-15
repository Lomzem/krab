import { validDepth, type Drop } from '#lib/features/trip/index.js';

export type BaitChoice = { key: string; label: string };

export type SetupChoices = {
  baits: readonly BaitChoice[];
  depths: readonly number[];
};

type SetupSource = {
  id: string;
  drops: readonly Pick<
    Drop,
    'id' | 'placedAt' | 'bait' | 'depthFt' | 'moves'
  >[];
};

export const baitLabel = (text: string) => text.trim().replace(/\s+/g, ' ');

export const baitKey = (text: string) =>
  baitLabel(text.normalize('NFC')).toLowerCase();

export const setupChoices = (
  trips: readonly SetupSource[],
  editedTripId: string,
  prepared: readonly Pick<Drop, 'bait' | 'depthFt'>[] = [],
  editedDropId?: string
): SetupChoices => {
  const baits = new Map<string, BaitChoice>();
  const depths = new Set<number>();
  const add = (bait: string, depth: number | null) => {
    const key = baitKey(bait);
    if (key !== '' && !baits.has(key)) {
      baits.set(key, { key, label: baitLabel(bait) });
    }
    if (depths.size < 2 && depth !== null && validDepth(depth))
      depths.add(depth);
  };
  for (const { bait, depthFt } of prepared) add(bait, depthFt);
  const placements = [];
  for (const trip of trips) {
    const edited = trip.id === editedTripId;
    for (const { id, placedAt, bait, depthFt, moves } of trip.drops) {
      placements.push({
        id,
        edited,
        placedAt,
        bait,
        depthFt: edited && id === editedDropId ? null : depthFt
      });
      for (const move of moves ?? []) {
        placements.push({
          id,
          edited,
          placedAt: move.placedAt,
          bait: move.bait ?? '',
          depthFt: move.depthFt ?? null
        });
      }
    }
  }
  placements.sort(
    (a, b) =>
      Number(b.edited) - Number(a.edited) ||
      b.placedAt - a.placedAt ||
      (a.id < b.id ? -1 : Number(a.id > b.id))
  );
  for (const { bait, depthFt } of placements) add(bait, depthFt);
  return { baits: [...baits.values()], depths: [...depths] };
};

export const baitMatches = (
  choices: readonly BaitChoice[],
  bait: string,
  filtering: boolean
) => {
  const typed = baitKey(bait);
  return choices.filter(({ key, label }) =>
    key === typed
      ? filtering && label !== bait
      : !filtering || key.includes(typed)
  );
};

export const savedBait = (
  bait: string,
  original: string,
  choices: readonly BaitChoice[]
) => {
  const key = baitKey(bait);
  if (key === baitKey(original)) return original;
  return choices.find((choice) => choice.key === key)?.label ?? baitLabel(bait);
};

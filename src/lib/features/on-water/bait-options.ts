import type { Drop } from '#lib/features/trip/index.js';

export type BaitChoice = { key: string; label: string };

type BaitSource = {
  id: string;
  drops: readonly Pick<Drop, 'id' | 'placedAt' | 'bait'>[];
};

const baitLabel = (text: string) => text.trim().replace(/\s+/g, ' ');

const baitKey = (text: string) =>
  baitLabel(text.normalize('NFC')).toLowerCase();

export const baitChoices = (
  trips: readonly BaitSource[],
  editedTripId: string
): BaitChoice[] => {
  const placements = trips
    .flatMap((trip) =>
      trip.drops.map((drop) => ({ ...drop, edited: trip.id === editedTripId }))
    )
    .sort(
      (a, b) =>
        Number(b.edited) - Number(a.edited) ||
        b.placedAt - a.placedAt ||
        (a.id < b.id ? -1 : Number(a.id > b.id))
    );
  const choices = new Map<string, BaitChoice>();
  for (const { bait } of placements) {
    const key = baitKey(bait);
    if (key !== '' && !choices.has(key)) {
      choices.set(key, { key, label: baitLabel(bait) });
    }
  }
  return [...choices.values()];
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

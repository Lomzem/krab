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

type Placement = {
  id: string;
  placedAt: number;
  bait: string;
  depthFt: number | null;
  moved: boolean;
};

type Rank = { placedAt: number; id: string; trip: number; order: number };

type Ranked<T> = Omit<Rank, 'trip'> & T;

type Summary = {
  placements: readonly Placement[];
  baits: ReadonlyMap<string, Ranked<BaitChoice>>;
  depths: readonly Ranked<{ depth: number }>[];
};

const summaries = new WeakMap<SetupSource, Summary>();

const latestFirst = (a: Placement, b: Placement) =>
  b.placedAt - a.placedAt || (a.id < b.id ? -1 : Number(a.id > b.id));

const before = (a: Rank, b: Rank) => {
  if (a.placedAt !== b.placedAt) return a.placedAt > b.placedAt;
  if (a.id !== b.id) return a.id < b.id;
  return a.trip < b.trip || (a.trip === b.trip && a.order < b.order);
};

const byRank = (a: Rank, b: Rank) => {
  if (before(a, b)) return -1;
  return before(b, a) ? 1 : 0;
};

const placementsOf = (trip: SetupSource) => {
  const placements: Placement[] = [];
  for (const { id, placedAt, bait, depthFt, moves } of trip.drops) {
    placements.push({ id, placedAt, bait, depthFt, moved: false });
    for (const move of moves ?? []) {
      placements.push({
        id,
        placedAt: move.placedAt,
        bait: move.bait ?? '',
        depthFt: move.depthFt ?? null,
        moved: true
      });
    }
  }
  return placements.sort(latestFirst);
};

const savedDepth = (depth: number | null): depth is number =>
  depth !== null && validDepth(depth);

const summaryOf = (trip: SetupSource): Summary => {
  const cached = summaries.get(trip);
  if (cached) return cached;
  const placements = placementsOf(trip);
  const baits = new Map<string, Ranked<BaitChoice>>();
  const depths: Ranked<{ depth: number }>[] = [];
  for (const [order, { id, placedAt, bait, depthFt }] of placements.entries()) {
    const key = baitKey(bait);
    if (key !== '' && !baits.has(key))
      baits.set(key, { key, label: baitLabel(bait), id, placedAt, order });
    if (
      depths.length < 2 &&
      savedDepth(depthFt) &&
      !depths.some(({ depth }) => depth === depthFt)
    )
      depths.push({ depth: depthFt, id, placedAt, order });
  }
  const summary = { placements, baits, depths };
  summaries.set(trip, summary);
  return summary;
};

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
    if (depths.size < 2 && savedDepth(depth)) depths.add(depth);
  };
  for (const { bait, depthFt } of prepared) add(bait, depthFt);
  const edited = trips.filter(({ id }) => id === editedTripId);
  const editedPlacements =
    edited.length === 1
      ? summaryOf(edited[0]).placements
      : edited.flatMap((trip) => summaryOf(trip).placements).sort(latestFirst);
  for (const { id, bait, depthFt, moved } of editedPlacements)
    add(bait, !moved && id === editedDropId ? null : depthFt);
  const winners = new Map<string, Rank & BaitChoice>();
  const candidates: (Rank & { depth: number })[] = [];
  for (const [index, trip] of trips.entries()) {
    if (trip.id === editedTripId) continue;
    const summary = summaryOf(trip);
    for (const [key, choice] of summary.baits) {
      if (baits.has(key)) continue;
      const ranked = { ...choice, trip: index };
      const seen = winners.get(key);
      if (!seen || before(ranked, seen)) winners.set(key, ranked);
    }
    for (const depth of summary.depths)
      candidates.push({ ...depth, trip: index });
  }
  for (const { key, label } of [...winners.values()].sort(byRank))
    baits.set(key, { key, label });
  for (const { depth } of candidates.sort(byRank))
    if (depths.size < 2) depths.add(depth);
  return { baits: [...baits.values()], depths: [...depths] };
};

const MOST_SHOWN = 50;

export const baitMatches = (
  choices: readonly BaitChoice[],
  bait: string,
  filtering: boolean
) => {
  const typed = baitKey(bait);
  const shown: BaitChoice[] = [];
  for (const choice of choices) {
    if (shown.length === MOST_SHOWN) break;
    const { key, label } = choice;
    if (
      key === typed
        ? filtering && label !== bait
        : !filtering || key.includes(typed)
    )
      shown.push(choice);
  }
  return shown;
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

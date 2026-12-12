import {
  firstPlacedAt,
  placementOf,
  reconcileGear,
  type Drop,
  type Gear,
  type Kind,
  type Placement,
  type Trip
} from '#lib/features/trip/index.js';

const placementsOf = (drop: Drop): readonly Placement[] => [
  ...(drop.moves ?? []),
  placementOf(drop)
];

const placementKey = ({ placedAt, position, noPosition }: Placement) =>
  [
    placedAt,
    position?.lat,
    position?.lon,
    position?.accuracyM,
    noPosition
  ].join('|');

const byPlacement = (a: Placement, b: Placement) =>
  a.placedAt - b.placedAt || placementKey(a).localeCompare(placementKey(b));

const withPlacements = (drop: Drop, local: Drop, remote: Drop): Drop => {
  const own = placementsOf(local);
  const all = new Map(
    [...own, ...placementsOf(remote)].map((item) => [placementKey(item), item])
  );
  if (all.size === own.length) return drop;
  const ordered = [...all.values()].sort(byPlacement);
  const current = ordered.at(-1) ?? placementOf(drop);
  return { ...drop, ...current, moves: ordered.slice(0, -1) };
};

const collectedFrom = (drop: Drop, from: Drop): Drop =>
  from.collectedAt === null
    ? { ...drop, collectedAt: null, catch: null }
    : { ...drop, collectedAt: from.collectedAt, catch: from.catch };

const mergeCollection = (local: Drop, remote: Drop): Drop => {
  if (local.collectedAt === null) return collectedFrom(local, remote);
  if (local.catch === null && remote.catch !== null) {
    return collectedFrom(local, remote);
  }
  return local;
};

const mergeDrop = (local: Drop, remote: Drop): Drop =>
  withPlacements(mergeCollection(local, remote), local, remote);

const mergeGear = (local: Gear, remote: Gear): Gear =>
  local.code === undefined && remote.code !== undefined
    ? { ...local, code: remote.code }
    : local;

const insertBefore = <T>(
  items: readonly T[],
  item: T,
  isLater: (other: T) => boolean
) => {
  const index = items.findIndex(isLater);
  return index < 0
    ? [...items, item]
    : [...items.slice(0, index), item, ...items.slice(index)];
};

const unionById = <T extends { id: string }>(
  local: readonly T[],
  remote: readonly T[],
  pick: (local: T, remote: T) => T,
  time: (item: T) => number
) => {
  const mine = new Map(local.map((item) => [item.id, item]));
  let merged = remote.map((item) => {
    const own = mine.get(item.id);
    return own ? pick(own, item) : item;
  });
  const known = new Set(remote.map((item) => item.id));
  for (const item of local) {
    if (known.has(item.id)) continue;
    const at = time(item);
    merged = insertBefore(
      merged,
      item,
      (other) => time(other) > at || (time(other) === at && other.id > item.id)
    );
  }
  return merged;
};

const firstDrops = (drops: readonly Drop[]) => {
  const first = new Map<string, number>();
  for (const drop of drops) {
    if (!first.has(drop.gearId)) first.set(drop.gearId, firstPlacedAt(drop));
  }
  return first;
};

const renumbered = (
  gear: readonly Gear[],
  next: Record<Kind, number>
): { gear: Gear[]; next: Record<Kind, number> } => {
  const highest = (kind: Kind) =>
    Math.max(
      next[kind],
      ...gear
        .filter((item) => item.kind === kind)
        .map((item) => item.number + 1)
    );
  const counters: Record<Kind, number> = {
    pot: highest('pot'),
    net: highest('net')
  };
  const used: Record<Kind, Set<number>> = { pot: new Set(), net: new Set() };
  const numbered = gear.map((item) => {
    const taken = used[item.kind];
    const number = taken.has(item.number) ? counters[item.kind] : item.number;
    taken.add(number);
    counters[item.kind] = Math.max(counters[item.kind], number + 1);
    return number === item.number ? item : { ...item, number };
  });
  return { gear: numbered, next: counters };
};

const endedAt = (local: Trip, remote: Trip) => {
  if (local.endedAt === null) return remote.endedAt;
  if (remote.endedAt === null) return local.endedAt;
  return Math.max(local.endedAt, remote.endedAt);
};

export const mergeTrips = (local: Trip, remote: Trip): Trip => {
  const drops = unionById(local.drops, remote.drops, mergeDrop, firstPlacedAt);
  const first = firstDrops(drops);
  const gear = unionById(
    local.gear,
    remote.gear,
    mergeGear,
    (item) => first.get(item.id) ?? Number.MAX_SAFE_INTEGER
  );
  const numbered = renumbered(gear, {
    pot: Math.max(local.next.pot, remote.next.pot),
    net: Math.max(local.next.net, remote.next.net)
  });
  return reconcileGear({
    id: local.id,
    startedAt: Math.min(local.startedAt, remote.startedAt),
    endedAt: endedAt(local, remote),
    ...numbered,
    drops
  });
};

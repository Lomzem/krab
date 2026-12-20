import {
  canUndoLift,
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

const placementKey = (placement: Placement) => {
  if (placement.placementId) return 'move:' + placement.placementId;
  const { placedAt } = placement;
  const { position, noPosition } = placement.correction?.original ?? placement;
  return [
    placedAt,
    position?.lat,
    position?.lon,
    position?.accuracyM,
    noPosition
  ].join('|');
};

const byPlacement = (a: Placement, b: Placement) =>
  a.placedAt - b.placedAt || placementKey(a).localeCompare(placementKey(b));

type Version = { at: number; id: string };
const newer = (a: Version | undefined, b: Version | undefined) =>
  !b || (a && (a.at > b.at || (a.at === b.at && a.id >= b.id)));

const reconcilePlacement = (own: Placement, other: Placement): Placement => {
  const a = own.alarm;
  const b = other.alarm;
  let alarm = newer(a, b) ? a : b;
  if (a && b && a.id === b.id) {
    const snoozedUntil = Math.max(a.snoozedUntil ?? 0, b.snoozedUntil ?? 0);
    alarm = {
      ...a,
      ...(snoozedUntil && { snoozedUntil }),
      ...((a.acknowledged || b.acknowledged) && { acknowledged: true })
    };
  }
  const current = newer(own.correction, other.correction) ? own : other;
  const located = current.position
    ? { position: current.position, noPosition: null }
    : { position: null, noPosition: current.noPosition };
  return {
    ...own,
    ...located,
    ...(current.correction && { correction: current.correction }),
    ...(alarm && { alarm })
  };
};

const withPlacements = (drop: Drop, remote: Drop): Drop => {
  const own = placementsOf(drop);
  const all = new Map(own.map((item) => [placementKey(item), item]));
  const remotePlacements = placementsOf(remote);
  for (const item of remotePlacements) {
    const key = placementKey(item);
    const prior = all.get(key);
    all.set(key, prior ? reconcilePlacement(item, prior) : item);
  }
  const complete = [own, remotePlacements].find(
    (items) => items.length === all.size
  );
  const ordered = complete
    ? complete.map((item) =>
        reconcilePlacement(item, all.get(placementKey(item)) ?? item)
      )
    : [...all.values()].sort(byPlacement);
  const current = ordered.at(-1) ?? placementOf(drop);
  const {
    placementId: _placementId,
    alarm: _alarm,
    correction: _correction,
    moves: _moves,
    ...rest
  } = drop;
  return {
    ...rest,
    ...current,
    ...(ordered.length > 1 && { moves: ordered.slice(0, -1) })
  };
};

const retrievalOf = (
  local: Drop,
  remote: Drop,
  undone: ReadonlySet<string>
) => {
  if (local.catch !== null) return local;
  if (remote.catch !== null) return remote;
  const a = local.liftId && !undone.has(local.liftId) ? local : null;
  const b = remote.liftId && !undone.has(remote.liftId) ? remote : null;
  if (a && b) {
    if (a.liftedAt === b.liftedAt) return a.liftId > b.liftId ? a : b;
    return a.liftedAt > b.liftedAt ? a : b;
  }
  if (a || b) return a ?? b;
  if (local.collectedAt !== null) return local;
  return remote.collectedAt !== null ? remote : null;
};

const mergeDrop = (
  local: Drop,
  remote: Drop,
  here: Trip,
  there: Trip
): Drop => {
  const undone = new Set([
    ...(local.undoneLiftIds ?? []),
    ...(remote.undoneLiftIds ?? [])
  ]);
  if (local.liftId && undone.has(local.liftId) && !canUndoLift(here, local))
    undone.delete(local.liftId);
  if (remote.liftId && undone.has(remote.liftId) && !canUndoLift(there, remote))
    undone.delete(remote.liftId);
  const {
    liftId: _liftId,
    liftedAt: _liftedAt,
    undoneLiftIds: _undone,
    ...placed
  } = withPlacements(local, remote);
  const details = {
    ...placed,
    ...(undone.size && { undoneLiftIds: [...undone].sort() })
  };
  const end = retrievalOf(local, remote, undone);
  if (!end) return { ...details, collectedAt: null, catch: null };
  if (end.liftedAt !== undefined) {
    return {
      ...details,
      liftId: end.liftId,
      liftedAt: Math.max(placed.placedAt, end.liftedAt),
      collectedAt: null,
      catch: null
    };
  }
  return {
    ...details,
    collectedAt: Math.max(placed.placedAt, end.collectedAt),
    catch: end.catch
  };
};

const mergeGear = (local: Gear, remote: Gear): Gear =>
  local.code === undefined && remote.code !== undefined
    ? { ...local, code: remote.code }
    : local;

const laterThan =
  <T extends { id: string }>(time: (item: T) => number) =>
  (a: T, b: T) =>
    time(a) > time(b) || (time(a) === time(b) && a.id > b.id);

const mergeOrdered = <T extends { id: string }>(
  merged: readonly T[],
  extra: readonly T[],
  later: (a: T, b: T) => boolean
) => {
  const sorted = extra.toSorted((a, b) => {
    if (later(a, b)) return 1;
    return later(b, a) ? -1 : 0;
  });
  const result: T[] = [];
  let next = 0;
  for (const item of merged) {
    for (; next < sorted.length; next += 1) {
      const local = sorted.at(next);
      if (!local || !later(item, local)) break;
      result.push(local);
    }
    result.push(item);
  }
  return [...result, ...sorted.slice(next)];
};

const unionById = <T extends { id: string }>(
  local: readonly T[],
  remote: readonly T[],
  pick: (local: T, remote: T) => T,
  time: (item: T) => number
) => {
  const mine = new Map(local.map((item) => [item.id, item]));
  const merged = remote.map((item) => {
    const own = mine.get(item.id);
    return own ? pick(own, item) : item;
  });
  const known = new Set(remote.map((item) => item.id));
  const extra = local.filter((item) => !known.has(item.id));
  return mergeOrdered(merged, extra, laterThan(time));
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
  const highest = (kind: Kind) => {
    let top = next[kind];
    for (const item of gear)
      if (item.kind === kind) top = Math.max(top, item.number + 1);
    return top;
  };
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
  const drops = unionById(
    local.drops,
    remote.drops,
    (a, b) => mergeDrop(a, b, local, remote),
    firstPlacedAt
  );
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

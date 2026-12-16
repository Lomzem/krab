import { Result } from 'effect';
import { DroppedAgain } from './failures';
import type { Deletion, Drop, Gear, Kind, Trip } from './types';

export type FoundDrop = { trip: Trip; drop: Drop; gear: Gear };

export const gearCodeKey = (code: string) => code.trim().toLowerCase();

export const soakEndedAt = (drop: Drop) => drop.liftedAt ?? drop.collectedAt;

export const isInWater = (
  drop: Drop
): drop is Drop & { collectedAt: null; liftedAt?: never } =>
  soakEndedAt(drop) === null;

const dropsOf = (trip: Trip, gearId: string) =>
  trip.drops.filter((drop) => drop.gearId === gearId);

const deployed = (trip: Trip, gearId: string) =>
  trip.drops.find((drop) => drop.gearId === gearId && isInWater(drop));

const namedGear = (trip: Trip, code: string) => {
  const key = gearCodeKey(code);
  return trip.gear.filter(
    (gear) => gear.code && gearCodeKey(gear.code) === key
  );
};

const namedIds = (trip: Trip, code: string) =>
  new Set(namedGear(trip, code).map((gear) => gear.id));

const assignmentForCode = (
  trip: Trip,
  code: string | undefined,
  kind: Kind
) => {
  if (!code) return {};
  const matches = namedGear(trip, code);
  for (const gear of matches) {
    const drop = deployed(trip, gear.id);
    if (drop) return { gear: gear.kind === kind ? gear : undefined, drop };
  }
  return { gear: matches.find((gear) => gear.kind === kind) };
};

const historyOf = (trip: Trip, gearId: string) => {
  const code = trip.gear.find((gear) => gear.id === gearId)?.code;
  if (!code) return dropsOf(trip, gearId);
  const ids = namedIds(trip, code);
  return trip.drops.filter((drop) => ids.has(drop.gearId));
};

const nonOverlapping = (trip: Trip, gearId: string) => {
  const drops = historyOf(trip, gearId);
  return drops.every((drop, index) => {
    const next = drops.at(index + 1);
    const end = soakEndedAt(drop);
    return !next || (end !== null && end <= firstPlacedAt(next));
  });
};

type Latest = { id: string; wet: boolean };

type Histories = {
  codes: ReadonlyMap<string, string | undefined>;
  byName: ReadonlyMap<string, Latest>;
  byGear: ReadonlyMap<string, Latest>;
};

const historiesByTrip = new WeakMap<Trip, Histories>();

const note = (latest: Map<string, Latest>, key: string, drop: Drop) => {
  const seen = latest.get(key);
  const wet = isInWater(drop);
  if (seen) {
    seen.id = drop.id;
    seen.wet ||= wet;
  } else latest.set(key, { id: drop.id, wet });
};

const historiesOf = (trip: Trip): Histories => {
  const cached = historiesByTrip.get(trip);
  if (cached) return cached;
  const codes = new Map<string, string | undefined>();
  const names = new Map<string, Set<string>>();
  for (const gear of trip.gear) {
    if (!codes.has(gear.id)) codes.set(gear.id, gear.code);
    if (!gear.code) continue;
    const keys = names.get(gear.id) ?? new Set<string>();
    keys.add(gearCodeKey(gear.code));
    names.set(gear.id, keys);
  }
  const byName = new Map<string, Latest>();
  const byGear = new Map<string, Latest>();
  for (const drop of trip.drops) {
    note(byGear, drop.gearId, drop);
    for (const key of names.get(drop.gearId) ?? []) note(byName, key, drop);
  }
  const histories = { codes, byName, byGear };
  historiesByTrip.set(trip, histories);
  return histories;
};

export const canDropAgain = (trip: Trip, drop: Drop, at = Infinity) => {
  const end = soakEndedAt(drop);
  if (trip.endedAt !== null || end === null || end > at) return false;
  const { codes, byName, byGear } = historiesOf(trip);
  const code = codes.get(drop.gearId);
  const latest = code ? byName.get(gearCodeKey(code)) : byGear.get(drop.gearId);
  return latest?.id === drop.id && !latest.wet;
};

export const canUndoCollect = (trip: Trip, drop: Drop) =>
  drop.collectedAt !== null && canDropAgain(trip, drop);

export const canUndoLift = (trip: Trip, drop: Drop) =>
  drop.liftedAt !== undefined && canDropAgain(trip, drop);

type Assignment = { trip: Trip; gear: Gear };

const assign = (
  trip: Trip,
  target: { kind: Kind; code?: string; gearId?: string },
  swapId: string | null
): Assignment | null => {
  const { kind, gearId } = target;
  const code = target.code?.trim();
  const { gear: existing, drop: other } = assignmentForCode(trip, code, kind);
  if ((other?.id ?? null) !== swapId || (other && !existing)) return null;
  if (existing) return { trip, gear: existing };
  const gear: Gear = {
    id: gearId ?? crypto.randomUUID(),
    kind,
    number: trip.next[kind],
    ...(code && { code })
  };
  return {
    gear,
    trip: {
      ...trip,
      gear: [...trip.gear, gear],
      next: { ...trip.next, [kind]: gear.number + 1 }
    }
  };
};

export const gearForPlacement = (
  trip: Trip,
  target: { kind: Kind; code?: string; gearId: string },
  at: number
) =>
  target.code && overlapsHistory(trip, target.code, at)
    ? null
    : assign(trip, target, null);

const withDrops = (trip: Trip, drops: readonly Drop[]): Trip => {
  const used = new Set(drops.map((drop) => drop.gearId));
  return {
    ...trip,
    gear: trip.gear.filter((item) => used.has(item.id)),
    drops
  };
};

export const withoutDrop = (trip: Trip, dropId: string): Trip | null => {
  const drops = trip.drops.filter((drop) => drop.id !== dropId);
  return drops.length === 0 ? null : withDrops(trip, drops);
};

export const reconcileGear = (trip: Trip): Trip => {
  const gear = new Map(trip.gear.map((item) => [item.id, item]));
  const next = { ...trip.next };
  const seen = new Set<string>();
  const deployedCodes = new Set<string>();
  const drops = trip.drops.toReversed().map((drop) => {
    const latest = !seen.has(drop.gearId);
    seen.add(drop.gearId);
    const item = gear.get(drop.gearId);
    if (!item || !isInWater(drop)) return drop;
    const key = item.code && gearCodeKey(item.code);
    if (latest && (!key || !deployedCodes.has(key))) {
      if (key) deployedCodes.add(key);
      return drop;
    }
    const shared = dropsOf(trip, item.id).length > 1;
    const id = shared ? `${item.id}:${drop.id}` : item.id;
    const { kind, number } = item;
    if (!shared) gear.set(id, { id, kind, number });
    else if (!gear.has(id)) {
      gear.set(id, { id, kind, number: next[kind] });
      next[kind] += 1;
    }
    return { ...drop, gearId: id, label: drop.label || item.code || '' };
  });
  return withDrops(
    { ...trip, gear: [...gear.values()], next },
    drops.reverse()
  );
};

const overlapsHistory = (
  trip: Trip,
  code: string,
  start: number,
  index = trip.drops.length
) => {
  const ids = namedIds(trip, code);
  return trip.drops.some((item, i) => {
    const end = soakEndedAt(item);
    return end !== null && (end > start || i > index) && ids.has(item.gearId);
  });
};

export const labelChoice = (
  { trip, drop, gear }: FoundDrop,
  target: string
) => {
  const code = target.trim();
  if (!gear.code || !code || !isInWater(drop) || trip.endedAt !== null)
    return null;
  const { gear: existing, drop: other } = assignmentForCode(
    trip,
    code,
    gear.kind
  );
  const overlaps = (name: string, incoming: Drop) =>
    overlapsHistory(
      trip,
      name,
      firstPlacedAt(incoming),
      trip.drops.indexOf(incoming)
    );
  if (other?.id === drop.id || overlaps(code, drop)) return null;
  if (other && (!existing || overlaps(gear.code, other))) return null;
  return { code, swapId: other?.id ?? null };
};

export const reassign = (
  found: FoundDrop,
  target: string,
  swapId: string | null
): Result.Result<Assignment, DroppedAgain> => {
  const { trip, drop, gear } = found;
  const choice = labelChoice(found, target);
  if (choice?.swapId !== swapId) {
    return Result.fail(new DroppedAgain({ dropId: drop.id }));
  }
  const next = assign(trip, { kind: gear.kind, code: choice.code }, swapId);
  if (!next) return Result.fail(new DroppedAgain({ dropId: drop.id }));
  const drops = trip.drops.map((item) => {
    if (item.id === drop.id) return { ...item, gearId: next.gear.id };
    if (item.id === swapId) return { ...item, gearId: gear.id };
    return item;
  });
  return Result.succeed({ trip: withDrops(next.trip, drops), gear: next.gear });
};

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

export const insertDrop = (drops: readonly Drop[], drop: Drop) =>
  insertBefore(drops, drop, (other) => other.placedAt > drop.placedAt);

export const firstPlacedAt = (drop: Drop) =>
  drop.moves?.[0]?.placedAt ?? drop.placedAt;

const firstDroppedAt = (trip: Trip, gearId: string) => {
  let first = Infinity;
  for (const drop of dropsOf(trip, gearId))
    first = Math.min(first, firstPlacedAt(drop));
  return first;
};

export const restoreIn = (
  trip: Trip,
  { drop, gear }: Deletion
): Result.Result<Trip, DroppedAgain> => {
  if (trip.drops.some((item) => item.id === drop.id)) {
    return Result.succeed(trip);
  }
  const match = assignmentForCode(trip, gear.code, gear.kind);
  const existing = trip.gear.find((item) => item.id === gear.id) ?? match.gear;
  const gearId = existing?.id ?? gear.id;
  const restored: Trip = {
    ...trip,
    gear: existing
      ? trip.gear
      : insertBefore(
          trip.gear,
          gear,
          (other) => firstDroppedAt(trip, other.id) > firstPlacedAt(drop)
        ),
    drops: insertDrop(trip.drops, { ...drop, gearId })
  };
  return nonOverlapping(restored, gearId)
    ? Result.succeed(restored)
    : Result.fail(new DroppedAgain({ dropId: drop.id }));
};

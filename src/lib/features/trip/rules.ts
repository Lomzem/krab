import { soakFields } from '#lib/shared/soak.js';
import { Result, Schema } from 'effect';
import {
  AnotherTripActive,
  CannotDropAgain,
  DroppedAgain,
  InvalidCatch,
  InvalidDepth,
  KindLocked,
  MovedSince,
  NotCollected,
  NotInWater
} from './failures';
import {
  canDropAgain,
  gearForPlacement,
  insertDrop,
  isInWater,
  restoreIn,
  type FoundDrop
} from './gear';
import {
  Catch,
  type Deletion,
  type Drop,
  type DropDetails,
  type DropEdit,
  type Gear,
  type Kind,
  type Located,
  type Move,
  type Placement,
  type Position,
  type Trip,
  type Trips
} from './types';

export const KINDS: readonly Kind[] = ['pot', 'net'];
export const KIND_NAMES: Record<Kind, string> = { pot: 'Pot', net: 'Net' };

export const isActive = (trip: Trip) => trip.endedAt === null;

export const activeOf = (trips: readonly Trip[]) =>
  trips.find(isActive) ?? null;

export const pastOf = (trips: readonly Trip[]) =>
  trips
    .filter((trip) => trip.endedAt !== null)
    .sort((a, b) => b.startedAt - a.startedAt);

export const tripsOf = (trips: readonly Trip[]): Trips => ({
  active: activeOf(trips),
  past: pastOf(trips)
});

export const endTrip = (trip: Trip, at: number): Trip | null =>
  trip.endedAt === null ? { ...trip, endedAt: at } : null;

export const gearName = (gear: Pick<Gear, 'code' | 'kind' | 'number'>) =>
  gear.code ?? `${KIND_NAMES[gear.kind]} ${String(gear.number)}`;

const newTrip = (startedAt: number): Trip => ({
  id: crypto.randomUUID(),
  startedAt,
  endedAt: null,
  gear: [],
  drops: [],
  next: { pot: 1, net: 1 }
});

declare const checked: unique symbol;

export type CheckedDetails = DropDetails & { readonly [checked]: true };

export const validDepth = (depthFt: number) =>
  Number.isFinite(depthFt) && depthFt >= 0;

export const checkedDetails = (
  details: DropDetails
): Result.Result<CheckedDetails, InvalidDepth> =>
  details.depthFt !== null && !validDepth(details.depthFt)
    ? Result.fail(new InvalidDepth({ depthFt: details.depthFt }))
    : Result.succeed({
        label: details.label.trim(),
        bait: details.bait.trim(),
        depthFt: details.depthFt,
        notes: details.notes.trim()
      } as CheckedDetails);

export const NO_DETAILS = {
  label: '',
  bait: '',
  depthFt: null,
  notes: ''
} as CheckedDetails;

export const hasDetails = (details: DropDetails) =>
  details.label !== '' ||
  details.bait !== '' ||
  details.depthFt !== null ||
  details.notes !== '';

type RepeatTarget = {
  readonly again: string;
  readonly code?: string;
  readonly details?: CheckedDetails;
};

export type DropTarget =
  | { kind: Kind; details?: CheckedDetails; code?: string }
  | RepeatTarget;

type NewGearTarget = {
  readonly kind: Kind;
  readonly gearId: string;
  readonly code?: string;
  readonly details: DropDetails;
};

export type DropCommand = {
  readonly dropId: string;
  readonly tapAt: number;
  readonly target: NewGearTarget | RepeatTarget;
};

export const dropCommand = (
  target: DropTarget,
  tapAt: number
): DropCommand => ({
  dropId: crypto.randomUUID(),
  tapAt,
  target:
    'kind' in target
      ? {
          kind: target.kind,
          gearId: crypto.randomUUID(),
          code: target.code,
          details: { ...(target.details ?? NO_DETAILS) }
        }
      : { ...target, details: target.details && { ...target.details } }
});

export type Placed = { trip: Trip; drop: Drop; gear: Gear; isNew: boolean };

export const findDrop = (
  trips: readonly Trip[],
  dropId: string,
  tripId?: string
): FoundDrop | null => {
  const candidates =
    tripId === undefined ? trips : trips.filter((trip) => trip.id === tripId);
  for (const trip of candidates) {
    const drop = trip.drops.find((item) => item.id === dropId);
    const gear = drop && trip.gear.find((item) => item.id === drop.gearId);
    if (drop) return gear ? { trip, drop, gear } : null;
  }
  return null;
};

const recorded = (trips: readonly Trip[], dropId: string): Placed | null => {
  const found = findDrop(trips, dropId);
  return found && { ...found, isNew: false };
};

const newDrop = (
  command: DropCommand,
  gear: Gear,
  where: Located,
  details: DropDetails
): Drop => ({
  id: command.dropId,
  gearId: gear.id,
  placedAt: command.tapAt,
  ...where,
  label: details.label,
  bait: details.bait,
  depthFt: details.depthFt,
  notes: details.notes,
  collectedAt: null,
  catch: null
});

const placeNew = (
  trips: readonly Trip[],
  command: DropCommand,
  target: NewGearTarget,
  where: Located
): Result.Result<Placed, CannotDropAgain> => {
  const base = activeOf(trips) ?? newTrip(command.tapAt);
  const assigned = gearForPlacement(base, target, command.tapAt);
  if (!assigned) {
    return Result.fail(new CannotDropAgain({ dropId: command.dropId }));
  }
  const { trip, gear } = assigned;
  const drop = newDrop(command, gear, where, target.details);
  return Result.succeed({
    trip: { ...trip, drops: [...trip.drops, drop] },
    drop,
    gear,
    isNew: true
  });
};

const placeAgain = (
  trips: readonly Trip[],
  command: DropCommand,
  target: RepeatTarget,
  where: Located
): Result.Result<Placed, CannotDropAgain> => {
  const active = activeOf(trips);
  const source = active && findDrop([active], target.again);
  if (
    !source ||
    (target.code !== undefined && source.gear.code !== target.code) ||
    !canDropAgain(source.trip, source.drop, command.tapAt)
  ) {
    return Result.fail(new CannotDropAgain({ dropId: target.again }));
  }
  const { gear } = source;
  const { label, bait, depthFt } = source.drop;
  const drop = newDrop(
    command,
    gear,
    where,
    target.details ?? { label, bait, depthFt, notes: '' }
  );
  const trip = { ...source.trip, drops: [...source.trip.drops, drop] };
  return Result.succeed({ trip, drop, gear, isNew: true });
};

export const placeDrop = (
  trips: readonly Trip[],
  command: DropCommand,
  where: Located
): Result.Result<Placed, CannotDropAgain> => {
  const done = recorded(trips, command.dropId);
  if (done) return Result.succeed(done);
  const { target } = command;
  return 'kind' in target
    ? placeNew(trips, command, target, where)
    : placeAgain(trips, command, target, where);
};

const isCatch = Schema.is(Catch);

const replaceDrop = (trip: Trip, changed: Drop): Trip => ({
  ...trip,
  drops: trip.drops.map((drop) => (drop.id === changed.id ? changed : drop))
});

export const editDrop = (
  trip: Trip,
  drop: Drop,
  edit: DropEdit
): Result.Result<Trip, InvalidDepth | InvalidCatch | NotCollected> => {
  const checked = checkedDetails(edit.details);
  if (Result.isFailure(checked)) return Result.fail(checked.failure);
  if (edit.catch && !isCatch(edit.catch)) {
    return Result.fail(new InvalidCatch({ catch: edit.catch }));
  }
  const trimmed = checked.success;
  if (drop.collectedAt === null) {
    return edit.catch
      ? Result.fail(new NotCollected({ dropId: drop.id }))
      : Result.succeed(replaceDrop(trip, { ...drop, ...trimmed }));
  }
  return Result.succeed(
    replaceDrop(trip, { ...drop, ...trimmed, catch: edit.catch })
  );
};

export type Retrieval = 'collect' | 'lift';

export const retrieveDrop = (
  trip: Trip,
  drop: Drop,
  action: Retrieval,
  at: number
) => {
  if (!isInWater(drop)) return null;
  const endedAt = Math.max(drop.placedAt, at);
  return replaceDrop(
    trip,
    action === 'lift'
      ? { ...drop, liftId: crypto.randomUUID(), liftedAt: endedAt }
      : { ...drop, collectedAt: endedAt }
  );
};

export const undoRetrieval = (
  trip: Trip,
  drop: Drop,
  action: Retrieval
): Result.Result<Trip | null, DroppedAgain> => {
  if (
    action === 'lift' ? drop.liftedAt === undefined : drop.collectedAt === null
  )
    return Result.succeed(null);
  if (!canDropAgain(trip, drop)) {
    return Result.fail(new DroppedAgain({ dropId: drop.id }));
  }
  const { liftId, liftedAt: _liftedAt, ...details } = drop;
  return Result.succeed(
    replaceDrop(trip, {
      ...details,
      ...(liftId && {
        undoneLiftIds: [...(drop.undoneLiftIds ?? []), liftId].sort()
      }),
      collectedAt: null,
      catch: null
    })
  );
};

export const canChangeKind = (trip: Trip, gearId: string) =>
  trip.drops.filter((drop) => drop.gearId === gearId).length === 1;

export const switchKind = (
  trip: Trip,
  drop: Drop,
  kind: Kind
): Result.Result<{ trip: Trip; gear: Gear }, KindLocked> => {
  const gear = trip.gear.find((item) => item.id === drop.gearId);
  if (gear?.kind === kind) return Result.succeed({ trip, gear });
  if (!gear || !canChangeKind(trip, gear.id)) {
    return Result.fail(new KindLocked({ dropId: drop.id }));
  }
  const changed: Gear = { ...gear, kind, number: trip.next[kind] };
  return Result.succeed({
    trip: {
      ...trip,
      gear: trip.gear.map((item) => (item.id === gear.id ? changed : item)),
      next: { ...trip.next, [kind]: changed.number + 1 }
    },
    gear: changed
  });
};

export const deletionOf = (trip: Trip, drop: Drop, gear: Gear): Deletion => {
  const { id, startedAt, endedAt, next } = trip;
  return { trip: { id, startedAt, endedAt, next }, drop, gear };
};

export const restoreDrop = (
  trips: readonly Trip[],
  deletion: Deletion
): Result.Result<Trip, AnotherTripActive | DroppedAgain> => {
  const existing = trips.find((trip) => trip.id === deletion.trip.id);
  if (existing) return restoreIn(existing, deletion);
  const active = activeOf(trips);
  if (deletion.trip.endedAt === null && active) {
    return Result.fail(new AnotherTripActive({ tripId: active.id }));
  }
  return Result.succeed({
    ...deletion.trip,
    gear: [deletion.gear],
    drops: [deletion.drop]
  });
};

export const placementOf = (drop: Drop): Placement => {
  const { placedAt, bait, depthFt, position, noPosition } = drop;
  const fields = { placedAt, bait, depthFt, ...soakFields(drop) };
  return position
    ? { ...fields, position, noPosition: null }
    : { ...fields, position: null, noPosition };
};

const withMoves = (drop: Drop, moves: readonly Placement[]): Drop => {
  const {
    placementId: _placementId,
    moves: _replaced,
    alarm: _alarm,
    correction: _correction,
    ...rest
  } = drop;
  return moves.length > 0 ? { ...rest, moves } : rest;
};

export const moveDrop = (
  trip: Trip,
  drop: Drop,
  at: number,
  position: Position
): Result.Result<{ trip: Trip; move: Move }, NotInWater> => {
  if (trip.endedAt !== null || !isInWater(drop)) {
    return Result.fail(new NotInWater({ dropId: drop.id }));
  }
  const moves = [...(drop.moves ?? []), placementOf(drop)];
  const placementId = crypto.randomUUID();
  const moved: Drop = {
    ...withMoves(drop, moves),
    placementId,
    placedAt: at,
    position,
    noPosition: null
  };
  return Result.succeed({
    trip: {
      ...trip,
      drops: [...trip.drops.filter((item) => item.id !== drop.id), moved]
    },
    move: { dropId: drop.id, placementId, placedAt: at, moves: moves.length }
  });
};

export const unmoveDrop = (
  trip: Trip,
  drop: Drop,
  move: Move
): Result.Result<Trip, MovedSince> => {
  const moves = drop.moves ?? [];
  const prior = moves.at(-1);
  if (
    !prior ||
    trip.endedAt !== null ||
    !isInWater(drop) ||
    drop.placementId !== move.placementId ||
    drop.alarm ||
    drop.correction ||
    drop.placedAt !== move.placedAt ||
    moves.length !== move.moves
  ) {
    return Result.fail(new MovedSince({ dropId: drop.id }));
  }
  const back: Drop = {
    ...withMoves(drop, moves.slice(0, -1)),
    ...prior,
    bait: drop.bait,
    depthFt: drop.depthFt
  };
  return Result.succeed({
    ...trip,
    drops: insertDrop(
      trip.drops.filter((item) => item.id !== drop.id),
      back
    )
  });
};

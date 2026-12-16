import { Data, Deferred, Effect, Fiber, Result } from 'effect';
import { availabilityForDrop, dropDeadline } from './availability';
import {
  CannotDropAgain,
  SharedSessionActive,
  SharedSessionEnded
} from './failures';
import { canDropAgain, gearCodeKey } from './gear';
import { roughness, type SpokenText } from './queries';
import {
  dropCommand,
  findDrop,
  gearName,
  isActive,
  placeDrop,
  type DropCommand,
  type DropTarget
} from './rules';
import { isSharedActiveFor } from './shared-projection';
import {
  applySharedOp,
  projectSharedTrip,
  replaySharedState,
  soakEndedAtOf
} from './shared-reducer';
import type {
  PlaceDropOp,
  SharedConfirmedState,
  SharedGearRecord,
  SharedLocalState,
  SharedOutboxOp
} from './shared-types';
import type {
  SharedTargetSession,
  StorageFailed,
  TripStorage
} from './storage';
import type {
  Drop,
  Fix,
  Kind,
  Located,
  PositionSource,
  Trip,
  TripDeps
} from './types';

export type PlacedDrop = {
  trip: Trip;
  drop: Drop;
  name: string;
  rough: SpokenText | null;
  opId?: string;
};

export class DropCancelled extends Data.TaggedError('DropCancelled') {}

export type DropStoreError =
  | DropNotSaved
  | CannotDropAgain
  | SharedSessionActive
  | SharedSessionEnded;

export class DropNotSaved extends Data.TaggedError('DropNotSaved')<{
  readonly cause: StorageFailed;
  readonly tapAt: number;
  readonly hasPosition: boolean;
  readonly retry: Effect.Effect<PlacedDrop, DropStoreError>;
}> {}

export type DropPhase = 'acquiring' | 'saving' | 'settled';

export type DropAttempt = {
  readonly deadline: number;
  readonly phase: () => DropPhase;
  readonly subscribe: (listener: () => void) => () => void;
  readonly saveWithoutPosition: () => void;
  readonly cancel: () => void;
  readonly result: Effect.Effect<PlacedDrop, DropCancelled | DropStoreError>;
};

const located = (fix: Fix): Located => ({
  position: { lat: fix.lat, lon: fix.lon, accuracyM: fix.accuracyM },
  noPosition: null
});

const SKIPPED: Located = { position: null, noPosition: 'skipped' };
const NO_FIX: Located = { position: null, noPosition: 'no-fix' };
const DENIED: Located = { position: null, noPosition: 'denied' };

const settledAt = (positions: PositionSource, tapAt: number, now: number) => {
  const status = availabilityForDrop(
    { denied: positions.denied(), fix: positions.latest() },
    tapAt,
    now
  );
  if (status.kind === 'denied') return DENIED;
  if (status.kind === 'ready') return located(status.fix);
  return null;
};

const existingGearForCode = (
  state: SharedConfirmedState,
  code: string
): SharedGearRecord | undefined => {
  const key = gearCodeKey(code);
  return Object.values(state.gear).find(
    (item): item is SharedGearRecord =>
      item !== undefined && !item.deleted && item.codeKey === key
  );
};

const codeBusyOrOverlaps = (
  state: SharedConfirmedState,
  gear: SharedGearRecord,
  kind: Kind,
  at: number
): boolean => {
  if (gear.kind !== kind) return true;
  for (const drop of Object.values(state.drops)) {
    if (!drop || drop.deleted || drop.gearId !== gear.gearId) continue;
    if (drop.active) return true;
    const end = soakEndedAtOf(drop);
    if (end !== null && end > at) return true;
  }
  return false;
};

const sharedOpFromCommand = (
  current: SharedConfirmedState,
  command: DropCommand,
  where: Located
): Result.Result<PlaceDropOp, CannotDropAgain> => {
  const { target } = command;
  if ('again' in target) {
    const trip = projectSharedTrip(current);
    const source = findDrop([trip], target.again);
    if (
      !source ||
      (target.code !== undefined && source.gear.code !== target.code) ||
      !canDropAgain(source.trip, source.drop, command.tapAt)
    ) {
      return Result.fail(new CannotDropAgain({ dropId: target.again }));
    }
    const details = target.details ?? {
      label: source.drop.label,
      bait: source.drop.bait,
      depthFt: source.drop.depthFt,
      notes: ''
    };
    return Result.succeed({
      type: 'placeDrop',
      dropId: command.dropId,
      gearId: source.gear.id,
      kind: source.gear.kind,
      ...(source.gear.code !== undefined ? { code: source.gear.code } : {}),
      placedAt: command.tapAt,
      position: where.position,
      noPosition: where.noPosition,
      label: details.label,
      bait: details.bait,
      depthFt: details.depthFt,
      notes: details.notes
    });
  }

  const trimmedCode = target.code?.trim();
  const existing = trimmedCode
    ? existingGearForCode(current, trimmedCode)
    : undefined;
  if (
    existing &&
    codeBusyOrOverlaps(current, existing, target.kind, command.tapAt)
  ) {
    return Result.fail(new CannotDropAgain({ dropId: command.dropId }));
  }
  const nextNumber = target.kind === 'pot' ? current.nextPot : current.nextNet;
  const expectedNumber = trimmedCode || existing ? undefined : nextNumber;
  return Result.succeed({
    type: 'placeDrop',
    dropId: command.dropId,
    gearId: existing ? existing.gearId : target.gearId,
    kind: target.kind,
    ...(trimmedCode ? { code: trimmedCode } : {}),
    ...(expectedNumber !== undefined ? { expectedNumber } : {}),
    placedAt: command.tapAt,
    position: where.position,
    noPosition: where.noPosition,
    label: target.details.label,
    bait: target.details.bait,
    depthFt: target.details.depthFt,
    notes: target.details.notes
  });
};

const placedFromProjected = (
  trip: Trip,
  dropId: string,
  opId: string
): Result.Result<PlacedDrop, CannotDropAgain> => {
  const found = findDrop([trip], dropId);
  if (!found) return Result.fail(new CannotDropAgain({ dropId }));
  return Result.succeed({
    trip,
    drop: found.drop,
    name: gearName(found.gear),
    rough: roughness(found.drop.position),
    opId
  });
};

const placeInShared = (
  shared: SharedLocalState,
  captured: SharedTargetSession,
  command: DropCommand,
  where: Located,
  opId: string
): Result.Result<
  {
    put: Trip[];
    remove: string[];
    shared?: SharedLocalState;
    result: PlacedDrop;
  },
  CannotDropAgain | SharedSessionEnded
> => {
  if (
    shared.owner !== captured.owner ||
    shared.session === null ||
    shared.session.sessionId !== captured.sessionId ||
    shared.session.endedAt !== null ||
    shared.session.membershipGen !== captured.membershipGen ||
    shared.confirmed === null
  ) {
    return Result.fail(
      new SharedSessionEnded({ sessionId: captured.sessionId })
    );
  }
  const activeOutbox = shared.outbox.filter(
    (entry) =>
      entry.owner === captured.owner && entry.sessionId === captured.sessionId
  );
  const current = replaySharedState(shared.confirmed, activeOutbox);
  if (current.drops[command.dropId] !== undefined) {
    return Result.map(
      placedFromProjected(projectSharedTrip(current), command.dropId, opId),
      (result) => ({ put: [], remove: [], result })
    );
  }
  const built = sharedOpFromCommand(current, command, where);
  if (Result.isFailure(built)) return Result.fail(built.failure);
  const outcome = applySharedOp(current, built.success, {
    opId,
    actorId: captured.owner,
    rev: current.rev + 1
  });
  if (!outcome.mutated) {
    return Result.fail(new CannotDropAgain({ dropId: command.dropId }));
  }
  const entry: SharedOutboxOp = {
    opId,
    owner: captured.owner,
    sessionId: captured.sessionId,
    membershipGen: captured.membershipGen,
    op: built.success,
    createdAt: command.tapAt
  };
  const nextShared: SharedLocalState = {
    ...shared,
    outbox: [...shared.outbox, entry]
  };
  return Result.map(
    placedFromProjected(
      projectSharedTrip(outcome.nextState),
      command.dropId,
      opId
    ),
    (result) => ({ put: [], remove: [], shared: nextShared, result })
  );
};

const store = (
  storage: TripStorage,
  command: DropCommand,
  where: Located,
  captured: SharedTargetSession | null,
  opId: string,
  retrying = false
): Effect.Effect<PlacedDrop, DropStoreError> =>
  storage
    .readModifyWrite<
      PlacedDrop,
      CannotDropAgain | SharedSessionActive | SharedSessionEnded
    >(
      (trips, _sync, shared, activeOwner) => {
        if (captured !== null) {
          return placeInShared(shared, captured, command, where, opId);
        }
        if (isSharedActiveFor(shared, activeOwner) && shared.session) {
          return Result.fail(
            new SharedSessionActive({ sessionId: shared.session.sessionId })
          );
        }
        return Result.map(placeDrop(trips, command, where), (placed) => ({
          put: placed.isNew ? [placed.trip] : [],
          remove: [],
          result: {
            trip: placed.trip,
            drop: placed.drop,
            name: gearName(placed.gear),
            rough: roughness(placed.drop.position)
          }
        }));
      },
      captured !== null || retrying ? undefined : isActive
    )
    .pipe(
      Effect.tap(() => storage.requestPersistence),
      Effect.catchTag('StorageFailed', (cause) =>
        Effect.fail(
          new DropNotSaved({
            cause,
            tapAt: command.tapAt,
            hasPosition: where.position !== null,
            retry: Effect.suspend(() =>
              store(storage, command, where, captured, opId, true)
            )
          })
        )
      )
    );

const listen = (
  deps: TripDeps,
  tapAt: number,
  choice: Deferred.Deferred<Located, DropCancelled>
) =>
  deps.positions.subscribe(() => {
    const found = settledAt(deps.positions, tapAt, deps.clock.now());
    if (found) Deferred.doneUnsafe(choice, Effect.succeed(found));
  });

const observedPhase = (initial: DropPhase) => {
  let phase = initial;
  let listeners: (() => void)[] = [];
  return {
    current: () => phase,
    enter: (next: DropPhase) =>
      Effect.sync(() => {
        phase = next;
        for (const listener of listeners) listener();
      }),
    subscribe: (listener: () => void) => {
      listeners = [...listeners, listener];
      return () => {
        listeners = listeners.filter((other) => other !== listener);
      };
    }
  };
};

export const startDrop = (
  deps: TripDeps,
  storage: TripStorage,
  target: DropTarget
): DropAttempt => {
  const tapAt = deps.clock.now();
  const deadline = dropDeadline(tapAt);
  const command = dropCommand(target, tapAt);
  const captured = storage.currentSharedTarget();
  const opId = crypto.randomUUID();
  const atTap = settledAt(deps.positions, tapAt, tapAt);
  const choice = Deferred.makeUnsafe<Located, DropCancelled>();
  if (atTap) Deferred.doneUnsafe(choice, Effect.succeed(atTap));
  const phase = observedPhase(atTap ? 'saving' : 'acquiring');
  const unsubscribe = atTap ? () => undefined : listen(deps, tapAt, choice);
  const where = Effect.raceFirst(
    Deferred.await(choice),
    Effect.as(deps.clock.sleepUntil(deadline), NO_FIX)
  ).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        unsubscribe();
      })
    )
  );
  const work = where.pipe(
    Effect.tap(() => phase.enter('saving')),
    Effect.flatMap((found) => store(storage, command, found, captured, opId)),
    Effect.ensuring(phase.enter('settled'))
  );
  const fiber = Effect.runFork(work);
  return {
    deadline,
    phase: phase.current,
    subscribe: phase.subscribe,
    saveWithoutPosition: () => {
      Deferred.doneUnsafe(choice, Effect.succeed(SKIPPED));
    },
    cancel: () => {
      Deferred.doneUnsafe(choice, Effect.fail(new DropCancelled()));
    },
    result: Fiber.join(fiber)
  };
};

import { Data, Deferred, Effect, Fiber, Result, Schema } from 'effect';
import { availabilityForDrop, dropDeadline } from './availability';
import {
  type CannotDropAgain,
  SharedSessionActive,
  SharedSessionEnded
} from './failures';
import { roughness, type SpokenText } from './queries';
import {
  activeOf,
  checkedDetails,
  findDrop,
  dropCommand,
  gearName,
  isActive,
  placeDrop,
  type DropCommand,
  type DropTarget
} from './rules';
import { soloWriteBlocker } from './shared-projection';
import { getSharedRuntime, loadSharedRuntime } from './shared-runtime-loader';
import { StorageFailed, type TripStorage } from './storage';
import {
  Located,
  type Drop,
  type Fix,
  type PositionSource,
  type Trip,
  type TripDeps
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
  | TripChanged
  | DropNotSaved
  | CannotDropAgain
  | SharedSessionActive
  | SharedSessionEnded;

class TripChanged extends Data.TaggedError('TripChanged') {}

export type DropCapture = {
  readonly command: DropCommand;
  readonly where: Located;
  readonly scope: ReturnType<TripStorage['currentDropScope']>;
  readonly opId: string;
};

export class DropNotSaved extends Data.TaggedError('DropNotSaved')<{
  readonly cause: StorageFailed;
  readonly capture: DropCapture;
}> {}

const Details = Schema.Struct({
  label: Schema.String,
  bait: Schema.String,
  depthFt: Schema.NullOr(Schema.Finite),
  notes: Schema.String
});

const StoredCapture = Schema.Struct({
  command: Schema.Struct({
    dropId: Schema.NonEmptyString,
    tapAt: Schema.Finite,
    target: Schema.Union([
      Schema.Struct({
        kind: Schema.Literals(['pot', 'net']),
        gearId: Schema.NonEmptyString,
        code: Schema.optionalKey(Schema.String),
        details: Details
      }),
      Schema.Struct({
        again: Schema.NonEmptyString,
        code: Schema.optionalKey(Schema.String),
        details: Schema.optionalKey(Details)
      })
    ])
  }),
  where: Located,
  scope: Schema.Union([
    Schema.Struct({
      owner: Schema.NonEmptyString,
      sessionId: Schema.NonEmptyString,
      membershipGen: Schema.Int
    }),
    Schema.Struct({
      owner: Schema.NullOr(Schema.NonEmptyString),
      tripId: Schema.NullOr(Schema.NonEmptyString)
    })
  ]),
  opId: Schema.NonEmptyString
});

const decodeCapture = Schema.decodeUnknownResult(StoredCapture);

type StoredTarget = typeof StoredCapture.Type.command.target;

const checkedTarget = (target: StoredTarget): DropCommand['target'] | null => {
  if (!target.details)
    return 'again' in target
      ? { again: target.again, code: target.code }
      : null;
  const checked = checkedDetails(target.details);
  return Result.isSuccess(checked)
    ? { ...target, details: checked.success }
    : null;
};

export const parseDropCapture = (raw: unknown): DropCapture | null => {
  const decoded = decodeCapture(raw);
  if (Result.isFailure(decoded)) return null;
  const { command } = decoded.success;
  const target = checkedTarget(command.target);
  return target && { ...decoded.success, command: { ...command, target } };
};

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

const ensureSharedRuntime = () => {
  const cached = getSharedRuntime();
  if (cached !== null) return Effect.succeed(cached);
  return Effect.tryPromise({
    try: loadSharedRuntime,
    catch: (cause) => new StorageFailed({ cause })
  });
};

const store = (
  storage: TripStorage,
  capture: DropCapture,
  retrying = false
): Effect.Effect<PlacedDrop, DropStoreError> => {
  const { command, where, scope, opId } = capture;
  const write =
    'sessionId' in scope
      ? Effect.flatMap(ensureSharedRuntime(), (runtime) =>
          storage.readModifyWrite<
            PlacedDrop,
            | CannotDropAgain
            | SharedSessionActive
            | SharedSessionEnded
            | TripChanged
          >((_trips, _sync, shared, activeOwner) =>
            activeOwner === scope.owner
              ? runtime.placeInShared(shared, scope, command, where, opId)
              : Result.fail(new TripChanged())
          )
        )
      : storage.readModifyWrite<
          PlacedDrop,
          | CannotDropAgain
          | SharedSessionActive
          | SharedSessionEnded
          | TripChanged
        >(
          (trips, _sync, shared, activeOwner) => {
            if (activeOwner !== scope.owner)
              return Result.fail(new TripChanged());
            const blocker = soloWriteBlocker(shared, activeOwner);
            if (blocker !== null) {
              return Result.fail(
                new SharedSessionActive({ sessionId: blocker })
              );
            }
            if (retrying && !findDrop(trips, command.dropId)) {
              const changed =
                scope.tripId !== null
                  ? activeOf(trips)?.id !== scope.tripId
                  : trips.some(
                      (trip) =>
                        trip.endedAt !== null && trip.endedAt > command.tapAt
                    );
              if (changed) return Result.fail(new TripChanged());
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
          retrying ? undefined : isActive
        );

  return write.pipe(
    Effect.tap(() => storage.requestPersistence),
    Effect.catchTag('StorageFailed', (cause) =>
      Effect.fail(new DropNotSaved({ cause, capture }))
    )
  );
};

export const retryDrop = (storage: TripStorage, capture: DropCapture) =>
  store(storage, capture, true);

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
  const scope = storage.currentDropScope();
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
    Effect.flatMap((where) => store(storage, { command, where, scope, opId })),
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

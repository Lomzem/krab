import { Effect, Result, Schema } from 'effect';
import {
  DropCancelled,
  DropNotSaved,
  startDrop,
  type DropAttempt,
  type DropPhase,
  type PlacedDrop
} from './drop';
import {
  AnotherTripActive,
  CannotDropAgain,
  DropNotFound,
  DroppedAgain,
  InvalidCatch,
  InvalidDepth,
  KindLocked,
  NotCollected,
  TripNotEnded,
  TripNotFound
} from './failures';
import {
  activeOf,
  collectDrop,
  deletionOf,
  editDrop,
  endTrip,
  gearName,
  findDrop,
  restoreDrop,
  switchKind,
  tripsOf,
  uncollectDrop,
  withoutDrop
} from './rules';
import {
  StorageFailed,
  tripStorage,
  type Change,
  type TripStorage
} from './storage';
import { tripSync, type TripSync } from './sync';
import type { DropTarget, FoundDrop } from './rules';
import {
  Trip as TripSchema,
  type Deletion,
  type DropEdit,
  type Kind,
  type Trip,
  type TripDeps,
  type Trips
} from './types';

export type {
  Catch,
  Clock,
  Fate,
  Species,
  SpeciesCatch,
  Deletion,
  Drop,
  DropDetails,
  DropEdit,
  Fix,
  Gear,
  Kind,
  PositionSource,
  Trip,
  Trips
} from './types';
export {
  AnotherTripActive,
  CannotDropAgain,
  DropCancelled,
  DropNotFound,
  DropNotSaved,
  DroppedAgain,
  InvalidCatch,
  InvalidDepth,
  KindLocked,
  NotCollected,
  StorageFailed
};
export type { DropAttempt, DropPhase, PlacedDrop };
export type {
  MergeTrips,
  OutboxEntry,
  RemoteSync,
  RemoteTrip,
  SyncAck,
  SyncSnapshot,
  TripSync
} from './sync';

export const decodeTrip = Schema.decodeUnknownResult(TripSchema);
export {
  canChangeKind,
  canDropAgain,
  canUndoCollect,
  checkedDetails,
  findDrop,
  gearName,
  hasDetails,
  KIND_NAMES,
  KINDS,
  NO_DETAILS,
  type CheckedDetails,
  type DropTarget
} from './rules';
export { compassPoint } from './format';
export {
  catchText,
  FATES,
  NOTHING_CAUGHT,
  SPECIES,
  SPECIES_NAMES
} from './catch';
export { availability, type Availability } from './availability';
export {
  activeGear,
  dayGroups,
  dayOf,
  pastGear,
  pastTripSummaries,
  roughness,
  timeInWater,
  tripDates,
  type ActiveGear,
  type CollectedRow,
  type Day,
  type DaySelection,
  type Direction,
  type GearRow,
  type PastDaySelection,
  type PastDropRow,
  type PastTripSummary
} from './queries';

type NamedTrip = { trip: Trip; name: string };

type Saved = NamedTrip & { catchRecorded: boolean };

type Collection = NamedTrip & { changed: boolean };

type Uncollection = NamedTrip &
  ({ changed: false } | { changed: true; catchCleared: boolean });

type DeletedDrop = {
  trip: Trip | null;
  name: string;
  deletion: Deletion;
};

export type TripBook = {
  trips: () => Effect.Effect<Trips, StorageFailed>;
  sync: TripSync;
  placeDrop: (target: DropTarget) => DropAttempt;
  undoDrop: (dropId: string) => Effect.Effect<Trip | null, StorageFailed>;
  saveDrop: (
    dropId: string,
    edit: DropEdit,
    kind: Kind | null
  ) => Effect.Effect<
    Saved,
    | DropNotFound
    | InvalidDepth
    | InvalidCatch
    | NotCollected
    | KindLocked
    | StorageFailed
  >;
  collect: (
    dropId: string
  ) => Effect.Effect<Collection, DropNotFound | StorageFailed>;
  undoCollect: (
    dropId: string
  ) => Effect.Effect<Uncollection, DropNotFound | DroppedAgain | StorageFailed>;
  deleteDrop: (
    dropId: string
  ) => Effect.Effect<DeletedDrop, DropNotFound | StorageFailed>;
  restoreDrop: (
    deletion: Deletion
  ) => Effect.Effect<
    NamedTrip,
    AnotherTripActive | DroppedAgain | StorageFailed
  >;
  endTrip: (
    tripId: string
  ) => Effect.Effect<Trip, TripNotFound | StorageFailed>;
  deleteTrip: (
    tripId: string
  ) => Effect.Effect<void, TripNotEnded | StorageFailed>;
};

const tripIn = (trips: readonly Trip[], tripId: string) =>
  trips.find((trip) => trip.id === tripId) ?? null;

const activeDrop = (trips: readonly Trip[], dropId: string) => {
  const active = activeOf(trips);
  return active ? findDrop([active], dropId) : null;
};

const collection = (
  found: FoundDrop,
  changed: Trip | null
): Change<Collection> => {
  const name = gearName(found.gear);
  return changed
    ? {
        put: [changed],
        remove: [],
        result: { trip: changed, name, changed: true }
      }
    : {
        put: [],
        remove: [],
        result: { trip: found.trip, name, changed: false }
      };
};

const bookFor = (deps: TripDeps, storage: TripStorage): TripBook => ({
  trips: () => Effect.map(storage.readTrips(), tripsOf),
  sync: tripSync(storage),
  placeDrop: (target) => startDrop(deps, storage, target),
  undoDrop: (dropId) =>
    storage.readModifyWrite((trips) => {
      const active = activeOf(trips);
      if (!active?.drops.some((drop) => drop.id === dropId)) {
        return Result.succeed({ put: [], remove: [], result: active });
      }
      const trip = withoutDrop(active, dropId);
      return Result.succeed(
        trip
          ? { put: [trip], remove: [], result: trip }
          : { put: [], remove: [active.id], result: null }
      );
    }),
  saveDrop: (dropId, edit, kind) =>
    storage.readModifyWrite<
      Saved,
      DropNotFound | InvalidDepth | InvalidCatch | NotCollected | KindLocked
    >((trips) => {
      const found = findDrop(trips, dropId);
      if (!found) return Result.fail(new DropNotFound({ dropId }));
      const edited = Result.flatMap(
        editDrop(found.trip, found.drop, edit),
        (trip) =>
          kind === null
            ? Result.succeed({ trip, gear: found.gear })
            : switchKind(trip, found.drop, kind)
      );
      return Result.map(edited, (next) => ({
        put: [next.trip],
        remove: [],
        result: {
          trip: next.trip,
          name: gearName(next.gear),
          catchRecorded: edit.catch !== null
        }
      }));
    }),
  collect: (dropId) =>
    Effect.suspend(() => {
      const at = deps.clock.now();
      return storage.readModifyWrite<Collection, DropNotFound>((trips) => {
        const found = activeDrop(trips, dropId);
        if (!found) return Result.fail(new DropNotFound({ dropId }));
        return Result.succeed(
          collection(found, collectDrop(found.trip, found.drop, at))
        );
      });
    }),
  undoCollect: (dropId) =>
    storage.readModifyWrite<Uncollection, DropNotFound | DroppedAgain>(
      (trips) => {
        const found = activeDrop(trips, dropId);
        if (!found) return Result.fail(new DropNotFound({ dropId }));
        const name = gearName(found.gear);
        return Result.map(
          uncollectDrop(found.trip, found.drop),
          (changed): Change<Uncollection> =>
            changed
              ? {
                  put: [changed],
                  remove: [],
                  result: {
                    trip: changed,
                    name,
                    changed: true,
                    catchCleared: found.drop.catch !== null
                  }
                }
              : {
                  put: [],
                  remove: [],
                  result: { trip: found.trip, name, changed: false }
                }
        );
      }
    ),
  deleteDrop: (dropId) =>
    storage.readModifyWrite<DeletedDrop, DropNotFound>((trips) => {
      const found = findDrop(trips, dropId);
      if (!found) return Result.fail(new DropNotFound({ dropId }));
      const deletion = deletionOf(found.trip, found.drop, found.gear);
      const trip = withoutDrop(found.trip, dropId);
      const result = { trip, name: gearName(deletion.gear), deletion };
      return Result.succeed(
        trip
          ? { put: [trip], remove: [], result }
          : { put: [], remove: [found.trip.id], result }
      );
    }),
  restoreDrop: (deletion) =>
    storage.readModifyWrite<NamedTrip, AnotherTripActive | DroppedAgain>(
      (trips) =>
        Result.map(restoreDrop(trips, deletion), (trip) => ({
          put: [trip],
          remove: [],
          result: { trip, name: gearName(deletion.gear) }
        }))
    ),
  endTrip: (tripId) =>
    Effect.suspend(() => {
      const at = deps.clock.now();
      return storage.readModifyWrite<Trip, TripNotFound>((trips) => {
        const trip = tripIn(trips, tripId);
        if (!trip) return Result.fail(new TripNotFound({ tripId }));
        const ended = endTrip(trip, at);
        return Result.succeed(
          ended
            ? { put: [ended], remove: [], result: ended }
            : { put: [], remove: [], result: trip }
        );
      });
    }),
  deleteTrip: (tripId) =>
    storage.readModifyWrite<undefined, TripNotEnded>((trips) => {
      const trip = tripIn(trips, tripId);
      if (trip?.endedAt === null) {
        return Result.fail(new TripNotEnded({ tripId }));
      }
      return Result.succeed({
        put: [],
        remove: trip ? [trip.id] : [],
        result: undefined
      });
    })
});

export const tripBook = (deps: TripDeps): TripBook =>
  bookFor(
    deps,
    tripStorage(deps.idb, {
      stored: (trips) => {
        deps.stored(tripsOf(trips));
      },
      queued: deps.queued
    })
  );

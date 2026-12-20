export {
  readBoatTrack,
  updateBoatTrack,
  type BoatTrack,
  type BoatPoint
} from './boat-track';
import { adjustSoak, type AdjustSoakOp } from '#lib/shared/soak.js';
export { distanceFt, metresToFeet } from './geo';
export {
  soakTarget,
  alarmTime,
  adjustment,
  type AdjustSoakOp,
  type SoakChange
} from '#lib/shared/soak.js';
import { Effect, Equal, Result, Schema } from 'effect';
import { availability } from './availability';
import {
  parseDropCapture,
  retryDrop,
  startDrop,
  type DropAttempt,
  type DropCapture,
  type DropNotSaved,
  type DropPhase,
  type DropStoreError,
  type PlacedDrop
} from './drop';
import {
  AnotherTripActive,
  DropChanged,
  DropNotFound,
  type DroppedAgain,
  type InvalidCatch,
  type InvalidDepth,
  type KindLocked,
  type MovedSince,
  NoFreshFix,
  type NotCollected,
  type NotInWater,
  SharedSessionActive,
  SharedSessionEnded,
  TripNotEnded,
  TripNotFound
} from './failures';
import { isInWater, reassign, withoutDrop, type FoundDrop } from './gear';
import {
  activeOf,
  deletionOf,
  editDrop,
  endTrip,
  findDrop,
  gearName,
  isActive,
  moveDrop,
  restoreDrop,
  retrieveDrop,
  switchKind,
  undoRetrieval,
  unmoveDrop,
  type DropTarget,
  type Retrieval
} from './rules';
import {
  archiveOwnerOf,
  guestArchiveOwnerOf,
  isArchiveTripId,
  isForeignArchive,
  isGuestArchiveTripId,
  soloWriteBlocker
} from './shared-projection';
import { getSharedRuntime, loadSharedRuntime } from './shared-runtime-loader';
import type { SharedTripStore } from './shared-store';
import type { SharedLocalState } from './shared-types';
import {
  StorageFailed,
  tripStorage,
  type Change,
  type TripStorage
} from './storage';
import { tripSync, type TripSync } from './sync';
import {
  Trip as TripSchema,
  type Clock,
  type Deletion,
  type DropEdit,
  type Fix,
  type Kind,
  type Move,
  type Trip,
  type TripDeps,
  type TripOptions,
  type Trips
} from './types';

export type {
  Catch,
  Fate,
  Species,
  Deletion,
  Drop,
  DropDetails,
  DropEdit,
  Fix,
  Gear,
  Kind,
  Move,
  Placement,
  Position,
  PositionSource,
  Trip,
  Trips,
  UnreadableRecord
} from './types';
export type { StorageFailed };
export { parseDropCapture };
export type {
  DropAttempt,
  DropCapture,
  DropNotSaved,
  DropPhase,
  DropStoreError,
  PlacedDrop
};
export { SharedSessionActive, SharedSessionEnded };
export type {
  OutboxEntry,
  RemoteTrip,
  SyncAck,
  SyncSnapshot,
  TripSync
} from './sync';
export type {
  ApplyRemoteOpsParams,
  CommitGuestJoinOutcome,
  CommitGuestJoinParams,
  DisplaceGuestOutcome,
  EnqueueSharedOpParams,
  FinalizeSessionParams,
  InstallSnapshotParams,
  PrepareGuestJoinOutcome,
  RecordOpResultsParams,
  SharedHeadPatch,
  SharedTripStore
} from './shared-store';
export { getSharedRuntime, loadSharedRuntime } from './shared-runtime-loader';
export type { SharedTripRuntime } from './shared-runtime';
export type {
  BringAboardOp,
  ChangeKindOp,
  CollectDropOp,
  DeleteDropOp,
  EditDropBaseRevs,
  EditDropOp,
  EditDropPatch,
  EndSessionOp,
  GuestAuthArg,
  GuestCredential,
  GuestJoinArg,
  GuestStorageState,
  GuestSummary,
  MoveDropOp,
  PendingGuestRevocation,
  PlaceDropOp,
  PreparedGuestJoin,
  ReassignDropOp,
  RemoveRosterGearOp,
  RenameRosterGearOp,
  RestoreDropOp,
  SharedApplyOpOutcome,
  SharedApplyResult,
  SharedConflict,
  SharedConfirmedState,
  SharedDropRecord,
  SharedEditableField,
  SharedFieldRevs,
  SharedGearRecord,
  SharedHead,
  SharedLocalState,
  SharedMember,
  SharedMemberStatus,
  SharedMove,
  SharedNoPosition,
  SharedOp,
  SharedOpMeta,
  SharedOpResult,
  SharedOutboxOp,
  SharedRecoveryItem,
  SharedRecoveryReason,
  SharedRemoteOp,
  SharedRole,
  SharedSessionMeta,
  SharedSnapshotOk,
  SharedSnapshotPage,
  SharedSnapshotSession,
  SharedStatePatch,
  SharedTransitionIntent,
  UndoDropOp,
  UndoMoveOp,
  UndoRetrievalOp,
  UpsertRosterGearOp
} from './shared-types';
export {
  archiveOwnerOf,
  archiveTripIdFor,
  createGuestId,
  createGuestToken,
  decodeGuestStorageState,
  EDITABLE_FIELDS,
  EMPTY_GUEST_STATE,
  EMPTY_SHARED_STATE,
  encodeBase64Url32,
  guestArchiveOwnerOf,
  INVITE_ALPHABET,
  isArchiveOwnedBy,
  isArchiveTripId,
  isForeignArchive,
  isGuestArchiveTripId,
  isGuestOwner,
  isGuestToken,
  isProvisionalArchiveFor,
  isSharedActiveFor,
  normalizeInviteCode,
  projectVisibleTrips,
  sanitizeDisplayName,
  SESSION_BASE_BYTES,
  SHARED_LIMITS,
  sharedProvisionalArchiveTripId,
  summarizeGuestStorage,
  ZERO_FIELD_REVS
} from './shared-projection';

export {
  canDropAgain,
  canUndoCollect,
  canUndoLift,
  isInWater,
  soakEndedAt,
  firstPlacedAt,
  gearCodeKey,
  labelChoice,
  reconcileGear
} from './gear';
export const decodeTrip = Schema.decodeUnknownResult(TripSchema);
export {
  canChangeKind,
  checkedDetails,
  findDrop,
  gearName,
  hasDetails,
  KIND_NAMES,
  KINDS,
  NO_DETAILS,
  placementOf,
  validDepth,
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
  collectedCount,
  coordinatesText,
  directionTo,
  dayGroups,
  dayOf,
  dropState,
  inWaterCount,
  pastGear,
  pastTripSummaries,
  roughness,
  timeInWater,
  tripDates,
  type ActiveGear,
  type AboardRow,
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

type SaveError =
  | DropNotFound
  | DropChanged
  | InvalidDepth
  | InvalidCatch
  | NotCollected
  | KindLocked
  | SharedSessionActive;

export const sameDrop = (
  { drop, gear }: FoundDrop,
  expected: NonNullable<DropEdit['expected']>
) => Equal.equals(drop, expected.drop) && Equal.equals(gear, expected.gear);

type Retrieved = NamedTrip & { changed: boolean };

type Restored = NamedTrip &
  ({ changed: false } | { changed: true; catchCleared: boolean });

type Moved = NamedTrip & { move: Move };

type DeletedDrop = {
  trip: Trip | null;
  name: string;
  deletion: Deletion;
};

export type TripBook = {
  trips: () => Effect.Effect<Trips, StorageFailed>;
  sync: TripSync;
  shared: SharedTripStore;
  placeDrop: (target: DropTarget) => DropAttempt;
  adjustSoak: (
    tripId: string,
    op: AdjustSoakOp
  ) => Effect.Effect<
    Trip,
    DropNotFound | DropChanged | SharedSessionActive | StorageFailed
  >;
  readonly dropOwner: string | null;
  retryDrop: (
    capture: DropCapture
  ) => Effect.Effect<PlacedDrop, DropStoreError>;
  reassign: (
    dropId: string,
    code: string,
    swapId: string | null
  ) => Effect.Effect<
    NamedTrip,
    DropNotFound | DroppedAgain | SharedSessionActive | StorageFailed
  >;
  undoDrop: (
    dropId: string
  ) => Effect.Effect<Trip | null, SharedSessionActive | StorageFailed>;
  saveDrop: (
    dropId: string,
    edit: DropEdit,
    kind: Kind | null,
    tripId?: string
  ) => Effect.Effect<Saved, SaveError | StorageFailed>;
  collect: (
    dropId: string
  ) => Effect.Effect<
    Retrieved,
    DropNotFound | SharedSessionActive | StorageFailed
  >;
  lift: (
    dropId: string
  ) => Effect.Effect<
    Retrieved,
    DropNotFound | SharedSessionActive | StorageFailed
  >;
  undoCollect: (
    dropId: string
  ) => Effect.Effect<
    Restored,
    DropNotFound | DroppedAgain | SharedSessionActive | StorageFailed
  >;
  undoLift: (
    dropId: string
  ) => Effect.Effect<
    Retrieved,
    DropNotFound | DroppedAgain | SharedSessionActive | StorageFailed
  >;
  moveDrop: (
    dropId: string
  ) => Effect.Effect<
    Moved,
    DropNotFound | NotInWater | NoFreshFix | SharedSessionActive | StorageFailed
  >;
  undoMove: (
    move: Move
  ) => Effect.Effect<
    NamedTrip,
    DropNotFound | MovedSince | SharedSessionActive | StorageFailed
  >;
  deleteDrop: (
    dropId: string,
    tripId?: string
  ) => Effect.Effect<
    DeletedDrop,
    DropNotFound | SharedSessionActive | StorageFailed
  >;
  restoreDrop: (
    deletion: Deletion
  ) => Effect.Effect<
    NamedTrip,
    AnotherTripActive | DroppedAgain | SharedSessionActive | StorageFailed
  >;
  endTrip: (
    tripId: string
  ) => Effect.Effect<Trip, TripNotFound | SharedSessionActive | StorageFailed>;
  undoEnd: (
    tripId: string,
    endedAt: number
  ) => Effect.Effect<
    Trip,
    TripNotFound | AnotherTripActive | SharedSessionActive | StorageFailed
  >;
  deleteTrip: (
    tripId: string
  ) => Effect.Effect<void, TripNotEnded | StorageFailed>;
  setAsideUnreadable: (
    ids: readonly string[]
  ) => Effect.Effect<number, StorageFailed>;
};

const sharedActiveError = (
  shared: SharedLocalState,
  activeOwner: string | null
): SharedSessionActive | null => {
  const sessionId = soloWriteBlocker(shared, activeOwner);
  return sessionId === null ? null : new SharedSessionActive({ sessionId });
};

const holding = (dropId: string, tripId?: string) => (trip: Trip) =>
  (tripId === undefined || trip.id === tripId) &&
  trip.drops.some((drop) => drop.id === dropId);

const tripIn = (trips: readonly Trip[], tripId: string) =>
  trips.find((trip) => trip.id === tripId) ?? null;

const activeDrop = (trips: readonly Trip[], dropId: string) => {
  const active = activeOf(trips);
  return active ? findDrop([active], dropId) : null;
};

const retrieve =
  (storage: TripStorage, clock: Clock, action: Retrieval) => (dropId: string) =>
    Effect.suspend(() => {
      const at = clock.now();
      return storage.readModifyWrite<
        Retrieved,
        DropNotFound | SharedSessionActive
      >((trips, _sync, shared, activeOwner) => {
        const blocked = sharedActiveError(shared, activeOwner);
        if (blocked) return Result.fail(blocked);
        const found = activeDrop(trips, dropId);
        if (!found) return Result.fail(new DropNotFound({ dropId }));
        const changed = retrieveDrop(found.trip, found.drop, action, at);
        return Result.succeed({
          put: changed ? [changed] : [],
          remove: [],
          result: {
            trip: changed ?? found.trip,
            name: gearName(found.gear),
            changed: changed !== null
          }
        });
      }, isActive);
    });

const undo = (storage: TripStorage, action: Retrieval) => (dropId: string) =>
  storage.readModifyWrite<
    Restored,
    DropNotFound | DroppedAgain | SharedSessionActive
  >((trips, _sync, shared, activeOwner) => {
    const blocked = sharedActiveError(shared, activeOwner);
    if (blocked) return Result.fail(blocked);
    const found = activeDrop(trips, dropId);
    if (!found) return Result.fail(new DropNotFound({ dropId }));
    const name = gearName(found.gear);
    return Result.map(
      undoRetrieval(found.trip, found.drop, action),
      (changed): Change<Restored> => ({
        put: changed ? [changed] : [],
        remove: [],
        result: changed
          ? {
              trip: changed,
              name,
              changed: true,
              catchCleared: found.drop.catch !== null
            }
          : { trip: found.trip, name, changed: false }
      })
    );
  }, isActive);

const moving =
  (dropId: string, at: number, { lat, lon, accuracyM }: Fix) =>
  (
    trips: readonly Trip[],
    _sync: unknown,
    shared: SharedLocalState,
    activeOwner: string | null
  ): Result.Result<
    Change<Moved>,
    DropNotFound | NotInWater | SharedSessionActive
  > => {
    const blocked = sharedActiveError(shared, activeOwner);
    if (blocked) return Result.fail(blocked);
    const found = activeDrop(trips, dropId);
    if (!found) return Result.fail(new DropNotFound({ dropId }));
    return Result.map(
      moveDrop(found.trip, found.drop, at, { lat, lon, accuracyM }),
      ({ trip, move }) => ({
        put: [trip],
        remove: [],
        result: { trip, name: gearName(found.gear), move }
      })
    );
  };

const withoutArchiveOwner = (
  ownedArchives: Readonly<Record<string, readonly string[]>>,
  owner: string,
  tripId: string
): Readonly<Record<string, readonly string[]>> => {
  if (!Object.hasOwn(ownedArchives, owner)) return ownedArchives;
  const existing = ownedArchives[owner];
  if (!existing.includes(tripId)) return ownedArchives;
  const next = existing.filter((id) => id !== tripId);
  if (next.length > 0) return { ...ownedArchives, [owner]: next };
  return Object.fromEntries(
    Object.entries(ownedArchives).filter(([key]) => key !== owner)
  );
};

const lazySharedTripStore = (storage: TripStorage): SharedTripStore => {
  let resolved: SharedTripStore | null = null;
  const ensure = (): Effect.Effect<SharedTripStore, StorageFailed> => {
    if (resolved !== null) return Effect.succeed(resolved);
    const cached = getSharedRuntime();
    if (cached !== null) {
      resolved = cached.createSharedStore(storage);
      return Effect.succeed(resolved);
    }
    return Effect.map(
      Effect.tryPromise({
        try: loadSharedRuntime,
        catch: (cause) => new StorageFailed({ cause })
      }),
      (runtime) => {
        resolved ??= runtime.createSharedStore(storage);
        return resolved;
      }
    );
  };
  return {
    read: () => storage.read((_trips, _sync, shared) => shared),
    subscribe: (listener) => storage.subscribeShared(listener),
    readGuest: () => storage.readGuest(),
    peekGuestSummary: () => storage.peekGuestSummary(),
    subscribeGuest: (listener) => storage.subscribeGuest(listener),
    setOwner: (owner) => storage.setOwner(owner),
    setPendingTransition: (intent) =>
      Effect.flatMap(ensure(), (store) => store.setPendingTransition(intent)),
    installSnapshot: (params) =>
      Effect.flatMap(ensure(), (store) => store.installSnapshot(params)),
    prepareGuestJoin: (params) =>
      Effect.flatMap(ensure(), (store) => store.prepareGuestJoin(params)),
    commitGuestJoin: (params) =>
      Effect.flatMap(ensure(), (store) => store.commitGuestJoin(params)),
    clearPreparedGuestJoin: (params) =>
      Effect.flatMap(ensure(), (store) => store.clearPreparedGuestJoin(params)),
    enqueuePendingRevocations: (entries) =>
      Effect.flatMap(ensure(), (store) =>
        store.enqueuePendingRevocations(entries)
      ),
    settlePendingRevocation: (params) =>
      Effect.flatMap(ensure(), (store) =>
        store.settlePendingRevocation(params)
      ),
    displaceGuestForSignIn: (params) =>
      Effect.flatMap(ensure(), (store) => store.displaceGuestForSignIn(params)),
    enqueueOp: (params) =>
      Effect.flatMap(ensure(), (store) => store.enqueueOp(params)),
    applyRemoteOps: (params) =>
      Effect.flatMap(ensure(), (store) => store.applyRemoteOps(params)),
    updateHeadMeta: (params) =>
      Effect.flatMap(ensure(), (store) => store.updateHeadMeta(params)),
    recordOpResults: (params) =>
      Effect.flatMap(ensure(), (store) => store.recordOpResults(params)),
    finalizeSession: (params) =>
      Effect.flatMap(ensure(), (store) => store.finalizeSession(params)),
    quarantineStaleOutbox: (params) =>
      Effect.flatMap(ensure(), (store) => store.quarantineStaleOutbox(params)),
    dismissConflict: (owner, conflictId) =>
      Effect.flatMap(ensure(), (store) =>
        store.dismissConflict(owner, conflictId)
      ),
    updateRecovery: (account, item, action) =>
      Effect.flatMap(ensure(), (store) =>
        store.updateRecovery(account, item, action)
      ),
    clearActiveForSignOut: (params) =>
      Effect.flatMap(ensure(), (store) => store.clearActiveForSignOut(params))
  };
};

const bookFor = (deps: TripDeps, storage: TripStorage): TripBook => ({
  trips: () => storage.readTrips(),
  sync: tripSync(storage),
  shared: lazySharedTripStore(storage),
  placeDrop: (target) => startDrop(deps, storage, target),
  get dropOwner() {
    return storage.currentDropScope().owner;
  },
  retryDrop: (capture) => retryDrop(storage, capture),
  reassign: (dropId, code, swapId) =>
    storage.readModifyWrite<
      NamedTrip,
      DropNotFound | DroppedAgain | SharedSessionActive
    >((trips, _sync, shared, activeOwner) => {
      const blocked = sharedActiveError(shared, activeOwner);
      if (blocked) return Result.fail(blocked);
      const found = activeDrop(trips, dropId);
      if (!found) return Result.fail(new DropNotFound({ dropId }));
      return Result.map(reassign(found, code, swapId), ({ trip, gear }) => ({
        put: [trip],
        remove: [],
        result: { trip, name: gearName(gear) }
      }));
    }, isActive),
  undoDrop: (dropId) =>
    storage.readModifyWrite<Trip | null, SharedSessionActive>(
      (trips, _sync, shared, activeOwner) => {
        const blocked = sharedActiveError(shared, activeOwner);
        if (blocked) return Result.fail(blocked);
        const active = activeOf(trips);
        if (
          !active?.drops.some((drop) => drop.id === dropId && isInWater(drop))
        ) {
          return Result.succeed({ put: [], remove: [], result: active });
        }
        const trip = withoutDrop(active, dropId);
        return Result.succeed(
          trip
            ? { put: [trip], remove: [], result: trip }
            : { put: [], remove: [active.id], result: null }
        );
      },
      isActive
    ),
  adjustSoak: (tripId, op) =>
    storage.readModifyWrite<
      Trip,
      DropNotFound | DropChanged | SharedSessionActive
    >((trips, _sync, shared, owner) => {
      const blocked = sharedActiveError(shared, owner);
      if (blocked) return Result.fail(blocked);
      const { dropId } = op;
      const found = activeDrop(trips, dropId);
      if (!found || found.trip.id !== tripId)
        return Result.fail(new DropNotFound({ dropId }));
      const patch =
        isInWater(found.drop) &&
        adjustSoak(found.drop, op, crypto.randomUUID());
      if (!patch) return Result.fail(new DropChanged({ dropId }));
      const trip = {
        ...found.trip,
        drops: found.trip.drops.map((drop) =>
          drop.id === dropId ? { ...drop, ...patch } : drop
        )
      };
      return Result.succeed({ put: [trip], remove: [], result: trip });
    }, isActive),
  saveDrop: (dropId, edit, kind, tripId) =>
    storage.readModifyWrite<Saved, SaveError>(
      (trips, _sync, shared, activeOwner, guest) => {
        const found = findDrop(trips, dropId, tripId);
        if (found !== null && isGuestArchiveTripId(found.trip.id)) {
          return Result.fail(new DropNotFound({ dropId }));
        }
        const foreign =
          found === null ||
          isForeignArchive(
            shared,
            activeOwner,
            found.trip.id,
            guest.guestOwners
          );
        const isPastOwned = !foreign && found.trip.endedAt !== null;
        if (!isPastOwned) {
          const blocked = sharedActiveError(shared, activeOwner);
          if (blocked) return Result.fail(blocked);
        }
        if (foreign) {
          return Result.fail(new DropNotFound({ dropId }));
        }
        const edited = Result.flatMap(
          editDrop(found.trip, found.drop, edit),
          (trip) =>
            kind === null
              ? Result.succeed({ trip, gear: found.gear })
              : switchKind(trip, found.drop, kind)
        );
        if (
          Result.isSuccess(edited) &&
          edit.expected &&
          !sameDrop(found, edit.expected)
        )
          return Result.fail(new DropChanged({ dropId }));
        return Result.map(edited, (next) => ({
          put: [next.trip],
          remove: [],
          result: {
            trip: next.trip,
            name: gearName(next.gear),
            catchRecorded: edit.catch !== null
          }
        }));
      },
      holding(dropId, tripId)
    ),
  collect: retrieve(storage, deps.clock, 'collect'),
  lift: retrieve(storage, deps.clock, 'lift'),
  undoCollect: undo(storage, 'collect'),
  undoLift: undo(storage, 'lift'),
  moveDrop: (dropId) =>
    Effect.suspend((): ReturnType<TripBook['moveDrop']> => {
      const at = deps.clock.now();
      const where = availability(
        { denied: deps.positions.denied(), fix: deps.positions.latest() },
        at
      );
      return where.kind === 'ready'
        ? storage.readModifyWrite(moving(dropId, at, where.fix), isActive)
        : Effect.fail(new NoFreshFix({ reason: where.kind }));
    }),
  undoMove: (move) =>
    storage.readModifyWrite<
      NamedTrip,
      DropNotFound | MovedSince | SharedSessionActive
    >((trips, _sync, shared, activeOwner) => {
      const blocked = sharedActiveError(shared, activeOwner);
      if (blocked) return Result.fail(blocked);
      const found = activeDrop(trips, move.dropId);
      if (!found) return Result.fail(new DropNotFound({ dropId: move.dropId }));
      return Result.map(unmoveDrop(found.trip, found.drop, move), (trip) => ({
        put: [trip],
        remove: [],
        result: { trip, name: gearName(found.gear) }
      }));
    }, isActive),
  deleteDrop: (dropId, tripId) =>
    storage.readModifyWrite<DeletedDrop, DropNotFound | SharedSessionActive>(
      (trips, _sync, shared, activeOwner, guest) => {
        const found = findDrop(trips, dropId, tripId);
        if (found !== null && isGuestArchiveTripId(found.trip.id)) {
          return Result.fail(new DropNotFound({ dropId }));
        }
        const foreign =
          found === null ||
          isForeignArchive(
            shared,
            activeOwner,
            found.trip.id,
            guest.guestOwners
          );
        const isPastOwned = !foreign && found.trip.endedAt !== null;
        if (!isPastOwned) {
          const blocked = sharedActiveError(shared, activeOwner);
          if (blocked) return Result.fail(blocked);
        }
        if (foreign) {
          return Result.fail(new DropNotFound({ dropId }));
        }
        const deletion = deletionOf(found.trip, found.drop, found.gear);
        const trip = withoutDrop(found.trip, dropId);
        const result = { trip, name: gearName(deletion.gear), deletion };
        return Result.succeed(
          trip
            ? { put: [trip], remove: [], result }
            : { put: [], remove: [found.trip.id], result }
        );
      },
      holding(dropId, tripId)
    ),
  restoreDrop: (deletion) =>
    storage.readModifyWrite<
      NamedTrip,
      AnotherTripActive | DroppedAgain | SharedSessionActive
    >((trips, _sync, shared, activeOwner) => {
      if (deletion.trip.endedAt === null) {
        const blocked = sharedActiveError(shared, activeOwner);
        if (blocked) return Result.fail(blocked);
      }
      return Result.map(restoreDrop(trips, deletion), (trip) => ({
        put: [trip],
        remove: [],
        result: { trip, name: gearName(deletion.gear) }
      }));
    }),
  endTrip: (tripId) =>
    Effect.suspend(() => {
      const at = deps.clock.now();
      return storage.readModifyWrite<Trip, TripNotFound | SharedSessionActive>(
        (trips, _sync, shared, activeOwner) => {
          const blocked = sharedActiveError(shared, activeOwner);
          if (blocked) return Result.fail(blocked);
          const trip = tripIn(trips, tripId);
          if (!trip) return Result.fail(new TripNotFound({ tripId }));
          const ended = endTrip(trip, at);
          return Result.succeed(
            ended
              ? { put: [ended], remove: [], result: ended }
              : { put: [], remove: [], result: trip }
          );
        },
        (trip) => trip.id === tripId
      );
    }),
  undoEnd: (tripId, endedAt) =>
    storage.readModifyWrite<
      Trip,
      TripNotFound | AnotherTripActive | SharedSessionActive
    >((trips, _sync, shared, activeOwner) => {
      const blocked = sharedActiveError(shared, activeOwner);
      if (blocked) return Result.fail(blocked);
      const trip = tripIn(trips, tripId);
      if (
        !trip ||
        isArchiveTripId(tripId) ||
        archiveOwnerOf(shared, tripId) !== null ||
        (trip.endedAt !== null && trip.endedAt !== endedAt)
      )
        return Result.fail(new TripNotFound({ tripId }));
      if (trip.endedAt === null)
        return Result.succeed({ put: [], remove: [], result: trip });
      const active = activeOf(trips);
      if (active)
        return Result.fail(new AnotherTripActive({ tripId: active.id }));
      const resumed = { ...trip, endedAt: null };
      return Result.succeed({ put: [resumed], remove: [], result: resumed });
    }),
  deleteTrip: (tripId) =>
    storage.readModifyWrite<undefined, TripNotEnded>(
      (trips, sync, shared, activeOwner, guest) => {
        if (isForeignArchive(shared, activeOwner, tripId, guest.guestOwners)) {
          return Result.succeed({ put: [], remove: [], result: undefined });
        }
        const trip = tripIn(trips, tripId);
        if (trip?.endedAt === null) {
          return Result.fail(new TripNotEnded({ tripId }));
        }
        if (isGuestArchiveTripId(tripId)) {
          const guestOwner = guestArchiveOwnerOf(tripId);
          const nextOwned =
            guestOwner !== null
              ? withoutArchiveOwner(shared.ownedArchives, guestOwner, tripId)
              : shared.ownedArchives;
          return Result.succeed({
            put: [],
            remove: trip ? [trip.id] : [],
            sync,
            ...(nextOwned !== shared.ownedArchives
              ? { shared: { ...shared, ownedArchives: nextOwned } }
              : {}),
            result: undefined
          });
        }
        return Result.succeed({
          put: [],
          remove: trip ? [trip.id] : [],
          result: undefined
        });
      }
    ),
  setAsideUnreadable: (ids) => storage.setAsideUnreadable(ids)
});

const browserClock: Clock = {
  now: () => Date.now(),
  sleepUntil: (at) =>
    Effect.suspend(() => Effect.sleep(Math.max(0, at - Date.now())))
};

export const tripBook = ({
  positions,
  stored,
  blocked,
  queued,
  clock = browserClock,
  idb = indexedDB,
  owner
}: TripOptions): TripBook =>
  bookFor(
    { positions, clock },
    tripStorage(idb, {
      stored,
      blocked,
      queued,
      owner
    })
  );

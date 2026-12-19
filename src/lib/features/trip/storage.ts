import { Data, Effect, Result, Schema } from 'effect';
import { NOTHING_CAUGHT } from './catch';
import {
  activeSharedTarget,
  decodeGuestStorageState,
  EMPTY_GUEST_STATE,
  EMPTY_SHARED_STATE,
  isArchiveTripId,
  isForeignArchive,
  isGuestArchiveTripId,
  projectVisibleTrips,
  summarizeGuestStorage,
  type GuestStorageState,
  type GuestSummary
} from './shared-projection';
import { getSharedRuntime, loadSharedRuntime } from './shared-runtime-loader';
import type { SharedLocalState } from './shared-types';
import { SpeciesCatch, Trip, type TripOptions, type Trips } from './types';

export class StorageFailed extends Data.TaggedError('StorageFailed')<{
  readonly cause: unknown;
}> {}

class NeedsSharedRuntime extends Data.TaggedError('NeedsSharedRuntime') {}

const DATABASE = 'krab';
const VERSION = 2;
const TRIPS = 'trips';
const SYNC = 'sync';
const SYNC_KEY = 'state';
const SHARED_KEY = 'shared';
const GUEST_KEY = 'guest';
const SET_ASIDE_KEY = 'setAside';

const Pending = Schema.Struct({
  generation: Schema.Int,
  deleted: Schema.Boolean
});
export type Pending = typeof Pending.Type;

const SyncState = Schema.Struct({
  owner: Schema.NullOr(Schema.String),
  cursor: Schema.Finite,
  generation: Schema.Int,
  revisions: Schema.Record(Schema.String, Schema.Finite),
  pending: Schema.Record(Schema.String, Pending)
});
export type SyncState = typeof SyncState.Type;

export const NO_SYNC: SyncState = {
  owner: null,
  cursor: 0,
  generation: 0,
  revisions: {},
  pending: {}
};

const parseTrip = Schema.decodeUnknownResult(Trip);
const parseSync = Schema.decodeUnknownResult(SyncState);
const parseSetAside = Schema.decodeUnknownResult(Schema.Array(Schema.String));

const failed = (cause: unknown) => new StorageFailed({ cause });

const abortQuietly = (tx: IDBTransaction | null) => {
  Result.try(() => {
    tx?.abort();
  });
};

const hasLegacyCatches = Schema.is(
  Schema.Struct({
    drops: Schema.Array(Schema.Struct({ catch: Schema.NullOr(SpeciesCatch) }))
  })
);

const upgradeCatches = (store: IDBObjectStore) => {
  const rows = store.openCursor();
  rows.onsuccess = () => {
    const cursor = rows.result;
    if (!cursor) return;
    const trip: unknown = cursor.value;
    if (hasLegacyCatches(trip) && trip.drops.some((drop) => drop.catch)) {
      const drops = trip.drops.map((drop) => {
        const counts = drop.catch;
        if (!counts) return drop;
        const recorded =
          counts.kept || counts.released
            ? { ...NOTHING_CAUGHT, unspecified: counts }
            : NOTHING_CAUGHT;
        return { ...drop, catch: recorded };
      });
      cursor.update({ ...trip, drops });
    }
    cursor.continue();
  };
};

const upgrade = (request: IDBOpenDBRequest, oldVersion: number) =>
  Result.try(() => {
    const stores = request.result.objectStoreNames;
    if (!stores.contains(TRIPS)) {
      request.result.createObjectStore(TRIPS, { keyPath: 'id' });
    } else if (oldVersion === 1 && request.transaction) {
      upgradeCatches(request.transaction.objectStore(TRIPS));
    }
    if (!stores.contains(SYNC)) request.result.createObjectStore(SYNC);
  });

const awaitOpen = (
  request: IDBOpenDBRequest,
  blocked: (waiting: boolean) => void
) =>
  Effect.callback<IDBDatabase, StorageFailed>((resume) => {
    let upgradeFailure: unknown = null;
    let waiting = false;
    const settled = () => {
      if (waiting) blocked(false);
    };
    request.onblocked = () => {
      waiting = true;
      blocked(true);
    };
    request.onupgradeneeded = ({ oldVersion }) => {
      const upgraded = upgrade(request, oldVersion);
      if (Result.isSuccess(upgraded)) return;
      upgradeFailure = upgraded.failure;
      abortQuietly(request.transaction);
    };
    request.onsuccess = () => {
      settled();
      resume(Effect.succeed(request.result));
    };
    request.onerror = () => {
      settled();
      resume(Effect.fail(failed(upgradeFailure ?? request.error)));
    };
  });

const openConnection = (idb: IDBFactory, blocked: (waiting: boolean) => void) =>
  Effect.flatMap(
    Effect.try({ try: () => idb.open(DATABASE, VERSION), catch: failed }),
    (request) => awaitOpen(request, blocked)
  );

export type Change<A> = {
  put: Trip[];
  remove: string[];
  result: A;
  sync?: SyncState;
  shared?: SharedLocalState;
  guest?: GuestStorageState;
  notifyQueued?: boolean;
};

export type Plan<A, E> = (
  trips: readonly Trip[],
  sync: SyncState,
  shared: SharedLocalState,
  activeOwner: string | null,
  guest: GuestStorageState
) => Result.Result<Change<A>, E>;

export type SyncPlan<A> = (sync: SyncState) => {
  sync: SyncState;
  result: A;
};

type Unreadable = { readonly id: string; readonly endedAt?: unknown };

const blocksWrites =
  (setAside: readonly string[]) =>
  ({ id, endedAt }: Unreadable) =>
    endedAt == null && !isArchiveTripId(id) && !setAside.includes(id);

const writesBlocked = ({
  unreadable,
  setAside
}: Pick<Loaded, 'unreadable' | 'setAside'>) =>
  unreadable?.some(blocksWrites(setAside)) === true;

type Loaded = {
  trips: readonly Trip[];
  unreadable: readonly Unreadable[] | null;
  setAside: readonly string[];
  sync: SyncState;
  shared: SharedLocalState;
  guest: GuestStorageState;
};

type Written<A> = {
  result: A;
  all: readonly Trip[] | null;
  unreadable: readonly Unreadable[] | null;
  setAside: readonly string[];
  setAsideChanged: boolean;
  put: readonly Trip[];
  remove: readonly string[];
  queued: number | null;
  shared: SharedLocalState;
  sharedChanged: boolean;
  guest: GuestStorageState;
  guestChanged: boolean;
  syncOwner: string | null;
};

type Settle<A, E> = (outcome: Result.Result<A, E | StorageFailed>) => void;

const changed = (
  trips: readonly Trip[],
  { put, remove }: Pick<Written<unknown>, 'put' | 'remove'>
) => {
  const replaced = new Set([...remove, ...put.map((trip) => trip.id)]);
  return [...trips.filter((trip) => !replaced.has(trip.id)), ...put];
};

export const queue = (
  sync: SyncState,
  tripIds: readonly string[],
  deleted: boolean
): SyncState => {
  const eligible = tripIds.filter((tripId) => !isGuestArchiveTripId(tripId));
  if (eligible.length === 0) return sync;
  let generation = sync.generation;
  const pending = { ...sync.pending };
  for (const tripId of eligible) {
    generation += 1;
    pending[tripId] = { generation, deleted };
  }
  return { ...sync, generation, pending };
};

const queuedLocally = <A>(sync: SyncState, change: Change<A>) =>
  queue(
    queue(
      sync,
      change.put
        .map((trip) => trip.id)
        .filter((tripId) => !isGuestArchiveTripId(tripId)),
      false
    ),
    change.remove.filter((tripId) => !isGuestArchiveTripId(tripId)),
    true
  );

const hasSyncableTripChange = <A>(change: Change<A>) =>
  change.put.some((trip) => !isGuestArchiveTripId(trip.id)) ||
  change.remove.some((id) => !isGuestArchiveTripId(id));

const isLocal = <A>(change: Change<A>) =>
  change.sync === undefined && hasSyncableTripChange(change);

const apply = <A>(tx: IDBTransaction, loaded: Loaded, change: Change<A>) => {
  if (tx.mode === 'readwrite' && writesBlocked(loaded))
    return Result.fail(failed('Unreadable active trip'));
  if (
    loaded.unreadable?.some(
      ({ id }) =>
        change.put.some((trip) => trip.id === id) || change.remove.includes(id)
    )
  )
    return Result.fail(failed('Cannot replace an unreadable trip'));
  return Result.try({
    try: (): Written<A> => {
      const local = isLocal(change);
      const nextSync = local ? queuedLocally(loaded.sync, change) : change.sync;
      const trips = tx.objectStore(TRIPS);
      for (const trip of change.put) trips.put(trip);
      for (const id of change.remove) trips.delete(id);
      const syncStore = tx.objectStore(SYNC);
      if (nextSync) syncStore.put(nextSync, SYNC_KEY);
      if (change.shared !== undefined) syncStore.put(change.shared, SHARED_KEY);
      if (change.guest !== undefined) syncStore.put(change.guest, GUEST_KEY);
      const resolvedSync = nextSync ?? loaded.sync;
      const shouldNotifyQueued =
        (local && nextSync !== undefined) ||
        (change.notifyQueued === true && nextSync !== undefined);
      return {
        result: change.result,
        all: loaded.unreadable === null ? null : loaded.trips,
        unreadable: loaded.unreadable,
        setAside: loaded.setAside,
        setAsideChanged: false,
        put: change.put,
        remove: change.remove,
        queued: shouldNotifyQueued
          ? Object.keys(resolvedSync.pending).filter(
              (tripId) => !isGuestArchiveTripId(tripId)
            ).length
          : null,
        shared: change.shared ?? loaded.shared,
        sharedChanged: change.shared !== undefined,
        guest: change.guest ?? loaded.guest,
        guestChanged: change.guest !== undefined,
        syncOwner: resolvedSync.owner
      };
    },
    catch: failed
  });
};

const decide = <A, E>(
  plan: Plan<A, E>,
  loaded: Loaded,
  activeOwner: string | null
) =>
  Result.flatMap(
    Result.try({
      try: () =>
        plan(
          loaded.trips,
          loaded.sync,
          loaded.shared,
          activeOwner,
          loaded.guest
        ),
      catch: failed
    }),
    (planned: Result.Result<Change<A>, E>) => planned
  );

const storedSync = (row: unknown) =>
  Result.mapError(
    row === undefined ? Result.succeed(NO_SYNC) : parseSync(row),
    failed
  );

const storedShared = (
  row: unknown
): Result.Result<SharedLocalState, StorageFailed | NeedsSharedRuntime> => {
  if (row === undefined) return Result.succeed(EMPTY_SHARED_STATE);
  const runtime = getSharedRuntime();
  if (!runtime) return Result.fail(new NeedsSharedRuntime());
  return Result.mapError(runtime.decodeSharedLocalState(row), failed);
};

const storedGuest = (
  row: unknown
): Result.Result<GuestStorageState, StorageFailed> =>
  row === undefined
    ? Result.succeed(EMPTY_GUEST_STATE)
    : Result.mapError(decodeGuestStorageState(row), failed);

const storedSetAside = (row: unknown): readonly string[] => {
  const ids = parseSetAside(row);
  return Result.isSuccess(ids) ? ids.success : [];
};

const hasTripId = Schema.is(Schema.Struct({ id: Schema.String }));

const readable = (
  rows: readonly unknown[]
): Result.Result<Pick<Loaded, 'trips' | 'unreadable'>, StorageFailed> => {
  const trips: Trip[] = [];
  const unreadable: Unreadable[] = [];
  for (const row of rows) {
    const trip = parseTrip(row);
    if (Result.isSuccess(trip)) trips.push(trip.success);
    else if (hasTripId(row)) unreadable.push(row);
    else return Result.fail(failed(trip.failure));
  }
  return Result.succeed({ trips, unreadable });
};

const loadedAll = (
  rows: readonly unknown[],
  sync: unknown,
  shared: unknown,
  guest: unknown,
  setAside: unknown
): Result.Result<Loaded, StorageFailed | NeedsSharedRuntime> =>
  Result.map(
    Result.all([
      readable(rows),
      storedSync(sync),
      storedShared(shared),
      storedGuest(guest)
    ]),
    ([found, state, sharedState, guestState]): Loaded => ({
      ...found,
      setAside: storedSetAside(setAside),
      sync: state,
      shared: sharedState,
      guest: guestState
    })
  );

const loadedKeyed = (
  trip: Trip,
  sync: unknown,
  shared: unknown,
  guest: unknown,
  setAside: unknown
): Result.Result<Loaded, StorageFailed | NeedsSharedRuntime> =>
  Result.map(
    Result.all([storedSync(sync), storedShared(shared), storedGuest(guest)]),
    ([state, sharedState, guestState]): Loaded => ({
      trips: [trip],
      unreadable: null,
      setAside: storedSetAside(setAside),
      sync: state,
      shared: sharedState,
      guest: guestState
    })
  );

const loadAll = (
  tx: IDBTransaction,
  then: (
    loaded: Result.Result<Loaded, StorageFailed | NeedsSharedRuntime>
  ) => void
) => {
  const trips = tx.objectStore(TRIPS).getAll();
  const syncStore = tx.objectStore(SYNC);
  const sync = syncStore.get(SYNC_KEY);
  const shared = syncStore.get(SHARED_KEY);
  const guest = syncStore.get(GUEST_KEY);
  const setAside = syncStore.get(SET_ASIDE_KEY);
  setAside.onsuccess = () => {
    then(
      loadedAll(
        trips.result,
        sync.result,
        shared.result,
        guest.result,
        setAside.result
      )
    );
  };
};

const loadKeyed = (
  tx: IDBTransaction,
  key: string,
  holds: (trip: Trip) => boolean,
  then: (
    loaded: Result.Result<Loaded, StorageFailed | NeedsSharedRuntime>
  ) => void
) => {
  const store = tx.objectStore(TRIPS);
  const row = store.get(key);
  const syncStore = tx.objectStore(SYNC);
  const sync = syncStore.get(SYNC_KEY);
  const shared = syncStore.get(SHARED_KEY);
  const guest = syncStore.get(GUEST_KEY);
  const setAside = syncStore.get(SET_ASIDE_KEY);
  setAside.onsuccess = () => {
    const trip: unknown = row.result;
    const found = trip === undefined ? null : parseTrip(trip);
    if (found && Result.isSuccess(found) && holds(found.success)) {
      then(
        loadedKeyed(
          found.success,
          sync.result,
          shared.result,
          guest.result,
          setAside.result
        )
      );
      return;
    }
    const all = store.getAll();
    all.onsuccess = () => {
      then(
        loadedAll(
          all.result,
          sync.result,
          shared.result,
          guest.result,
          setAside.result
        )
      );
    };
  };
};

const transaction = <A, E>(
  db: IDBDatabase,
  stores: readonly string[],
  mode: IDBTransactionMode,
  step: (tx: IDBTransaction, settle: Settle<A, E>) => void,
  committed: (value: A) => void
) =>
  Effect.callback<A, E | StorageFailed>((resume) => {
    const opened = Result.try({
      try: () => db.transaction([...stores], mode),
      catch: failed
    });
    if (Result.isFailure(opened)) {
      resume(Effect.fail(opened.failure));
      return;
    }
    const tx = opened.success;
    let outcome: Result.Result<A, E | StorageFailed> | null = null;
    const settle: Settle<A, E> = (settled) => {
      outcome = settled;
      if (Result.isFailure(settled)) abortQuietly(tx);
    };
    const watched = Result.try({
      try: () => {
        tx.oncomplete = () => {
          if (!outcome || Result.isFailure(outcome)) {
            resume(Effect.fail(outcome?.failure ?? failed(tx.error)));
            return;
          }
          committed(outcome.success);
          resume(Effect.succeed(outcome.success));
        };
        tx.onabort = () => {
          resume(
            Effect.fail(
              outcome && Result.isFailure(outcome)
                ? outcome.failure
                : failed(tx.error)
            )
          );
        };
      },
      catch: failed
    });
    if (Result.isFailure(watched)) {
      resume(Effect.fail(watched.failure));
      return;
    }
    const stepped = Result.try({
      try: () => {
        step(tx, settle);
      },
      catch: failed
    });
    if (Result.isFailure(stepped)) settle(Result.fail(stepped.failure));
  });

const writeChange = <A, E>(
  tx: IDBTransaction,
  plan: Plan<A, E>,
  loaded: Result.Result<Loaded, StorageFailed | NeedsSharedRuntime>,
  resolveOwner: (
    sync: SyncState,
    shared: SharedLocalState,
    guest: GuestStorageState
  ) => string | null
) =>
  Result.flatMap(loaded, (found) =>
    Result.flatMap(
      decide(plan, found, resolveOwner(found.sync, found.shared, found.guest)),
      (change) => apply(tx, found, change)
    )
  );

const writeStep =
  <A, E>(
    plan: Plan<A, E>,
    keyed: { key: string; holds: (trip: Trip) => boolean } | null,
    resolveOwner: (
      sync: SyncState,
      shared: SharedLocalState,
      guest: GuestStorageState
    ) => string | null
  ) =>
  (tx: IDBTransaction, settle: Settle<Written<A>, E | NeedsSharedRuntime>) => {
    const write = (
      loaded: Result.Result<Loaded, StorageFailed | NeedsSharedRuntime>
    ) => {
      settle(writeChange(tx, plan, loaded, resolveOwner));
    };
    if (keyed) loadKeyed(tx, keyed.key, keyed.holds, write);
    else loadAll(tx, write);
  };

const resultOf = <A>(written: Written<A>) =>
  writesBlocked(written)
    ? Effect.fail(failed('Unreadable active trip'))
    : Effect.succeed(written.result);

const setAsideIn = (
  tx: IDBTransaction,
  found: Loaded,
  ids: readonly string[],
  owner: string | null
): Written<number> => {
  const rows = found.unreadable ?? [];
  const named = rows.filter(
    (row) =>
      ids.includes(row.id) &&
      blocksWrites(found.setAside)(row) &&
      !isForeignArchive(found.shared, owner, row.id, found.guest.guestOwners)
  );
  const present = new Set(rows.map(({ id }) => id));
  const setAside = [
    ...found.setAside.filter((id) => present.has(id)),
    ...named.map(({ id }) => id)
  ];
  const setAsideChanged =
    setAside.length !== found.setAside.length || named.length > 0;
  if (setAsideChanged) tx.objectStore(SYNC).put(setAside, SET_ASIDE_KEY);
  return {
    result: named.length,
    all: found.trips,
    unreadable: rows,
    setAside,
    setAsideChanged,
    put: [],
    remove: [],
    queued: null,
    shared: found.shared,
    sharedChanged: false,
    guest: found.guest,
    guestChanged: false,
    syncOwner: found.sync.owner
  };
};

const setAsideStep =
  (
    ids: readonly string[],
    resolveOwner: (
      sync: SyncState,
      shared: SharedLocalState,
      guest: GuestStorageState
    ) => string | null
  ) =>
  (tx: IDBTransaction, settle: Settle<Written<number>, NeedsSharedRuntime>) => {
    const write = (
      loaded: Result.Result<Loaded, StorageFailed | NeedsSharedRuntime>
    ) => {
      settle(
        Result.flatMap(loaded, (found) =>
          Result.try({
            try: () =>
              setAsideIn(
                tx,
                found,
                ids,
                resolveOwner(found.sync, found.shared, found.guest)
              ),
            catch: failed
          })
        )
      );
    };
    loadAll(tx, write);
  };

type SyncWritten<A> = {
  readonly result: A;
  readonly owner: string | null;
};

const rewriteSync =
  <A>(store: IDBObjectStore, plan: SyncPlan<A>) =>
  (sync: SyncState) =>
    Result.try({
      try: (): SyncWritten<A> => {
        const next = plan(sync);
        store.put(next.sync, SYNC_KEY);
        return { result: next.result, owner: next.sync.owner };
      },
      catch: failed
    });

const syncStep =
  <A>(plan: SyncPlan<A>) =>
  (tx: IDBTransaction, settle: Settle<SyncWritten<A>, never>) => {
    const store = tx.objectStore(SYNC);
    const row = store.get(SYNC_KEY);
    row.onsuccess = () => {
      settle(Result.flatMap(storedSync(row.result), rewriteSync(store, plan)));
    };
  };

const isClosed = (failure: unknown) =>
  failure instanceof StorageFailed &&
  failure.cause instanceof DOMException &&
  failure.cause.name === 'InvalidStateError';

const guestReadStep = (
  tx: IDBTransaction,
  settle: Settle<GuestStorageState, never>
) => {
  const row = tx.objectStore(SYNC).get(GUEST_KEY);
  row.onsuccess = () => {
    settle(storedGuest(row.result));
  };
};

const guestSummaryStep = (
  tx: IDBTransaction,
  settle: Settle<GuestSummary, never>
) => {
  const store = tx.objectStore(SYNC);
  const guest = store.get(GUEST_KEY);
  const shared = store.get(SHARED_KEY);
  shared.onsuccess = () => {
    settle(
      Result.map(storedGuest(guest.result), (state) =>
        summarizeGuestStorage(state, shared.result)
      )
    );
  };
};

const activeGuestOwnerOf = (
  shared: SharedLocalState,
  guest: GuestStorageState
): string | null => {
  const cred = guest.credential;
  if (
    cred !== null &&
    shared.owner === cred.guestId &&
    shared.session !== null &&
    shared.session.sessionId === cred.sessionId &&
    shared.session.endedAt === null
  ) {
    return cred.guestId;
  }
  return null;
};

export type SharedTargetSession = {
  readonly owner: string;
  readonly sessionId: string;
  readonly membershipGen: number;
};

export type TripStorage = {
  requestPersistence: Effect.Effect<void>;
  readModifyWrite: <A, E = never>(
    plan: Plan<A, E>,
    holds?: (trip: Trip) => boolean
  ) => Effect.Effect<A, E | StorageFailed>;
  updateSync: <A>(plan: SyncPlan<A>) => Effect.Effect<A, StorageFailed>;
  read: <A>(
    view: (
      trips: readonly Trip[],
      sync: SyncState,
      shared: SharedLocalState,
      activeOwner: string | null,
      guest: GuestStorageState
    ) => A
  ) => Effect.Effect<A, StorageFailed>;
  readGuest: () => Effect.Effect<GuestStorageState, StorageFailed>;
  peekGuestSummary: () => Effect.Effect<GuestSummary, StorageFailed>;
  readTrips: () => Effect.Effect<Trips, StorageFailed>;
  setOwner: (owner: string | null) => Effect.Effect<void, StorageFailed>;
  setAsideUnreadable: (
    ids: readonly string[]
  ) => Effect.Effect<number, StorageFailed>;
  subscribeShared: (listener: (state: SharedLocalState) => void) => () => void;
  subscribeGuest: (listener: (state: GuestStorageState) => void) => () => void;
  currentDropScope: () =>
    | SharedTargetSession
    | { readonly owner: string | null; readonly tripId: string | null };
};

const isolated =
  <A extends unknown[]>(observer: (...args: A) => void) =>
  (...args: A) => {
    const told = Result.try(() => {
      observer(...args);
    });
    if (Result.isFailure(told)) reportError(told.failure);
  };

export type StorageObservers = Pick<
  TripOptions,
  'stored' | 'blocked' | 'queued' | 'owner'
>;

const askToPersist = async () => {
  if (!('storage' in navigator)) return;
  if (!(await navigator.storage.persisted())) await navigator.storage.persist();
};

export const tripStorage = (
  idb: IDBFactory,
  observers: StorageObservers
): TripStorage => {
  const tell = isolated(observers.stored);
  const blocked = isolated(observers.blocked ?? (() => undefined));
  const queued = isolated(observers.queued ?? (() => undefined));
  let sharedListeners: readonly ((state: SharedLocalState) => void)[] = [];
  let guestListeners: readonly ((state: GuestStorageState) => void)[] = [];
  let asked = false;
  const requestPersistence = Effect.sync(() => {
    if (asked) return;
    asked = true;
    void askToPersist().catch(() => false);
  });
  let created = 0;
  let shown = 0;
  let rawMirror: readonly Trip[] | null = null;
  let unreadableMirror: readonly Unreadable[] = [];
  let setAsideMirror: readonly string[] = [];
  let sharedMirror: SharedLocalState = EMPTY_SHARED_STATE;
  let guestMirror: GuestStorageState = EMPTY_GUEST_STATE;
  let syncOwnerMirror: string | null = null;
  let explicitOwner: string | null | undefined = observers.owner;

  const effectiveOwner = (
    syncOwner: string | null,
    shared: SharedLocalState,
    guest: GuestStorageState
  ) =>
    explicitOwner !== undefined
      ? explicitOwner
      : (syncOwner ?? activeGuestOwnerOf(shared, guest));

  const notifyShared = (state: SharedLocalState) => {
    for (const listener of sharedListeners) isolated(listener)(state);
  };

  const notifyGuest = (state: GuestStorageState) => {
    for (const listener of guestListeners) isolated(listener)(state);
  };

  const notifyVisible = () => {
    if (!rawMirror) return;
    const owner = effectiveOwner(syncOwnerMirror, sharedMirror, guestMirror);
    const records = unreadableMirror.filter(
      ({ id }) =>
        !isForeignArchive(sharedMirror, owner, id, guestMirror.guestOwners)
    );
    tell(
      projectVisibleTrips(
        rawMirror,
        sharedMirror,
        owner,
        getSharedRuntime()?.projectActive,
        guestMirror.guestOwners
      ),
      {
        records,
        activeUnreadable: writesBlocked({
          unreadable: unreadableMirror,
          setAside: setAsideMirror
        })
      }
    );
  };

  const tabs =
    typeof BroadcastChannel === 'function'
      ? new BroadcastChannel('krab-trips')
      : null;

  const committed = (order: number, written: Written<unknown>) => {
    if (written.queued !== null) queued(written.queued);
    if (
      written.put.length > 0 ||
      written.remove.length > 0 ||
      written.sharedChanged ||
      written.guestChanged ||
      written.setAsideChanged
    )
      tabs?.postMessage(null);
    const base = written.all ?? rawMirror;
    if (!base || (written.all && order <= shown)) return;
    shown = Math.max(shown, order);
    rawMirror = changed(base, written);
    if (written.unreadable) unreadableMirror = written.unreadable;
    setAsideMirror = written.setAside;
    sharedMirror = written.shared;
    guestMirror = written.guest;
    syncOwnerMirror = written.syncOwner;
    notifyVisible();
    if (written.sharedChanged || written.all !== null) {
      notifyShared(sharedMirror);
    }
    if (written.guestChanged || written.all !== null) {
      notifyGuest(guestMirror);
    }
  };

  const number = () => {
    created += 1;
    return created;
  };
  let current: IDBDatabase | null = null;
  const forget = (db: IDBDatabase) => {
    if (current === db) current = null;
  };
  const keep = (db: IDBDatabase) => {
    if (current) {
      db.close();
      return current;
    }
    db.onversionchange = () => {
      db.close();
      forget(db);
    };
    db.onclose = () => {
      forget(db);
    };
    current = db;
    return db;
  };
  const connection = Effect.suspend(() =>
    current
      ? Effect.succeed(current)
      : Effect.map(openConnection(idb, blocked), keep)
  );
  const forgetIfClosed = (db: IDBDatabase) => (failure: unknown) =>
    Effect.sync(() => {
      if (isClosed(failure)) forget(db);
    });
  const opened = <A, E>(
    stores: readonly string[],
    mode: IDBTransactionMode,
    step: (tx: IDBTransaction, settle: Settle<A, E>) => void,
    done: (value: A) => void
  ) =>
    Effect.flatMap(connection, (db) =>
      transaction(db, stores, mode, step, done).pipe(
        Effect.tapError(forgetIfClosed(db))
      )
    );
  const ownerOf = (
    sync: SyncState,
    shared: SharedLocalState,
    guest: GuestStorageState
  ) => effectiveOwner(sync.owner, shared, guest);
  const writeOnce = <A, E>(
    mode: IDBTransactionMode,
    step: (
      tx: IDBTransaction,
      settle: Settle<Written<A>, E | NeedsSharedRuntime>
    ) => void
  ) => {
    let order = 0;
    return opened<Written<A>, E | NeedsSharedRuntime>(
      [TRIPS, SYNC],
      mode,
      (tx, settle) => {
        order = number();
        step(tx, settle);
      },
      (written) => {
        committed(order, written);
      }
    );
  };
  const mapMissingRuntime = <E>(
    error: E | StorageFailed | NeedsSharedRuntime
  ): E | StorageFailed =>
    error instanceof NeedsSharedRuntime ? failed(error) : error;
  const withSharedRuntime = <A, E>(
    attempt: () => Effect.Effect<A, E | StorageFailed | NeedsSharedRuntime>
  ): Effect.Effect<A, E | StorageFailed> =>
    Effect.suspend(attempt).pipe(
      Effect.catchIf(
        (error): error is NeedsSharedRuntime =>
          error instanceof NeedsSharedRuntime,
        () =>
          Effect.flatMap(
            Effect.tryPromise({ try: loadSharedRuntime, catch: failed }),
            () => Effect.mapError(Effect.suspend(attempt), mapMissingRuntime<E>)
          )
      )
    );
  const transact = <A, E>(
    mode: IDBTransactionMode,
    plan: Plan<A, E>,
    holds?: (trip: Trip) => boolean
  ): Effect.Effect<A, E | StorageFailed> =>
    withSharedRuntime(() => {
      const key = holds && rawMirror?.find(holds)?.id;
      return Effect.flatMap(
        writeOnce(mode, writeStep(plan, key ? { key, holds } : null, ownerOf)),
        resultOf
      );
    });
  const setAsideUnreadable = (ids: readonly string[]) =>
    withSharedRuntime<number, never>(() =>
      Effect.map(
        writeOnce('readwrite', setAsideStep(ids, ownerOf)),
        (written) => written.result
      )
    );
  const updateSync = <A>(plan: SyncPlan<A>) =>
    Effect.map(
      opened<SyncWritten<A>, never>(
        [SYNC],
        'readwrite',
        syncStep(plan),
        (written) => {
          const ownerChanged = syncOwnerMirror !== written.owner;
          syncOwnerMirror = written.owner;
          if (
            ownerChanged &&
            explicitOwner === undefined &&
            rawMirror !== null &&
            (sharedMirror.session !== null ||
              Object.keys(sharedMirror.ownedArchives).length > 0 ||
              guestMirror.guestOwners.length > 0 ||
              guestMirror.credential !== null)
          ) {
            notifyVisible();
          }
        }
      ),
      (written) => written.result
    );
  const read = <A>(
    view: (
      trips: readonly Trip[],
      sync: SyncState,
      shared: SharedLocalState,
      activeOwner: string | null,
      guest: GuestStorageState
    ) => A
  ) =>
    transact('readonly', (trips, sync, shared, activeOwner, guest) =>
      Result.succeed({
        put: [],
        remove: [],
        result: view(trips, sync, shared, activeOwner, guest)
      })
    );
  const readGuest = () =>
    opened<GuestStorageState, never>(
      [SYNC],
      'readonly',
      guestReadStep,
      (state) => {
        guestMirror = state;
      }
    );
  const peekGuestSummary = () =>
    opened<GuestSummary, never>(
      [SYNC],
      'readonly',
      guestSummaryStep,
      () => undefined
    );
  const refresh = () => {
    if (
      rawMirror !== null ||
      sharedListeners.length > 0 ||
      guestListeners.length > 0
    ) {
      Effect.runFork(Effect.ignore(read(() => undefined)));
    }
  };
  if (tabs)
    tabs.onmessage = () => {
      if (typeof document === 'undefined' || !document.hidden) refresh();
    };
  if (typeof document !== 'undefined')
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refresh();
    });
  return {
    requestPersistence,
    readModifyWrite: (plan, holds) => transact('readwrite', plan, holds),
    updateSync,
    read,
    readGuest,
    peekGuestSummary,
    readTrips: () =>
      read((trips, _sync, shared, activeOwner, guest) =>
        projectVisibleTrips(
          trips,
          shared,
          activeOwner,
          getSharedRuntime()?.projectActive,
          guest.guestOwners
        )
      ),
    setOwner: (owner) =>
      Effect.suspend(() => {
        explicitOwner = owner;
        if (rawMirror !== null) notifyVisible();
        return read(() => undefined);
      }),
    setAsideUnreadable,
    subscribeShared: (listener) => {
      sharedListeners = [...sharedListeners, listener];
      return () => {
        sharedListeners = sharedListeners.filter((other) => other !== listener);
      };
    },
    subscribeGuest: (listener) => {
      guestListeners = [...guestListeners, listener];
      return () => {
        guestListeners = guestListeners.filter((other) => other !== listener);
      };
    },
    currentDropScope: () => {
      const owner = effectiveOwner(syncOwnerMirror, sharedMirror, guestMirror);
      return (
        activeSharedTarget(sharedMirror, owner) ?? {
          owner,
          tripId: rawMirror?.find((trip) => trip.endedAt === null)?.id ?? null
        }
      );
    }
  };
};

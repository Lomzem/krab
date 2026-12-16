import { Data, Effect, Result, Schema } from 'effect';
import { NOTHING_CAUGHT } from './catch';
import { SpeciesCatch, Trip } from './types';

export class StorageFailed extends Data.TaggedError('StorageFailed')<{
  readonly cause: unknown;
}> {}

const DATABASE = 'krab';
const VERSION = 2;
const TRIPS = 'trips';
const SYNC = 'sync';
const SYNC_KEY = 'state';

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

const parseTrips = Schema.decodeUnknownResult(Schema.Array(Trip));
const parseTrip = Schema.decodeUnknownResult(Trip);
const parseSync = Schema.decodeUnknownResult(SyncState);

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

const awaitOpen = (request: IDBOpenDBRequest) =>
  Effect.callback<IDBDatabase, StorageFailed>((resume) => {
    let upgradeFailure: unknown = null;
    request.onupgradeneeded = ({ oldVersion }) => {
      const upgraded = upgrade(request, oldVersion);
      if (Result.isSuccess(upgraded)) return;
      upgradeFailure = upgraded.failure;
      abortQuietly(request.transaction);
    };
    request.onsuccess = () => {
      resume(Effect.succeed(request.result));
    };
    request.onerror = () => {
      resume(Effect.fail(failed(upgradeFailure ?? request.error)));
    };
  });

const openConnection = (idb: IDBFactory) =>
  Effect.flatMap(
    Effect.try({ try: () => idb.open(DATABASE, VERSION), catch: failed }),
    awaitOpen
  );

export type Change<A> = {
  put: Trip[];
  remove: string[];
  result: A;
  sync?: SyncState;
};

export type Plan<A, E> = (
  trips: readonly Trip[],
  sync: SyncState
) => Result.Result<Change<A>, E>;

export type SyncPlan<A> = (sync: SyncState) => {
  sync: SyncState;
  result: A;
};

type Loaded = { trips: readonly Trip[]; sync: SyncState; all: boolean };

type Written<A> = {
  result: A;
  all: readonly Trip[] | null;
  put: readonly Trip[];
  remove: readonly string[];
  queued: number | null;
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
  let generation = sync.generation;
  const pending = { ...sync.pending };
  for (const tripId of tripIds) {
    generation += 1;
    pending[tripId] = { generation, deleted };
  }
  return { ...sync, generation, pending };
};

const queuedLocally = <A>(sync: SyncState, change: Change<A>) =>
  queue(
    queue(
      sync,
      change.put.map((trip) => trip.id),
      false
    ),
    change.remove,
    true
  );

const isLocal = <A>(change: Change<A>) =>
  change.sync === undefined &&
  (change.put.length > 0 || change.remove.length > 0);

const apply = <A>(tx: IDBTransaction, loaded: Loaded, change: Change<A>) =>
  Result.try({
    try: (): Written<A> => {
      const local = isLocal(change);
      const next = local ? queuedLocally(loaded.sync, change) : change.sync;
      const trips = tx.objectStore(TRIPS);
      for (const trip of change.put) trips.put(trip);
      for (const id of change.remove) trips.delete(id);
      if (next) tx.objectStore(SYNC).put(next, SYNC_KEY);
      return {
        result: change.result,
        all: loaded.all ? loaded.trips : null,
        put: change.put,
        remove: change.remove,
        queued: local && next ? Object.keys(next.pending).length : null
      };
    },
    catch: failed
  });

const decide = <A, E>(plan: Plan<A, E>, loaded: Loaded) =>
  Result.flatMap(
    Result.try({ try: () => plan(loaded.trips, loaded.sync), catch: failed }),
    (planned: Result.Result<Change<A>, E>) => planned
  );

const storedSync = (row: unknown) =>
  Result.mapError(
    row === undefined ? Result.succeed(NO_SYNC) : parseSync(row),
    failed
  );

const loadedAll = (trips: unknown, sync: unknown) =>
  Result.map(
    Result.all([Result.mapError(parseTrips(trips), failed), storedSync(sync)]),
    ([all, state]): Loaded => ({ trips: all, sync: state, all: true })
  );

const loadAll = (
  tx: IDBTransaction,
  then: (loaded: Result.Result<Loaded, StorageFailed>) => void
) => {
  const trips = tx.objectStore(TRIPS).getAll();
  const sync = tx.objectStore(SYNC).get(SYNC_KEY);
  sync.onsuccess = () => {
    then(loadedAll(trips.result, sync.result));
  };
};

const loadKeyed = (
  tx: IDBTransaction,
  key: string,
  holds: (trip: Trip) => boolean,
  then: (loaded: Result.Result<Loaded, StorageFailed>) => void
) => {
  const store = tx.objectStore(TRIPS);
  const row = store.get(key);
  const sync = tx.objectStore(SYNC).get(SYNC_KEY);
  sync.onsuccess = () => {
    const trip: unknown = row.result;
    const found = trip === undefined ? null : parseTrip(trip);
    if (found && Result.isSuccess(found) && holds(found.success)) {
      then(
        Result.map(storedSync(sync.result), (state) => ({
          trips: [found.success],
          sync: state,
          all: false
        }))
      );
      return;
    }
    const all = store.getAll();
    all.onsuccess = () => {
      then(loadedAll(all.result, sync.result));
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
  loaded: Result.Result<Loaded, StorageFailed>
) =>
  Result.flatMap(loaded, (found) =>
    Result.flatMap(decide(plan, found), (change) => apply(tx, found, change))
  );

const writeStep =
  <A, E>(
    plan: Plan<A, E>,
    keyed: { key: string; holds: (trip: Trip) => boolean } | null
  ) =>
  (tx: IDBTransaction, settle: Settle<Written<A>, E>) => {
    const write = (loaded: Result.Result<Loaded, StorageFailed>) => {
      settle(writeChange(tx, plan, loaded));
    };
    if (keyed) loadKeyed(tx, keyed.key, keyed.holds, write);
    else loadAll(tx, write);
  };

const resultOf = <A>(written: Written<A>) => written.result;

const rewriteSync =
  <A>(store: IDBObjectStore, plan: SyncPlan<A>) =>
  (sync: SyncState) =>
    Result.try({
      try: () => {
        const next = plan(sync);
        store.put(next.sync, SYNC_KEY);
        return next.result;
      },
      catch: failed
    });

const syncStep =
  <A>(plan: SyncPlan<A>) =>
  (tx: IDBTransaction, settle: Settle<A, never>) => {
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

export type TripStorage = {
  requestPersistence: Effect.Effect<void>;
  readModifyWrite: <A, E = never>(
    plan: Plan<A, E>,
    holds?: (trip: Trip) => boolean
  ) => Effect.Effect<A, E | StorageFailed>;
  updateSync: <A>(plan: SyncPlan<A>) => Effect.Effect<A, StorageFailed>;
  read: <A>(
    view: (trips: readonly Trip[], sync: SyncState) => A
  ) => Effect.Effect<A, StorageFailed>;
  readTrips: () => Effect.Effect<readonly Trip[], StorageFailed>;
};

const isolated =
  <A extends unknown[]>(observer: (...args: A) => void) =>
  (...args: A) => {
    const told = Result.try(() => {
      observer(...args);
    });
    if (Result.isFailure(told)) reportError(told.failure);
  };

export type StorageObservers = {
  stored: (trips: readonly Trip[]) => void;
  queued?: (pending: number) => void;
};

const askToPersist = async () => {
  if (!('storage' in navigator)) return;
  if (!(await navigator.storage.persisted())) await navigator.storage.persist();
};

export const tripStorage = (
  idb: IDBFactory,
  observers: StorageObservers
): TripStorage => {
  const tell = isolated(observers.stored);
  const queued = isolated(observers.queued ?? (() => undefined));
  let asked = false;
  const requestPersistence = Effect.sync(() => {
    if (asked) return;
    asked = true;
    void askToPersist().catch(() => false);
  });
  let created = 0;
  let shown = 0;
  let mirror: readonly Trip[] | null = null;
  const tabs =
    typeof BroadcastChannel === 'function'
      ? new BroadcastChannel('krab-trips')
      : null;
  const committed = (order: number, written: Written<unknown>) => {
    if (written.queued !== null) queued(written.queued);
    if (written.put.length > 0 || written.remove.length > 0)
      tabs?.postMessage(null);
    const base = written.all ?? mirror;
    if (!base || (written.all && order <= shown)) return;
    shown = Math.max(shown, order);
    mirror = changed(base, written);
    tell(mirror);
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
    current ? Effect.succeed(current) : Effect.map(openConnection(idb), keep)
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
  const transact = <A, E>(
    mode: IDBTransactionMode,
    plan: Plan<A, E>,
    holds?: (trip: Trip) => boolean
  ) =>
    Effect.suspend(() => {
      const key = holds && mirror?.find(holds)?.id;
      const step = writeStep(plan, key ? { key, holds } : null);
      let order = 0;
      return Effect.map(
        opened<Written<A>, E>(
          [TRIPS, SYNC],
          mode,
          (tx, settle) => {
            order = number();
            step(tx, settle);
          },
          (written) => {
            committed(order, written);
          }
        ),
        resultOf
      );
    });
  const updateSync = <A>(plan: SyncPlan<A>) =>
    opened<A, never>([SYNC], 'readwrite', syncStep(plan), () => undefined);
  const read = <A>(view: (trips: readonly Trip[], sync: SyncState) => A) =>
    transact('readonly', (trips, sync) =>
      Result.succeed({ put: [], remove: [], result: view(trips, sync) })
    );
  const refresh = () => {
    if (mirror) Effect.runFork(Effect.ignore(read(() => undefined)));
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
    readTrips: () => read((trips) => trips)
  };
};

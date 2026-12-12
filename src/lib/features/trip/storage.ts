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

type Started = {
  tx: IDBTransaction;
  order: number;
  trips: IDBObjectStore;
  sync: IDBObjectStore;
  readTrips: IDBRequest;
  readSync: IDBRequest;
};

type Created = Pick<Started, 'tx' | 'order'>;

type Committed = (order: number, written: Written<unknown>) => void;

type Written<A> = {
  result: A;
  trips: readonly Trip[];
  queued: number | null;
};

const readAll = ({ tx, order }: Created) =>
  Effect.try({
    try: (): Started => {
      const trips = tx.objectStore(TRIPS);
      const sync = tx.objectStore(SYNC);
      return {
        tx,
        order,
        trips,
        sync,
        readTrips: trips.getAll(),
        readSync: sync.get(SYNC_KEY)
      };
    },
    catch: (cause) => {
      abortQuietly(tx);
      return failed(cause);
    }
  });

const begin = (
  db: IDBDatabase,
  mode: IDBTransactionMode,
  number: () => number
) =>
  Effect.flatMap(
    Effect.try({
      try: (): Created => ({
        tx: db.transaction([TRIPS, SYNC], mode),
        order: number()
      }),
      catch: failed
    }),
    readAll
  );

const changed = <A>(trips: readonly Trip[], change: Change<A>) => {
  const replaced = new Set([
    ...change.remove,
    ...change.put.map((trip) => trip.id)
  ]);
  return [...trips.filter((trip) => !replaced.has(trip.id)), ...change.put];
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

const apply = <A>(
  started: Started,
  trips: readonly Trip[],
  sync: SyncState,
  change: Change<A>
) =>
  Result.try({
    try: (): Written<A> => {
      const local = isLocal(change);
      const next = local ? queuedLocally(sync, change) : change.sync;
      for (const trip of change.put) started.trips.put(trip);
      for (const id of change.remove) started.trips.delete(id);
      if (next) started.sync.put(next, SYNC_KEY);
      return {
        result: change.result,
        trips: changed(trips, change),
        queued: local && next ? Object.keys(next.pending).length : null
      };
    },
    catch: failed
  });

const decide = <A, E>(
  plan: Plan<A, E>,
  trips: readonly Trip[],
  sync: SyncState
) =>
  Result.flatMap(
    Result.try({ try: () => plan(trips, sync), catch: failed }),
    (planned: Result.Result<Change<A>, E>) => planned
  );

const storedSync = (row: unknown) =>
  row === undefined ? Result.succeed(NO_SYNC) : parseSync(row);

const decoded = (started: Started) =>
  Result.mapError(
    Result.all([
      parseTrips(started.readTrips.result),
      storedSync(started.readSync.result)
    ]),
    failed
  );

const writeChange = <A, E>(
  started: Started,
  plan: Plan<A, E>
): Result.Result<Written<A>, E | StorageFailed> =>
  Result.flatMap(decoded(started), ([trips, sync]) =>
    Result.flatMap(decide(plan, trips, sync), (change) =>
      apply(started, trips, sync, change)
    )
  );

const finish = <A, E>(
  started: Started,
  plan: Plan<A, E>,
  committed: Committed
) =>
  Effect.callback<A, E | StorageFailed>((resume) => {
    const { tx, order, readSync } = started;
    let outcome: Result.Result<Written<A>, E | StorageFailed> | null = null;
    const watched = Result.try({
      try: () => {
        tx.oncomplete = () => {
          if (!outcome || Result.isFailure(outcome)) {
            resume(Effect.fail(outcome?.failure ?? failed(tx.error)));
            return;
          }
          committed(order, outcome.success);
          resume(Effect.succeed(outcome.success.result));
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
        readSync.onsuccess = () => {
          outcome = writeChange(started, plan);
          if (Result.isFailure(outcome)) abortQuietly(tx);
        };
      },
      catch: failed
    });
    if (Result.isFailure(watched)) resume(Effect.fail(watched.failure));
  });

const isClosed = (failure: unknown) =>
  failure instanceof StorageFailed &&
  failure.cause instanceof DOMException &&
  failure.cause.name === 'InvalidStateError';

export type TripStorage = {
  requestPersistence: Effect.Effect<void>;
  readModifyWrite: <A, E = never>(
    plan: Plan<A, E>
  ) => Effect.Effect<A, E | StorageFailed>;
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
  const committed: Committed = (order, written) => {
    if (written.queued !== null) queued(written.queued);
    if (order <= shown) return;
    shown = order;
    tell(written.trips);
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
  const transact = <A, E>(mode: IDBTransactionMode, plan: Plan<A, E>) =>
    Effect.flatMap(connection, (db) =>
      begin(db, mode, number).pipe(
        Effect.flatMap((started) => finish(started, plan, committed)),
        Effect.tapError(forgetIfClosed(db))
      )
    );
  const read = <A>(view: (trips: readonly Trip[], sync: SyncState) => A) =>
    transact('readonly', (trips, sync) =>
      Result.succeed({ put: [], remove: [], result: view(trips, sync) })
    );
  return {
    requestPersistence,
    readModifyWrite: (plan) => transact('readwrite', plan),
    read,
    readTrips: () => read((trips) => trips)
  };
};

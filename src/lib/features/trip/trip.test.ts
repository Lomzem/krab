import { adjustment, alarmTime } from './index';
import { Effect, Result } from 'effect';
import {
  IDBDatabase,
  IDBFactory,
  IDBObjectStore,
  IDBTransaction
} from 'fake-indexeddb';
import { afterEach, assert, expect, expectTypeOf, it, vi } from 'vitest';
import {
  activeGear,
  archiveTripIdFor,
  canDropAgain,
  checkedDetails,
  canUndoCollect,
  canUndoLift,
  dayGroups,
  dayOf,
  gearName,
  pastGear,
  pastTripSummaries,
  timeInWater,
  tripBook,
  type DaySelection,
  type Deletion,
  type PastDaySelection,
  type Drop,
  type Catch,
  type DropEdit,
  type Fix,
  type Trip,
  type TripBook,
  type Trips
} from './index';

const T0 = Date.UTC(2026, 5, 1, 13, 0, 0);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const SEA = { lat: 0, lon: -140 };

const crabs = (
  dungenessKept: number,
  dungenessReleased: number,
  rockKept = 0,
  rockReleased = 0
): Catch => ({
  dungeness: { kept: dungenessKept, released: dungenessReleased },
  rock: { kept: rockKept, released: rockReleased }
});

type Timer = { at: number; wake: () => void };

type TripOptions = Parameters<typeof tripBook>[0];

const ownTabs = () => {
  const scope = crypto.randomUUID();
  const Tabs = BroadcastChannel;
  vi.stubGlobal(
    'BroadcastChannel',
    class extends Tabs {
      constructor(name: string) {
        super(`${scope}:${name}`);
      }
    }
  );
};

const harness = (stored: TripOptions['stored'] = () => undefined) => {
  ownTabs();
  const state: { now: number; fix: Fix | null; denied: boolean } = {
    now: T0,
    fix: { ...SEA, accuracyM: 5, at: T0 },
    denied: false
  };
  const timers = new Set<Timer>();
  const listeners = new Set<() => void>();
  const idb = new IDBFactory();
  const deps = {
    clock: {
      now: () => state.now,
      sleepUntil: (at: number) =>
        Effect.callback<undefined>((resume) => {
          const wake = () => {
            resume(Effect.succeed(undefined));
          };
          if (state.now >= at) {
            wake();
            return;
          }
          const timer = { at, wake };
          timers.add(timer);
          return Effect.sync(() => timers.delete(timer));
        })
    },
    positions: {
      latest: () => state.fix,
      denied: () => state.denied,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }
    },
    idb,
    stored
  };
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  const advance = (ms: number) => {
    state.now += ms;
    for (const timer of [...timers]) {
      if (timer.at <= state.now) {
        timers.delete(timer);
        timer.wake();
      }
    }
  };
  const report = (fix: Fix) => {
    state.fix = fix;
    tell();
  };
  const deny = () => {
    state.denied = true;
    tell();
  };
  const attach = (options: Partial<TripOptions> = {}) =>
    tripBook({ ...deps, ...options });
  const open = async (options: Partial<TripOptions> = {}) => {
    const book = attach(options);
    await Effect.runPromise(activeIn(book));
    return book;
  };
  const listening = () => listeners.size;
  return { state, idb, attach, open, advance, report, deny, listening };
};

type Harness = ReturnType<typeof harness>;

const withoutLocation = () => {
  const setup = harness();
  setup.state.fix = null;
  setup.state.denied = true;
  return setup;
};

const abortNextTransaction = () => {
  const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
  spy.mockImplementationOnce(function (
    this: IDBDatabase,
    ...args: Parameters<IDBDatabase['transaction']>
  ) {
    spy.mockRestore();
    const tx = this.transaction(...args);
    queueMicrotask(() => {
      tx.abort();
    });
    return tx;
  });
};

const closeConnectionAtNextTransaction = () => {
  const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
  spy.mockImplementationOnce(function (
    this: IDBDatabase,
    ...args: Parameters<IDBDatabase['transaction']>
  ) {
    spy.mockRestore();
    this.close();
    return this.transaction(...args);
  });
};

const request = <A>(make: () => IDBRequest<A>) =>
  new Promise<A>((resolve, reject) => {
    const pending = make();
    pending.onsuccess = () => {
      resolve(pending.result);
    };
    pending.onerror = () => {
      reject(pending.error ?? new Error('IndexedDB request failed'));
    };
  });

const withStoredTrips = async <A>(
  idb: IDBFactory,
  mode: IDBTransactionMode,
  use: (trips: IDBObjectStore) => IDBRequest<A>
) => {
  const db = await request(() => idb.open('krab'));
  const result = await request(() =>
    use(db.transaction('trips', mode).objectStore('trips'))
  );
  db.close();
  return result;
};

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const activeIn = (book: TripBook) =>
  Effect.map(book.trips(), (trips) => trips.active);

const pastIn = (book: TripBook) =>
  Effect.map(book.trips(), (trips) => trips.past);

const place = async (book: TripBook, kind: 'pot' | 'net') =>
  run(book.placeDrop({ kind }).result);

const dropAgain = async (book: TripBook, dropId: string) =>
  run(book.placeDrop({ again: dropId }).result);

const dropAt = async (
  book: TripBook,
  state: Harness['state'],
  kind: 'pot' | 'net',
  offset: { north: number; east: number; accuracyM?: number } | null
) => {
  state.denied = offset === null;
  state.fix = offset && {
    lat: SEA.lat + offset.north,
    lon: SEA.lon + offset.east,
    accuracyM: offset.accuracyM ?? 5,
    at: state.now
  };
  return place(book, kind);
};

it('stores a fix taken just inside 5 s after the tap with the tap time', async () => {
  const { state, open, advance, report } = harness();
  state.fix = null;
  const book = await open();

  const attempt = book.placeDrop({ kind: 'pot' });
  const phaseAtTap = attempt.phase();
  advance(4999);
  report({ lat: 0.0001, lon: -140, accuracyM: 9, at: state.now });
  const placed = await run(attempt.result);

  expect(phaseAtTap).toBe('acquiring');
  expect(attempt.phase()).toBe('settled');
  expect(placed.drop.placedAt).toBe(T0);
  expect(placed.drop.position).toEqual({
    lat: 0.0001,
    lon: -140,
    accuracyM: 9
  });
  expect(placed.drop.noPosition).toBeNull();
});

it.each<[string, number, number]>([
  ['a fix taken just after 5 s', 5001, 5001],
  ['a fix seen only on resume after 5 s', 6000, 4000],
  ['a fix seen exactly at 5 s', 5000, 5000]
])(
  'saves without a position and ignores %s, even before the wait timer fires',
  async (_, seenAfter, takenAfter) => {
    const { state, open, advance, report } = harness();
    state.fix = null;
    const book = await open();

    const attempt = book.placeDrop({ kind: 'pot' });
    state.now = T0 + seenAfter;
    report({ ...SEA, accuracyM: 5, at: T0 + takenAfter });
    advance(0);
    const placed = await run(attempt.result);
    const active = await run(activeIn(book));

    expect(placed.drop.placedAt).toBe(T0);
    expect(placed.drop.noPosition).toBe('no-fix');
    expect(active?.drops).toMatchObject([{ position: null }]);
  }
);

type Waiting = Harness & { attempt: ReturnType<TripBook['placeDrop']> };

it.each<[string, (waiting: Waiting) => void]>([
  [
    'a late fix',
    ({ state, report }) => {
      report({ ...SEA, accuracyM: 5, at: state.now });
    }
  ],
  [
    'the 5 s wait running out',
    ({ advance }) => {
      advance(5000);
    }
  ],
  [
    'Cancel',
    ({ attempt }) => {
      attempt.cancel();
    }
  ],
  [
    'Save without position',
    ({ attempt }) => {
      attempt.saveWithoutPosition();
    }
  ],
  [
    'location being denied',
    ({ deny }) => {
      deny();
    }
  ]
])(
  'leaves no position listener once a waiting drop settles by %s',
  async (_, settle) => {
    const setup = harness();
    setup.state.fix = null;
    const book = await setup.open();

    const attempt = book.placeDrop({ kind: 'pot' });
    const whileWaiting = setup.listening();
    settle({ ...setup, attempt });
    await run(Effect.result(attempt.result));

    expect(whileWaiting).toBe(1);
    expect(setup.listening()).toBe(0);
  }
);

const drain = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 10);
  });

it('keeps a committed drop saved and reports it when showing the stored trips throws', async () => {
  const broken = new Error('showing trips broke');
  const reported: unknown[] = [];
  vi.stubGlobal('reportError', (error: unknown) => {
    reported.push(error);
  });
  const shown: Trip[][] = [];
  const { open } = harness((trips) => {
    shown.push(trips.active ? [trips.active] : []);
    Effect.runSync(Effect.die(broken));
  });
  const book = await open();

  const placed = await run(book.placeDrop({ kind: 'pot' }).result);
  await drain();

  expect(placed.name).toBe('Pot 1');
  expect(await run(activeIn(book))).toEqual(placed.trip);
  expect(shown.at(-1)).toEqual([placed.trip]);
  expect(reported).toHaveLength(shown.length);
  expect(String(reported.at(-1))).toContain(broken.message);
});

it('saves nothing until 5 s after the tap, then saves without a position', async () => {
  const { state, open, advance } = harness();
  state.fix = null;
  const book = await open();

  const attempt = book.placeDrop({ kind: 'net' });
  advance(4999);
  await drain();
  expect(await run(activeIn(book))).toBeNull();

  advance(1);
  await drain();
  const saved = await run(activeIn(book));
  expect(saved?.gear).toMatchObject([{ kind: 'net', number: 1 }]);
  expect(saved?.drops).toMatchObject([
    { placedAt: T0, position: null, noPosition: 'no-fix' }
  ]);

  const placed = await run(attempt.result);
  expect(placed.name).toBe('Net 1');
});

it('stores nothing when the wait is cancelled, even if a fix arrives later', async () => {
  const { state, open, advance, report } = harness();
  state.fix = null;
  const book = await open();

  const attempt = book.placeDrop({ kind: 'pot' });
  advance(4000);
  attempt.cancel();
  const failure = await run(Effect.flip(attempt.result));
  report({ ...SEA, accuracyM: 5, at: state.now });
  advance(5000);
  const active = await run(activeIn(book));

  expect(failure._tag).toBe('DropCancelled');
  expect(attempt.phase()).toBe('settled');
  expect(active).toBeNull();
});

it('records the skipped reason when saved without a position during the wait', async () => {
  const { state, open, advance } = harness();
  state.fix = null;
  const book = await open();

  const attempt = book.placeDrop({ kind: 'pot' });
  advance(3000);
  attempt.saveWithoutPosition();
  const placed = await run(attempt.result);
  const active = await run(activeIn(book));

  expect(placed.drop.placedAt).toBe(T0);
  expect(placed.drop.position).toBeNull();
  expect(placed.drop.noPosition).toBe('skipped');
  expect(active?.drops).toEqual([placed.drop]);
});

it('records the denied reason as soon as location is denied during the wait', async () => {
  const { state, open, advance, deny } = harness();
  state.fix = null;
  const book = await open();

  const attempt = book.placeDrop({ kind: 'pot' });
  advance(2000);
  deny();
  const placed = await run(attempt.result);

  expect(placed.drop.placedAt).toBe(T0);
  expect(placed.drop.position).toBeNull();
  expect(placed.drop.noPosition).toBe('denied');
});

it('records the denied reason without waiting when location is denied, even over a fresh fix', async () => {
  const { state, open, report, deny } = harness();
  const book = await open();
  report({ ...SEA, accuracyM: 5, at: state.now });
  deny();

  const attempt = book.placeDrop({ kind: 'net' });
  const phaseAtTap = attempt.phase();
  const placed = await run(attempt.result);

  expect(phaseAtTap).toBe('saving');
  expect(placed.drop.position).toBeNull();
  expect(placed.drop.noPosition).toBe('denied');
});

it('flags a fix worse than 50 m as rough, in feet, on the drop and its gear row', async () => {
  const { state, open } = harness();
  const book = await open();

  state.fix = { ...SEA, accuracyM: 50, at: T0 };
  const exact = await place(book, 'pot');
  state.fix = { ...SEA, accuracyM: 51, at: T0 };
  const rough = await place(book, 'net');
  const rows = activeGear(rough.trip, SEA, T0, 'all').inWater;

  expect(exact.rough).toBeNull();
  expect(rough.rough).toEqual({ short: '170 ft', spoken: '170 feet' });
  expect(rough.drop.position).toEqual({ lat: 0, lon: -140, accuracyM: 51 });
  expect(rows.map((row) => [row.name, row.rough?.short ?? null])).toEqual([
    ['Pot 1', null],
    ['Net 1', '170 ft']
  ]);
});

it.each([
  [994, '990 ft', '990 feet'],
  [999, '990 ft', '990 feet'],
  [1000, '0.2 mi', '0.2 miles']
])(
  'shows a fix %i ft rough as %s, never as 1000 ft or miles below 1000 ft',
  async (feet, short, spoken) => {
    const { state, open } = harness();
    const book = await open();
    state.fix = { ...SEA, accuracyM: feet * 0.3048, at: T0 };

    const placed = await place(book, 'pot');

    expect(placed.rough).toEqual({ short, spoken });
  }
);

it('stores nothing when a save fails, and replaying its Retry saves that drop once under one number', async () => {
  const { state, open, advance, report } = harness();
  state.fix = { ...SEA, accuracyM: 7, at: T0 - 1000 };
  const book = await open();
  abortNextTransaction();

  const attempt = book.placeDrop({ kind: 'pot' });
  const failure = await run(Effect.flip(attempt.result));
  const afterFailure = await run(activeIn(book));
  assert(failure._tag === 'DropNotSaved');
  expect(failure.capture).toMatchObject({
    command: { tapAt: T0 },
    where: { noPosition: null }
  });
  advance(30_000);
  report({ lat: 0.01, lon: -140, accuracyM: 4, at: state.now });
  const first = await run(book.retryDrop(failure.capture));
  const unrelated = await place(book, 'pot');
  const net = await place(book, 'net');
  const again = await run(book.retryDrop(failure.capture));
  const concurrent = await run(
    Effect.all(
      [book.retryDrop(failure.capture), book.retryDrop(failure.capture)],
      { concurrency: 'unbounded' }
    )
  );
  const reopened = await run(activeIn(await open()));
  const next = await place(book, 'pot');

  expect(afterFailure).toBeNull();
  expect(first.name).toBe('Pot 1');
  expect(first.drop.placedAt).toBe(T0);
  expect(first.drop.position).toEqual({ lat: 0, lon: -140, accuracyM: 7 });
  expect(
    [again, ...concurrent].map((replay) => [replay.drop.id, replay.name])
  ).toEqual([
    [first.drop.id, 'Pot 1'],
    [first.drop.id, 'Pot 1'],
    [first.drop.id, 'Pot 1']
  ]);
  expect(unrelated.name).toBe('Pot 2');
  expect(reopened).toEqual(net.trip);
  expect(reopened?.drops).toEqual([first.drop, unrelated.drop, net.drop]);
  expect(reopened?.gear.map((gear) => gear.number)).toEqual([1, 2, 1]);
  expect(next.name).toBe('Pot 3');
});

it('refuses a failed capture after its trip ends even when a different trip is active', async () => {
  const { open } = harness();
  const book = await open();
  const first = await place(book, 'pot');
  abortNextTransaction();
  const failure = await flip(book.placeDrop({ kind: 'net' }).result);
  assert(failure._tag === 'DropNotSaved');
  await run(book.endTrip(first.trip.id));
  const second = await place(book, 'pot');
  const reopened = await open();
  expect((await flip(reopened.retryDrop(failure.capture)))._tag).toBe(
    'TripChanged'
  );
  expect(await run(activeIn(reopened))).toEqual(second.trip);
});

const tripDrops = (trip: Trip | null) => [
  trip?.id,
  trip?.drops.map(({ id }) => id)
];

it('replaying a saved drop’s Retry after its trip ended and another began keeps that drop only in its first trip', async () => {
  const { open } = harness();
  const book = await open();
  abortNextTransaction();
  const failure = await run(
    Effect.flip(book.placeDrop({ kind: 'pot' }).result)
  );
  assert(failure._tag === 'DropNotSaved');
  const first = await run(book.retryDrop(failure.capture));
  await run(book.endTrip(first.trip.id));
  const second = await place(book, 'net');

  const replay = await run(book.retryDrop(failure.capture));
  const { active, past } = await run((await open()).trips());

  expect([replay.trip.id, replay.drop.id]).toEqual([
    first.trip.id,
    first.drop.id
  ]);
  expect([...past, active].map(tripDrops)).toEqual([
    [first.trip.id, [first.drop.id]],
    [second.trip.id, [second.drop.id]]
  ]);
});

const prepared = (details: Parameters<typeof checkedDetails>[0]) => {
  const checked = checkedDetails(details);
  assert(Result.isSuccess(checked));
  return checked.success;
};

it('checks prepared drop details by trimming text and refusing a negative or non-numeric depth', () => {
  const refused = [-1, Number.NaN, Number.POSITIVE_INFINITY].map((depthFt) =>
    checkedDetails({ label: '', bait: '', depthFt, notes: '' })
  );

  expect(
    prepared({ label: ' red ', bait: ' squid ', depthFt: 0, notes: ' a\n' })
  ).toEqual({ label: 'red', bait: 'squid', depthFt: 0, notes: 'a' });
  expect(
    refused.map((result) => Result.isFailure(result) && result.failure._tag)
  ).toEqual(['InvalidDepth', 'InvalidDepth', 'InvalidDepth']);
});

it('stores prepared details with a new drop in the write that numbers it, and replaying its Retry saves them once under one drop and one number', async () => {
  const { open } = harness();
  const book = await open();
  const details = prepared({
    label: 'red float',
    bait: 'squid',
    depthFt: 40,
    notes: 'by the rock'
  });
  const tapped = { ...details };
  abortNextTransaction();

  const attempt = book.placeDrop({ kind: 'net', details });
  const failure = await run(Effect.flip(attempt.result));
  const afterFailure = await run(activeIn(book));
  Object.assign(details, { label: 'changed', depthFt: 1 });
  assert(failure._tag === 'DropNotSaved');
  const first = await run(book.retryDrop(failure.capture));
  const replays = await run(
    Effect.all(
      [book.retryDrop(failure.capture), book.retryDrop(failure.capture)],
      { concurrency: 'unbounded' }
    )
  );
  const reopened = await run(activeIn(await open()));

  expect(afterFailure).toBeNull();
  expect(first.name).toBe('Net 1');
  expect(first.drop).toMatchObject({ ...tapped, collectedAt: null });
  expect(replays.map((replay) => [replay.drop.id, replay.name])).toEqual([
    [first.drop.id, 'Net 1'],
    [first.drop.id, 'Net 1']
  ]);
  expect(reopened?.drops).toEqual([first.drop]);
  expect(reopened?.gear).toEqual([
    { id: first.drop.gearId, kind: 'net', number: 1 }
  ]);
  expect(reopened?.next).toEqual({ pot: 1, net: 2 });
});

type DropFields = Pick<
  Drop,
  'id' | 'gearId' | 'placedAt' | 'label' | 'bait' | 'depthFt' | 'notes'
>;

it('types a drop location as a position or a reason, never both or neither', () => {
  type Position = NonNullable<Drop['position']>;
  type NoPosition = NonNullable<Drop['noPosition']>;
  type Placed<L> = DropFields & { collectedAt: null; catch: null } & L;

  expectTypeOf<
    Placed<{ position: Position; noPosition: null }>
  >().toExtend<Drop>();
  expectTypeOf<
    Placed<{ position: null; noPosition: NoPosition }>
  >().toExtend<Drop>();
  expectTypeOf<
    Placed<{ position: Position; noPosition: NoPosition }>
  >().not.toExtend<Drop>();
  expectTypeOf<
    Placed<{ position: null; noPosition: null }>
  >().not.toExtend<Drop>();
});

it('types a catch as not recorded or both counts for both species, never a species or count alone', () => {
  type Counts = { kept: number; released: number };
  expectTypeOf<null>().toExtend<Drop['catch']>();
  expectTypeOf<{ dungeness: Counts; rock: Counts }>().toExtend<Drop['catch']>();
  expectTypeOf<Counts>().not.toExtend<Drop['catch']>();
  expectTypeOf<{ dungeness: Counts }>().not.toExtend<DropEdit['catch']>();
  expectTypeOf<{
    dungeness: { kept: number; released: null };
    rock: Counts;
  }>().not.toExtend<Drop['catch']>();
  expectTypeOf<{
    dungeness: Counts;
    rock: { kept: number };
  }>().not.toExtend<DropEdit['catch']>();
});

it('types a catch as belonging only to a collected drop', () => {
  type Pulled<C> = DropFields & { position: null; noPosition: 'skipped' } & C;

  expectTypeOf<Pulled<{ collectedAt: null; catch: null }>>().toExtend<Drop>();
  expectTypeOf<Pulled<{ collectedAt: number; catch: null }>>().toExtend<Drop>();
  expectTypeOf<
    Pulled<{ collectedAt: number; catch: Catch }>
  >().toExtend<Drop>();
  expectTypeOf<
    Pulled<{ collectedAt: null; catch: Catch }>
  >().not.toExtend<Drop>();
  expectTypeOf<
    Pulled<{
      liftId: string;
      liftedAt: number;
      collectedAt: number;
      catch: null;
    }>
  >().not.toExtend<Drop>();
});

it('fails a save on a connection that closed as not saved, and Retry saves it once on a fresh connection', async () => {
  const { open } = withoutLocation();
  const book = await open();
  closeConnectionAtNextTransaction();

  const attempt = book.placeDrop({ kind: 'pot' });
  const failure = await run(Effect.flip(attempt.result));
  assert(failure._tag === 'DropNotSaved');
  expect(failure.capture).toMatchObject({
    command: { tapAt: T0 },
    where: { position: null }
  });
  const retried = await run(book.retryDrop(failure.capture));
  const reopened = await run(activeIn(await open()));

  expect(retried.name).toBe('Pot 1');
  expect(reopened?.drops).toEqual([retried.drop]);
});

it('lets another connection delete the database, then saves the next drop on a fresh connection', async () => {
  const { idb, open } = harness();
  const book = await open();
  await place(book, 'pot');

  await request(() => idb.deleteDatabase('krab'));
  const next = await place(book, 'net');
  const reopened = await run(activeIn(await open()));

  expect(next.name).toBe('Net 1');
  expect(reopened?.drops).toEqual([next.drop]);
});

it('reports a storage error thrown while starting a save as not saved, and leaves nothing behind', async () => {
  const { open } = harness();
  const book = await open();
  const spy = vi.spyOn(IDBTransaction.prototype, 'objectStore');
  spy.mockImplementationOnce(function (this: IDBTransaction) {
    spy.mockRestore();
    return this.objectStore('a-store-that-was-never-created');
  });

  const attempt = book.placeDrop({ kind: 'pot' });
  const failure = await run(Effect.flip(attempt.result));
  const active = await run(activeIn(book));

  expect(failure._tag).toBe('DropNotSaved');
  expect(active).toBeNull();
});

it('upgrades version 1 catches without guessing species and backs up the original counts', async () => {
  const { idb, open } = harness();
  const legacy = await request(() => {
    const pending = idb.open('krab', 1);
    pending.onupgradeneeded = () => {
      pending.result.createObjectStore('trips', { keyPath: 'id' });
    };
    return pending;
  });
  legacy.close();
  const drop = {
    id: 'drop',
    gearId: 'gear',
    placedAt: T0,
    position: null,
    noPosition: 'skipped',
    label: 'red',
    bait: '',
    depthFt: null,
    notes: 'old notes',
    collectedAt: T0 + 60_000,
    catch: { kept: 2, released: 1 }
  };
  const trip = {
    id: 'old',
    startedAt: T0,
    endedAt: null,
    gear: [{ id: 'gear', kind: 'pot', number: 1 }],
    drops: [drop],
    next: { pot: 2, net: 1 }
  };
  await withStoredTrips(idb, 'readwrite', (trips) => trips.put(trip));
  const unrecorded = { ...drop, id: 'unrecorded', catch: null };
  const empty = { ...drop, id: 'empty', catch: { kept: 0, released: 0 } };
  const ended = {
    ...trip,
    id: 'past',
    endedAt: T0 + 120_000,
    drops: [unrecorded, empty]
  };
  await withStoredTrips(idb, 'readwrite', (trips) => trips.put(ended));
  const book = await open();
  const upgraded = {
    ...trip,
    drops: [{ ...drop, catch: { ...crabs(0, 0), unspecified: drop.catch } }]
  };
  const upgradedPast = {
    ...ended,
    drops: [unrecorded, { ...empty, catch: crabs(0, 0) }]
  };
  expect(await run(book.trips())).toEqual({
    active: upgraded,
    past: [upgradedPast]
  });
  await run(book.sync.enqueueAllTripsForSync());
  const { outbox } = await run(book.sync.readSyncState());
  expect(outbox.map((item) => item.trip)).toEqual([upgraded, upgradedPast]);

  const details = { ...NO_DETAILS.details, label: 'blue' };
  const recorded = { ...crabs(0, 0, 1), unspecified: drop.catch };
  await run(book.saveDrop(drop.id, { details, catch: recorded }, null));
  const next = await place(book, 'net');
  await run(book.collect(next.drop.id));
  await run(
    book.saveDrop(next.drop.id, { ...NO_DETAILS, catch: crabs(3, 0) }, null)
  );
  await run(book.endTrip(trip.id));
  const past = (await run(pastIn(await open()))).filter(
    (row) => row.id === trip.id
  );
  expect(pastTripSummaries(past)[0].catchTotal).toBe(
    '3 Dungeness kept, 1 Rock kept, 2 unspecified kept, 1 unspecified released'
  );
  expect(past[0].drops[0]).toEqual({ ...drop, ...details, catch: recorded });
});

it.each([
  [
    'both a position and a reason',
    { position: { ...SEA, accuracyM: 5 }, noPosition: 'denied' }
  ],
  [
    'a catch while its gear is in the water',
    { collectedAt: null, catch: crabs(2, 1) }
  ],
  ['both a lift and a collection', { liftId: 'lift', liftedAt: T0 + 30_000 }],
  [
    'a nonfinite lift time',
    { collectedAt: null, liftId: 'lift', liftedAt: Infinity }
  ],
  ['a lift ID without a lift', { collectedAt: null, liftId: 'lift' }],
  ['a catch with no species', { catch: { kept: 2, released: 1 } }],
  ['a catch missing Rock', { catch: { dungeness: { kept: 2, released: 1 } } }],
  [
    'a half-recorded catch',
    {
      catch: {
        dungeness: { kept: 2, released: null },
        rock: { kept: 0, released: 0 }
      }
    }
  ],
  ['a negative count', { catch: crabs(0, 0, 0, -1) }],
  ['a fractional count', { catch: crabs(0, 0, 1.5, 0) }]
])(
  'refuses a stored trip whose drop has %s, and writes nothing',
  async (_, broken) => {
    const { idb, open } = harness();
    const book = await open();
    const contradictory = {
      id: 'stored-trip',
      startedAt: T0,
      endedAt: null,
      gear: [{ id: 'stored-gear', kind: 'pot', number: 1 }],
      drops: [
        {
          id: 'stored-drop',
          gearId: 'stored-gear',
          placedAt: T0,
          position: null,
          noPosition: 'skipped',
          label: '',
          bait: '',
          depthFt: null,
          notes: '',
          collectedAt: T0 + 60_000,
          catch: null,
          ...broken
        }
      ],
      next: { pot: 2, net: 1 }
    };
    await withStoredTrips(idb, 'readwrite', (trips) =>
      trips.put(contradictory)
    );

    const read = await run(Effect.flip(activeIn(book)));
    const attempt = book.placeDrop({ kind: 'pot' });
    const failure = await run(Effect.flip(attempt.result));
    const stored = await withStoredTrips(idb, 'readonly', (trips) =>
      trips.getAll()
    );

    expect(read._tag).toBe('StorageFailed');
    expect(failure._tag).toBe('DropNotSaved');
    expect(stored).toEqual([contradictory]);
  }
);

it('records gear number, tap time and a fresh fix', async () => {
  const { state, open } = harness();
  state.fix = { ...SEA, accuracyM: 6, at: T0 - 3000 };
  const book = await open();

  const placed = await place(book, 'pot');

  expect(placed.name).toBe('Pot 1');
  expect(placed.drop.placedAt).toBe(T0);
  expect(placed.drop.position).toEqual({ lat: 0, lon: -140, accuracyM: 6 });
  expect(placed.drop.noPosition).toBeNull();
  expect(placed.trip.startedAt).toBe(T0);
});

it('numbers each kind separately and never reuses an undone or deleted number', async () => {
  const { open } = harness();
  const book = await open();

  const names = [];
  names.push((await place(book, 'pot')).name);
  const second = await place(book, 'pot');
  names.push(second.name);
  const net = await place(book, 'net');
  names.push(net.name);
  await run(book.undoDrop(second.drop.id));
  names.push((await place(book, 'pot')).name);
  await run(book.deleteDrop(net.drop.id));
  names.push((await place(book, 'net')).name);

  expect(names).toEqual(['Pot 1', 'Pot 2', 'Net 1', 'Pot 3', 'Net 2']);
});

it('uses a fix exactly 5 s old at once, but waits when the fix is older', async () => {
  const { state, open } = harness();
  const book = await open();

  state.fix = { ...SEA, accuracyM: 8, at: T0 - 5000 };
  const fresh = book.placeDrop({ kind: 'pot' });
  const freshPhase = fresh.phase();
  const placed = await run(fresh.result);
  state.fix = { ...SEA, accuracyM: 8, at: T0 - 5001 };
  const stale = book.placeDrop({ kind: 'net' });

  expect(freshPhase).toBe('saving');
  expect(placed.drop.position).toEqual({ lat: 0, lon: -140, accuracyM: 8 });
  expect(stale.phase()).toBe('acquiring');
});

it('removes the drop but keeps the trip while other drops remain', async () => {
  const { open } = harness();
  const book = await open();
  const first = await place(book, 'pot');
  const second = await place(book, 'net');

  await run(book.undoDrop(second.drop.id));
  const active = await run(activeIn(book));

  expect(active?.id).toBe(first.trip.id);
  expect(active?.drops.map((drop) => drop.id)).toEqual([first.drop.id]);
});

it('removes the trip with its only drop, so the next drop starts a new trip', async () => {
  const { open } = harness();
  const book = await open();
  const only = await place(book, 'pot');

  await run(book.undoDrop(only.drop.id));
  const afterUndo = await run(activeIn(book));
  const next = await place(book, 'pot');

  expect(afterUndo).toBeNull();
  expect(next.trip.id).not.toBe(only.trip.id);
  expect(next.name).toBe('Pot 1');
});

it('sorts by great-circle distance with bearing, compass point and distance text', async () => {
  const { state, open } = harness();
  const book = await open();
  await dropAt(book, state, 'pot', { north: 0.001, east: -0.00005 });
  await dropAt(book, state, 'pot', { north: 0, east: 0.0002 });
  await dropAt(book, state, 'net', { north: -0.02, east: 0 });
  await dropAt(book, state, 'pot', { north: 0.001, east: 0.001 });
  await dropAt(book, state, 'net', { north: -0.0004, east: -0.001 });
  const last = await dropAt(book, state, 'net', null);

  const rows = activeGear(last.trip, SEA, state.now, 'all').inWater;

  expect(
    rows.map((row) => [
      row.name,
      row.direction?.distance,
      row.direction?.distanceSpoken,
      row.direction?.point
    ])
  ).toEqual([
    ['Pot 2', '73 ft', '73 feet', 'east'],
    ['Pot 1', '370 ft', '370 feet', 'north'],
    ['Net 2', '390 ft', '390 feet', 'west-south-west'],
    ['Pot 3', '520 ft', '520 feet', 'north-east'],
    ['Net 1', '1.4 mi', '1.4 miles', 'south'],
    ['Net 3', undefined, undefined, undefined]
  ]);
  const bearings = rows.map((row) => row.direction?.bearingDeg ?? -1);
  expect(bearings[0]).toBeCloseTo(90, 3);
  expect(bearings[1]).toBeCloseTo(357.1, 1);
  expect(bearings[2]).toBeCloseTo(248.2, 1);
  expect(bearings[3]).toBeCloseTo(45, 3);
  expect(bearings[4]).toBeCloseTo(180, 3);
  expect(rows[2]?.direction?.feet).toBeCloseTo(392.9, 1);
});

it('with no reported uncertainty, marks gear under 0.5 ft away as at gear with no bearing', async () => {
  const { state, open } = harness();
  const book = await open();
  await dropAt(book, state, 'pot', { north: 0, east: 0, accuracyM: 0 });
  await dropAt(book, state, 'pot', { north: 0.000001, east: 0, accuracyM: 0 });
  const last = await dropAt(book, state, 'net', {
    north: 0.000002,
    east: 0,
    accuracyM: 0
  });

  const rows = activeGear(last.trip, SEA, state.now, 'all').inWater;

  expect(rows[0]?.direction).toMatchObject({
    proximity: 'At gear',
    bearingDeg: null
  });
  expect(rows[1]?.direction).toMatchObject({
    proximity: 'At gear',
    bearingDeg: null
  });
  expect(rows[1]?.direction?.feet).toBeLessThan(0.5);
  expect(rows[2]?.direction?.feet).toBeGreaterThanOrEqual(0.5);
  expect(rows[2]?.direction).toMatchObject({
    distanceSpoken: '1 foot',
    distance: '1 ft',
    point: 'north'
  });
  expect(rows[2]?.direction?.bearingDeg).toBeCloseTo(0, 3);
});

it('withholds bearings while the two position accuracy circles overlap', async () => {
  const { open } = harness();
  const book = await open();
  const { trip } = await place(book, 'pot');
  const at = (lat: number, accuracyM: number) =>
    activeGear(trip, { ...SEA, lat, accuracyM }, T0, 'all').nearest?.direction;

  expect(at(0, 8)).toMatchObject({
    proximity: 'Within accuracy',
    bearingDeg: null
  });
  for (const lat of [-0.000072, 0.000072]) {
    expect(at(lat, 4)).toMatchObject({
      proximity: 'Within accuracy',
      distance: '26 ft',
      distanceSpoken: '26 feet',
      bearingDeg: null,
      point: null,
      pointShort: null
    });
  }
  expect(at(0.000072, 2)).toMatchObject({ distance: '26 ft', point: 'south' });
});

it('finds the nearest gear in the water with a position, skipping a closer collected drop even once its gear is dropped again, or none without my position', async () => {
  const { state, open } = harness();
  const book = await open();
  const pulled = await dropAt(book, state, 'pot', { north: 0.0001, east: 0 });
  await dropAt(book, state, 'pot', { north: 0.0005, east: 0 });
  await dropAt(book, state, 'net', null);
  await dropAt(book, state, 'net', { north: 0, east: 0.0003 });
  await run(book.collect(pulled.drop.id));
  state.fix = {
    lat: SEA.lat + 0.002,
    lon: SEA.lon,
    accuracyM: 5,
    at: state.now
  };
  const { trip } = await dropAgain(book, pulled.drop.id);

  const nearest = activeGear(trip, SEA, state.now, 'all').nearest;

  expect(nearest?.name).toBe('Net 2');
  expect(nearest?.direction?.feet).toBeCloseTo(109.44, 1);
  expect(nearest?.direction?.bearingDeg).toBeCloseTo(90, 3);
  expect(activeGear(trip, null, state.now, 'all').nearest).toBeNull();
});

it('has no nearest gear when no gear in the water has a position', async () => {
  const { state, open } = harness();
  const book = await open();
  const last = await dropAt(book, state, 'pot', null);

  expect(activeGear(last.trip, SEA, state.now, 'all').nearest).toBeNull();
});

it('formats time in the water as minutes, hours and days', async () => {
  const { state, open } = harness();
  const book = await open();
  const query = T0 + 27 * 60 * 60_000;
  state.denied = true;
  await place(book, 'pot');
  state.now = query - (2 * 60 + 20) * 60_000;
  await place(book, 'pot');
  state.now = query - 45 * 60_000 - 30_000;
  const last = await place(book, 'pot');

  const rows = activeGear(last.trip, null, query, 'all').inWater;

  expect(
    rows.map((row) => [row.name, row.timeInWater.short, row.timeInWater.spoken])
  ).toEqual([
    ['Pot 1', '1 d 3 h', '1 day 3 hours'],
    ['Pot 2', '2 h 20 min', '2 hours 20 minutes'],
    ['Pot 3', '45 min', '45 minutes']
  ]);
});

it('saves trimmed details and rejects a negative or non-numeric depth', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const placed = await place(book, 'pot');

  await run(
    book.saveDrop(
      placed.drop.id,
      {
        details: {
          label: '  red float ',
          bait: 'chicken',
          depthFt: 12.5,
          notes: ' by the buoy\n'
        },
        catch: null
      },
      null
    )
  );
  const rejected = await Promise.all(
    [-1, Number.NaN, Number.POSITIVE_INFINITY].map((depthFt) =>
      Effect.runPromise(
        Effect.flip(
          book.saveDrop(
            placed.drop.id,
            {
              details: { label: 'x', bait: 'x', depthFt, notes: 'x' },
              catch: null
            },
            null
          )
        )
      )
    )
  );
  const stored = (await run(activeIn(book)))?.drops[0];

  expect(rejected.map((failure) => failure._tag)).toEqual([
    'InvalidDepth',
    'InvalidDepth',
    'InvalidDepth'
  ]);
  expect(stored).toMatchObject({
    label: 'red float',
    bait: 'chicken',
    depthFt: 12.5,
    notes: 'by the buoy'
  });
});

const NO_DETAILS: DropEdit = {
  details: { label: '', bait: '', depthFt: null, notes: '' },
  catch: null
};

it('changes kind to the next number of the new kind and never reuses the old one', async () => {
  const { open } = withoutLocation();
  const book = await open();
  await place(book, 'pot');
  const pot2 = await place(book, 'pot');
  await place(book, 'net');

  const names = [];
  names.push((await run(book.saveDrop(pot2.drop.id, NO_DETAILS, 'net'))).name);
  names.push((await place(book, 'pot')).name);
  names.push((await place(book, 'net')).name);
  names.push((await run(book.saveDrop(pot2.drop.id, NO_DETAILS, 'pot'))).name);

  expect(names).toEqual(['Net 2', 'Pot 3', 'Net 3', 'Pot 4']);
});

it('a Save whose kind is locked because the gear was dropped again stores none of its details, while one keeping the same kind stores them', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const first = await place(book, 'pot');
  await run(book.collect(first.drop.id));
  const second = await dropAgain(book, first.drop.id);
  const details = { label: 'red float', bait: 'squid', depthFt: 18, notes: '' };
  const edits: [string, DropEdit][] = [
    [first.drop.id, { details, catch: crabs(2, 0, 1, 3) }],
    [second.drop.id, { details, catch: null }]
  ];

  const refusals = await Promise.all(
    edits.map(([dropId, edit]) =>
      Effect.runPromise(Effect.flip(book.saveDrop(dropId, edit, 'net')))
    )
  );
  const refused = await run(activeIn(book));
  for (const [dropId, edit] of edits) {
    await run(book.saveDrop(dropId, edit, 'pot'));
  }
  const saved = await run(activeIn(book));

  expect(refusals.map((failure) => failure._tag)).toEqual([
    'KindLocked',
    'KindLocked'
  ]);
  expect(refused).toEqual(second.trip);
  expect(saved?.gear).toEqual(second.trip.gear);
  expect(saved?.drops).toMatchObject([
    { id: first.drop.id, ...details, catch: crabs(2, 0, 1, 3) },
    { id: second.drop.id, ...details, catch: null }
  ]);
});

it('restores a deleted drop exactly once, in its original list position', async () => {
  const { open, advance } = withoutLocation();
  const book = await open();
  const first = await place(book, 'pot');
  advance(60_000);
  const middle = await place(book, 'net');
  advance(60_000);
  await place(book, 'pot');
  const details = { label: 'blue', bait: 'squid', depthFt: 30, notes: '' };
  const { trip: before } = await run(
    book.saveDrop(middle.drop.id, { details, catch: null }, null)
  );

  const deleted = await run(book.deleteDrop(middle.drop.id));
  const during = await run(activeIn(book));
  const restored = await run(book.restoreDrop(deleted.deletion));
  await run(book.restoreDrop(deleted.deletion));

  expect(deleted.name).toBe('Net 1');
  expect(during?.drops.map((drop) => drop.id)).toEqual([
    first.drop.id,
    before.drops[2]?.id
  ]);
  expect(during?.gear.map((gear) => gear.kind)).toEqual(['pot', 'pot']);
  expect(restored.name).toBe('Net 1');
  expect(await run(activeIn(book))).toEqual(before);
});

it('removes the trip with its only drop, and restoring brings back the same trip', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const pot1 = await place(book, 'pot');
  const pot2 = await place(book, 'pot');

  const second = await run(book.deleteDrop(pot2.drop.id));
  const only = await run(book.deleteDrop(pot1.drop.id));
  const emptied = await run(activeIn(book));
  await run(book.restoreDrop(only.deletion));
  await run(book.restoreDrop(second.deletion));
  const next = await place(book, 'pot');

  expect(only.trip).toBeNull();
  expect(emptied).toBeNull();
  expect(next.trip.id).toBe(pot2.trip.id);
  expect(next.trip.drops.slice(0, 2)).toEqual(pot2.trip.drops);
  expect(next.name).toBe('Pot 3');
});

it('refuses to restore an emptied active trip after another trip has started', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const only = await place(book, 'pot');
  const deleted = await run(book.deleteDrop(only.drop.id));
  const started = await place(book, 'net');

  const refusal = await Effect.runPromise(
    Effect.flip(book.restoreDrop(deleted.deletion))
  );

  expect(refusal._tag).toBe('AnotherTripActive');
  expect(await run(activeIn(book))).toEqual(started.trip);
});

it('restores a drop among its gear by drop time after the drop before it was deleted too, so Drop again stays on the latest', async () => {
  const { open, advance } = withoutLocation();
  const book = await open();
  const a = await place(book, 'pot');
  await run(book.collect(a.drop.id));
  advance(60_000);
  const b = await dropAgain(book, a.drop.id);
  await run(book.collect(b.drop.id));
  advance(60_000);
  const c = await dropAgain(book, b.drop.id);
  await run(book.collect(c.drop.id));

  const deletedB = await run(book.deleteDrop(b.drop.id));
  await run(book.deleteDrop(a.drop.id));
  const { trip } = await run(book.restoreDrop(deletedB.deletion));
  const fromB = await run(
    Effect.flip(book.placeDrop({ again: b.drop.id }).result)
  );

  expect(trip.drops.map((drop) => drop.id)).toEqual([b.drop.id, c.drop.id]);
  expect(trip.drops.map((drop) => canDropAgain(trip, drop))).toEqual([
    false,
    true
  ]);
  expect(fromB._tag).toBe('CannotDropAgain');
  expect((await dropAgain(book, c.drop.id)).name).toBe('Pot 1');
});

it('restores deleted gear among the other gear by the time it was first dropped', async () => {
  const { open, advance } = withoutLocation();
  const book = await open();
  const pot = await place(book, 'pot');
  advance(60_000);
  const net = await place(book, 'net');
  advance(60_000);
  await place(book, 'pot');

  const deletedNet = await run(book.deleteDrop(net.drop.id));
  await run(book.deleteDrop(pot.drop.id));
  const { trip } = await run(book.restoreDrop(deletedNet.deletion));

  expect(trip.gear.map(gearName)).toEqual(['Net 1', 'Pot 2']);
});

const fixAt = (setup: Harness, north: number) => {
  setup.report({
    lat: SEA.lat + north,
    lon: SEA.lon,
    accuracyM: 7,
    at: setup.state.now
  });
};

it('moves gear in the water to a fresh fix after the other drops, keeping its earlier time and position, and Undo puts it back exactly once', async () => {
  const setup = harness();
  const book = await setup.open();
  const pot = await place(book, 'pot');
  setup.advance(60_000);
  fixAt(setup, -0.001);
  const net = await place(book, 'net');
  const before = await run(activeIn(book));
  setup.advance(60_000);
  fixAt(setup, 0.001);

  const moved = await run(book.moveDrop(pot.drop.id));
  const after = await run(activeIn(book));
  const back = await run(book.undoMove(moved.move));
  const again = await run(Effect.flip(book.undoMove(moved.move)));

  expect(moved.name).toBe('Pot 1');
  expect(after?.drops.map((drop) => drop.id)).toEqual([
    net.drop.id,
    pot.drop.id
  ]);
  expect(after?.drops[1]).toMatchObject({
    placedAt: T0 + 120_000,
    position: { lat: 0.001, lon: SEA.lon, accuracyM: 7 },
    noPosition: null,
    moves: [
      {
        placedAt: T0,
        position: { ...SEA, accuracyM: 5 },
        noPosition: null
      }
    ]
  });
  expect(after?.gear).toEqual(before?.gear);
  expect(back.name).toBe('Pot 1');
  expect(again._tag).toBe('MovedSince');
  expect(await run(activeIn(book))).toEqual(before);
});

it('keeps a drop saved without a position as an earlier placement when it moves to a fix', async () => {
  const setup = withoutLocation();
  const book = await setup.open();
  const pot = await place(book, 'pot');
  setup.state.denied = false;
  setup.advance(60_000);
  fixAt(setup, 0.002);

  const moved = await run(book.moveDrop(pot.drop.id));

  expect(moved.trip.drops).toMatchObject([
    {
      placedAt: T0 + 60_000,
      position: { lat: 0.002 },
      moves: [{ placedAt: T0, position: null, noPosition: 'denied' }]
    }
  ]);
});

it.each<[string, 'denied' | 'finding', (setup: Harness) => void]>([
  [
    'a fix just over 5 s old',
    'finding',
    (setup) => {
      setup.report({ ...SEA, lat: 0.003, accuracyM: 5, at: setup.state.now });
      setup.advance(5001);
    }
  ],
  [
    'denied location, even over a fresh fix',
    'denied',
    (setup) => {
      setup.report({ ...SEA, lat: 0.003, accuracyM: 5, at: setup.state.now });
      setup.deny();
    }
  ]
])(
  'refuses to move on %s and keeps the earlier time and position',
  async (_, reason, lose) => {
    const setup = harness();
    const book = await setup.open();
    const pot = await place(book, 'pot');
    const before = await run(activeIn(book));
    setup.advance(60_000);
    lose(setup);

    const refusal = await run(Effect.flip(book.moveDrop(pot.drop.id)));

    expect(refusal).toMatchObject({ _tag: 'NoFreshFix', reason });
    expect(await run(activeIn(book))).toEqual(before);
  }
);

it('undoes only the latest move, refuses an Undo once the gear moved again or was collected, and never moves collected gear', async () => {
  const setup = harness();
  const book = await setup.open();
  const pot = await place(book, 'pot');
  setup.advance(60_000);
  fixAt(setup, 0.001);
  const first = await run(book.moveDrop(pot.drop.id));
  const afterFirst = await run(activeIn(book));
  setup.advance(60_000);
  fixAt(setup, 0.002);
  const second = await run(book.moveDrop(pot.drop.id));

  const stale = await run(Effect.flip(book.undoMove(first.move)));
  await run(book.undoMove(second.move));
  const undone = await run(activeIn(book));
  await run(book.collect(pot.drop.id));
  const collected = await run(activeIn(book));
  const afterCollect = await run(Effect.flip(book.undoMove(first.move)));
  const moveCollected = await run(Effect.flip(book.moveDrop(pot.drop.id)));

  expect(stale._tag).toBe('MovedSince');
  expect(undone).toEqual(afterFirst);
  expect(afterCollect._tag).toBe('MovedSince');
  expect(moveCollected._tag).toBe('NotInWater');
  expect(await run(activeIn(book))).toEqual(collected);
});

it('restores deleted moved gear among the other gear by the time it was first dropped, and its drop by the time it was moved', async () => {
  const setup = harness();
  const book = await setup.open();
  const pot = await place(book, 'pot');
  setup.advance(60_000);
  fixAt(setup, -0.001);
  const net = await place(book, 'net');
  setup.advance(60_000);
  fixAt(setup, 0.001);
  await run(book.moveDrop(pot.drop.id));

  const deleted = await run(book.deleteDrop(pot.drop.id));
  const { trip } = await run(book.restoreDrop(deleted.deletion));

  expect(trip.gear.map(gearName)).toEqual(['Pot 1', 'Net 1']);
  expect(trip.drops.map((drop) => drop.id)).toEqual([net.drop.id, pot.drop.id]);
});

type Restoring = { book: TripBook; advance: (ms: number) => void };

it.each<[string, (setup: Restoring) => Promise<Deletion>]>([
  [
    'its lift overlaps a later placement of the same name',
    async ({ book, advance }) => {
      const earlier = await coded(book, 'Red');
      advance(60_000);
      const overlapping = await coded(book, 'Blue');
      advance(60_000);
      await run(book.lift(earlier.drop.id));
      expect(
        (await flip(book.reassign(overlapping.drop.id, 'Red', null)))._tag
      ).toBe('DroppedAgain');
      const { deletion } = await run(book.deleteDrop(earlier.drop.id));
      await run(book.reassign(overlapping.drop.id, 'Red', null));
      return deletion;
    }
  ],
  [
    'its gear has been dropped again since',
    async ({ book, advance }) => {
      const first = await place(book, 'pot');
      await run(book.collect(first.drop.id));
      advance(60_000);
      const deleted = await dropAgain(book, first.drop.id);
      const { deletion } = await run(book.deleteDrop(deleted.drop.id));
      advance(60_000);
      await dropAgain(book, first.drop.id);
      return deletion;
    }
  ],
  [
    'a later drop of its gear has been collected',
    async ({ book, advance }) => {
      const first = await place(book, 'pot');
      await run(book.collect(first.drop.id));
      advance(60_000);
      const deleted = await dropAgain(book, first.drop.id);
      const { deletion } = await run(book.deleteDrop(deleted.drop.id));
      advance(60_000);
      const later = await dropAgain(book, first.drop.id);
      await run(book.collect(later.drop.id));
      return deletion;
    }
  ],
  [
    'a net with the same name was dropped and collected later',
    async ({ book, advance }) => {
      await place(book, 'pot');
      const pot = await coded(book, 'Red');
      const { deletion } = await run(book.deleteDrop(pot.drop.id));
      advance(60_000);
      const net = await run(
        book.placeDrop({ kind: 'net', code: ' red ' }).result
      );
      await run(book.collect(net.drop.id));
      return deletion;
    }
  ],
  [
    'an earlier drop of its gear is back in the water',
    async ({ book, advance }) => {
      const first = await place(book, 'pot');
      await run(book.collect(first.drop.id));
      advance(60_000);
      const deleted = await dropAgain(book, first.drop.id);
      await run(book.collect(deleted.drop.id));
      const { deletion } = await run(book.deleteDrop(deleted.drop.id));
      await run(book.undoCollect(first.drop.id));
      return deletion;
    }
  ]
])(
  'refuses to restore a drop when %s, so its gear is never in the water twice',
  async (_, arrange) => {
    const { open, advance } = withoutLocation();
    const book = await open();
    const deletion = await arrange({ book, advance });
    const before = await run(activeIn(book));

    const refusal = await run(Effect.flip(book.restoreDrop(deletion)));

    expect(refusal._tag).toBe('DroppedAgain');
    expect(await run(activeIn(book))).toEqual(before);
  }
);

it('refuses Drop again and Undo collect on gear a stored trip already has in the water, and writes nothing', async () => {
  const { idb, open } = withoutLocation();
  const book = await open();
  const stored = (
    id: string,
    placedAt: number,
    collectedAt: number | null
  ) => ({
    id,
    gearId: 'stored-gear',
    placedAt,
    position: null,
    noPosition: 'skipped',
    label: '',
    bait: '',
    depthFt: null,
    notes: '',
    collectedAt,
    catch: null
  });
  await withStoredTrips(idb, 'readwrite', (trips) =>
    trips.put({
      id: 'stored-trip',
      startedAt: T0,
      endedAt: null,
      gear: [{ id: 'stored-gear', kind: 'pot', number: 1 }],
      drops: [
        stored('still-in', T0, null),
        stored('collected-later', T0 + 60_000, T0 + 120_000)
      ],
      next: { pot: 2, net: 1 }
    })
  );
  const before = await run(activeIn(book));
  assert(before);
  const later = before.drops[1];

  const again = await run(
    Effect.flip(book.placeDrop({ again: 'collected-later' }).result)
  );
  const undo = await run(Effect.flip(book.undoCollect('collected-later')));

  expect([canDropAgain(before, later), canUndoCollect(before, later)]).toEqual([
    false,
    false
  ]);
  expect([again._tag, undo._tag]).toEqual(['CannotDropAgain', 'DroppedAgain']);
  expect(await run(activeIn(book))).toEqual(before);
});

it('collects at the tap time once, and undo collect puts it back with no catch', async () => {
  const { state, open, advance } = withoutLocation();
  const book = await open();
  const pot = await place(book, 'pot');
  await place(book, 'net');

  advance(90 * 60_000);
  const collected = await run(book.collect(pot.drop.id));
  advance(5000);
  const again = await run(book.collect(pot.drop.id));
  await run(
    book.saveDrop(
      pot.drop.id,
      {
        details: { label: '', bait: '', depthFt: null, notes: '' },
        catch: crabs(3, 1)
      },
      null
    )
  );
  const undone = await run(book.undoCollect(pot.drop.id));
  const undoneAgain = await run(book.undoCollect(pot.drop.id));
  const stored = (await run(activeIn(book)))?.drops[0];

  expect([collected.name, collected.changed, again.changed]).toEqual([
    'Pot 1',
    true,
    false
  ]);
  expect(again.trip.drops[0]?.collectedAt).toBe(T0 + 90 * 60_000);
  expect(
    activeGear(again.trip, null, state.now, 'all').inWater.map(
      (row) => row.name
    )
  ).toEqual(['Net 1']);
  expect([undone.changed, undoneAgain.changed]).toEqual([true, false]);
  expect(stored).toMatchObject({ collectedAt: null, catch: null });
  expect(
    activeGear(undone.trip, null, state.now, 'all').inWater.map(
      (row) => row.name
    )
  ).toEqual(['Pot 1', 'Net 1']);
});

it('reports from each committed write whether a Save recorded a catch and whether Undo collect cleared one, even when a Save commits just before', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const pot = await place(book, 'pot');
  const net = await place(book, 'net');
  const details = { label: '', bait: '', depthFt: null, notes: '' };
  await run(book.collect(pot.drop.id));
  await run(book.collect(net.drop.id));

  const counted = await run(
    book.saveDrop(pot.drop.id, { details, catch: crabs(0, 0) }, null)
  );
  const skipped = await run(
    book.saveDrop(net.drop.id, { details, catch: null }, null)
  );
  const plainUndo = await run(book.undoCollect(net.drop.id));
  const inWaterSave = await run(
    book.saveDrop(net.drop.id, { details, catch: null }, null)
  );
  const unchangedUndo = await run(book.undoCollect(net.drop.id));
  await run(book.collect(net.drop.id));
  const [racingSave, racingUndo] = await Promise.all([
    run(book.saveDrop(net.drop.id, { details, catch: crabs(2, 1) }, null)),
    run(book.undoCollect(net.drop.id))
  ]);
  const clearedUndo = await run(book.undoCollect(pot.drop.id));

  expect(
    [counted, skipped, inWaterSave, racingSave].map(
      (saved) => saved.catchRecorded
    )
  ).toEqual([true, false, false, true]);
  expect(plainUndo).toMatchObject({ changed: true, catchCleared: false });
  expect(unchangedUndo.changed).toBe(false);
  expect(unchangedUndo).not.toHaveProperty('catchCleared');
  expect(racingUndo).toMatchObject({ changed: true, catchCleared: true });
  expect(clearedUndo).toMatchObject({ changed: true, catchCleared: true });
  expect((await run(activeIn(book)))?.drops).toMatchObject([
    { collectedAt: null, catch: null },
    { collectedAt: null, catch: null }
  ]);
});

it('records nothing caught as all counts 0, apart from not recorded, and only whole counts from 0 up', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const recorded = await place(book, 'pot');
  const skipped = await place(book, 'pot');
  const inWater = await place(book, 'net');
  await run(book.collect(recorded.drop.id));
  await run(book.collect(skipped.drop.id));
  const details = { label: 'red', bait: '', depthFt: null, notes: '' };
  const edit = (counts: Catch) =>
    Effect.runPromise(
      Effect.flip(
        book.saveDrop(
          recorded.drop.id,
          {
            details,
            catch: counts
          },
          null
        )
      )
    );

  await run(
    book.saveDrop(
      recorded.drop.id,
      {
        details,
        catch: crabs(0, 0)
      },
      null
    )
  );
  await run(book.saveDrop(skipped.drop.id, { details, catch: null }, null));
  const refusals = await Promise.all([
    edit(crabs(-1, 0)),
    edit(crabs(0, 1.5)),
    edit(crabs(0, 0, Number.NaN, 0)),
    edit(crabs(2, 0, 0, Number.POSITIVE_INFINITY))
  ]);
  const inWaterRefusal = await Effect.runPromise(
    Effect.flip(
      book.saveDrop(
        inWater.drop.id,
        {
          details,
          catch: crabs(1, 0)
        },
        null
      )
    )
  );
  const drops = (await run(activeIn(book)))?.drops;

  expect(refusals.map((failure) => failure._tag)).toEqual([
    'InvalidCatch',
    'InvalidCatch',
    'InvalidCatch',
    'InvalidCatch'
  ]);
  expect(inWaterRefusal._tag).toBe('NotCollected');
  expect(drops?.map((drop) => [drop.label, drop.catch])).toEqual([
    ['red', crabs(0, 0)],
    ['red', null],
    ['', null]
  ]);
});

it('drops the same gear again from its latest collected drop with its number, label, bait and depth', async () => {
  const { open, advance } = withoutLocation();
  const book = await open();
  const pot = await place(book, 'pot');
  const net = await place(book, 'net');
  await run(book.collect(pot.drop.id));
  await run(
    book.saveDrop(
      pot.drop.id,
      {
        details: {
          label: 'red float',
          bait: 'squid',
          depthFt: 18,
          notes: 'ledge'
        },
        catch: crabs(2, 0)
      },
      null
    )
  );
  const collected = await run(activeIn(book));
  const offeredWhenCollected = collected?.drops.map((drop) =>
    canDropAgain(collected, drop)
  );

  advance(10 * 60_000);
  const again = await dropAgain(book, pot.drop.id);
  const fromOlder = await Effect.runPromise(
    Effect.flip(book.placeDrop({ again: pot.drop.id }).result)
  );
  const fromInWater = await Effect.runPromise(
    Effect.flip(book.placeDrop({ again: net.drop.id }).result)
  );
  const next = await place(book, 'pot');
  const trip = next.trip;

  expect(again.name).toBe('Pot 1');
  expect(again.drop).toEqual({
    id: again.drop.id,
    gearId: pot.drop.gearId,
    placedAt: T0 + 10 * 60_000,
    position: null,
    noPosition: 'denied',
    label: 'red float',
    bait: 'squid',
    depthFt: 18,
    notes: '',
    collectedAt: null,
    catch: null
  });
  expect(again.drop.id).not.toBe(pot.drop.id);
  expect([fromOlder._tag, fromInWater._tag]).toEqual([
    'CannotDropAgain',
    'CannotDropAgain'
  ]);
  expect(next.name).toBe('Pot 2');
  expect(trip.gear).toHaveLength(3);
  expect(trip.drops.map((drop) => canDropAgain(trip, drop))).toEqual([
    false,
    false,
    false,
    false
  ]);
  expect(offeredWhenCollected).toEqual([true, false]);
});

it('offers drop again and undo collect only on the latest drop of the gear once it is collected', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const first = await place(book, 'net');
  await run(book.collect(first.drop.id));
  const second = await dropAgain(book, first.drop.id);
  const collected = await run(book.collect(second.drop.id));

  const offered = collected.trip.drops.map((drop) => [
    canDropAgain(collected.trip, drop),
    canUndoCollect(collected.trip, drop)
  ]);
  const undoOlder = await Effect.runPromise(
    Effect.flip(book.undoCollect(first.drop.id))
  );

  expect(offered).toEqual([
    [false, false],
    [true, true]
  ]);
  expect(undoOlder._tag).toBe('DroppedAgain');
});

it('retries a failed drop again into exactly one new drop of the same gear', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const first = await place(book, 'pot');
  await run(book.collect(first.drop.id));
  abortNextTransaction();

  const attempt = book.placeDrop({ again: first.drop.id });
  const failure = await run(Effect.flip(attempt.result));
  const retries =
    failure._tag === 'DropNotSaved'
      ? await Promise.all([
          run(book.retryDrop(failure.capture)),
          run(book.retryDrop(failure.capture))
        ])
      : [];
  const active = await run(activeIn(book));

  expect(failure._tag).toBe('DropNotSaved');
  expect(retries.map((placed) => placed.name)).toEqual(['Pot 1', 'Pot 1']);
  expect(retries[1]?.drop).toEqual(retries[0]?.drop);
  expect(active?.drops.map((drop) => drop.gearId)).toEqual([
    first.drop.gearId,
    first.drop.gearId
  ]);
  expect(active?.drops[1]).toEqual(retries[0]?.drop);
});

it('counts gear in the water and collected drops from the records, newest collected first', async () => {
  const { open, advance } = withoutLocation();
  const book = await open();
  const nothing = { label: '', bait: '', depthFt: null, notes: '' };
  await place(book, 'pot');
  const pot2 = await place(book, 'pot');
  const net1 = await place(book, 'net');
  const net2 = await place(book, 'net');
  const undone = await place(book, 'pot');
  await run(book.undoDrop(undone.drop.id));
  const deleted = await place(book, 'pot');
  await run(book.collect(deleted.drop.id));
  await run(book.deleteDrop(deleted.drop.id));
  const single = activeGear(net2.trip, null, T0, 'all').counts;
  advance(60_000);
  await run(book.collect(pot2.drop.id));
  await run(
    book.saveDrop(
      pot2.drop.id,
      {
        details: nothing,
        catch: crabs(0, 0)
      },
      null
    )
  );
  advance(60_000);
  await run(book.collect(net1.drop.id));
  await run(
    book.saveDrop(
      net1.drop.id,
      {
        details: nothing,
        catch: crabs(4, 1, 0, 2)
      },
      null
    )
  );
  await dropAgain(book, net1.drop.id);
  advance(60_000);
  const last = await run(book.collect(net2.drop.id));

  expect(single).toEqual({
    inWater: '4 in the water',
    collected: 'Nothing collected'
  });
  expect(activeGear(last.trip, null, T0, 'all').counts).toEqual({
    inWater: '2 in the water',
    collected: '3 collected'
  });
  expect(
    activeGear(last.trip, null, T0, 'all').collected.map((row) => [
      row.name,
      row.catchText
    ])
  ).toEqual([
    ['Net 2', 'Catch not recorded'],
    ['Net 1', '4 Dungeness kept, 1 Dungeness released, 2 Rock released'],
    ['Pot 2', 'Nothing caught']
  ]);
});

const nameOf = (trip: Trip, drop: Drop) => {
  const gear = trip.gear.find((item) => item.id === drop.gearId);
  return gear ? gearName(gear) : null;
};

const placeAt = async (
  book: TripBook,
  state: Harness['state'],
  localTime: string
) => {
  state.now = Date.parse(localTime);
  return place(book, 'pot');
};

it('gives a drop the local calendar date it was placed, so a drop just after local midnight starts Day 2', async () => {
  const { state, open } = withoutLocation();
  const book = await open();

  await placeAt(book, state, '2026-06-01T20:00:00-04:00');
  const lateEvening = await placeAt(book, state, '2026-06-01T23:50:00-04:00');
  const oneDay = lateEvening.trip;
  const afterMidnight = await placeAt(book, state, '2026-06-02T00:30:00-04:00');
  const { trip } = afterMidnight;

  expect(activeGear(oneDay, null, T0, 'all').multiDay).toBe(false);
  expect(dayOf(oneDay, lateEvening.drop)).toBeNull();
  expect(activeGear(trip, null, T0, 'all').multiDay).toBe(true);
  expect(dayOf(trip, lateEvening.drop)).toEqual({ number: 1, text: 'Day 1' });
  expect(dayOf(trip, afterMidnight.drop)).toEqual({
    number: 2,
    text: 'Day 2'
  });
});

it.each([
  {
    change: 'clocks go forward',
    startedAt: '2026-03-07T09:00:00-05:00',
    placedAt: '2026-03-09T00:30:00-04:00',
    day: 3
  },
  {
    change: 'clocks go back',
    startedAt: '2026-10-31T00:30:00-04:00',
    placedAt: '2026-11-01T23:30:00-05:00',
    day: 2
  }
])(
  'counts calendar dates, not 24-hour spans, across the night the $change',
  async ({ startedAt, placedAt, day }) => {
    const { state, open } = withoutLocation();
    const book = await open();

    await placeAt(book, state, startedAt);
    const later = await placeAt(book, state, placedAt);

    expect(dayOf(later.trip, later.drop)?.number).toBe(day);
  }
);

it('numbers days from the date the trip started, keeping a gap day and a deleted first day, and a trip back to one date through Undo is one-day again', async () => {
  const { state, open } = withoutLocation();
  const book = await open();

  const first = await placeAt(book, state, '2026-07-10T06:00:00-04:00');
  const dayThree = await placeAt(book, state, '2026-07-12T07:00:00-04:00');
  const gap = dayThree.trip;
  const dayFour = await placeAt(book, state, '2026-07-13T05:00:00-04:00');
  const deleted = await run(book.deleteDrop(first.drop.id));
  const withoutFirst = deleted.trip;
  const undoneTo = await run(book.undoDrop(dayFour.drop.id));

  expect(dayOf(gap, first.drop)?.text).toBe('Day 1');
  expect(dayOf(gap, dayThree.drop)?.text).toBe('Day 3');
  assert(withoutFirst);
  expect(dayOf(withoutFirst, dayThree.drop)?.text).toBe('Day 3');
  expect(dayOf(withoutFirst, dayFour.drop)?.text).toBe('Day 4');
  assert(undoneTo);
  expect(activeGear(undoneTo, null, T0, 'all').multiDay).toBe(false);
  expect(dayOf(undoneTo, dayThree.drop)).toBeNull();
});

it('gear rows and collected rows carry the day of their drop on a multi-day trip', async () => {
  const { state, open } = withoutLocation();
  const book = await open();

  const pot1 = await placeAt(book, state, '2026-08-20T18:00:00-04:00');
  await placeAt(book, state, '2026-08-21T08:00:00-04:00');
  await placeAt(book, state, '2026-08-21T09:00:00-04:00');
  const { trip } = await run(book.collect(pot1.drop.id));
  const at = state.now;

  expect(
    activeGear(trip, null, at, 'all').inWater.map((row) => [
      row.name,
      row.day?.text
    ])
  ).toEqual([
    ['Pot 2', 'Day 2'],
    ['Pot 3', 'Day 2']
  ]);
  expect(
    activeGear(trip, null, T0, 'all').collected.map((row) => [
      row.name,
      row.day?.text
    ])
  ).toEqual([['Pot 1', 'Day 1']]);
});

it('groups rows by day, oldest day first, keeping the order they came in within a day', async () => {
  const { state, open } = withoutLocation();
  const book = await open();

  const pot1 = await placeAt(book, state, '2026-08-20T18:00:00-04:00');
  const pot2 = await placeAt(book, state, '2026-08-20T19:00:00-04:00');
  const pot3 = await placeAt(book, state, '2026-08-21T08:00:00-04:00');
  const collectAt = async (id: string, localTime: string) => {
    state.now = Date.parse(localTime);
    return run(book.collect(id));
  };
  await collectAt(pot1.drop.id, '2026-08-21T09:00:00-04:00');
  await collectAt(pot2.drop.id, '2026-08-21T09:10:00-04:00');
  const { trip } = await collectAt(pot3.drop.id, '2026-08-21T09:20:00-04:00');

  const names = (rows: readonly { name: string }[]) =>
    rows.map(({ name }) => name);

  expect(
    dayGroups(activeGear(trip, null, T0, 'all').collected).map(
      ({ day, rows }) => [day.text, names(rows)]
    )
  ).toEqual([
    ['Day 1', ['Pot 2', 'Pot 1']],
    ['Day 2', ['Pot 3']]
  ]);
});

it.each<{ selection: DaySelection; now: string; names: string[] }>([
  { selection: 'today', now: '2026-09-05T15:00:00-04:00', names: ['Pot 3'] },
  {
    selection: 'earlier',
    now: '2026-09-05T15:00:00-04:00',
    names: ['Pot 1', 'Pot 2']
  },
  {
    selection: 'all',
    now: '2026-09-05T15:00:00-04:00',
    names: ['Pot 1', 'Pot 2', 'Pot 3']
  },
  { selection: 'today', now: '2026-09-06T00:10:00-04:00', names: [] },
  {
    selection: 'earlier',
    now: '2026-09-06T00:10:00-04:00',
    names: ['Pot 1', 'Pot 2', 'Pot 3']
  }
])(
  'selects the drops placed $selection as of $now on a multi-day trip',
  async ({ selection, now, names }) => {
    const { state, open } = withoutLocation();
    const book = await open();
    await placeAt(book, state, '2026-09-04T10:00:00-04:00');
    await placeAt(book, state, '2026-09-04T23:59:00-04:00');
    const { trip } = await placeAt(book, state, '2026-09-05T00:00:00-04:00');

    const { inDays } = activeGear(trip, null, Date.parse(now), selection);

    expect(
      trip.drops
        .filter((drop) => inDays.has(drop.id))
        .map((drop) => nameOf(trip, drop))
    ).toEqual(names);
  }
);

it('selects every drop of a one-day trip whatever day is chosen, even when that day was yesterday', async () => {
  const { state, open } = withoutLocation();
  const book = await open();
  await placeAt(book, state, '2026-09-04T10:00:00-04:00');
  const { trip } = await placeAt(book, state, '2026-09-04T11:00:00-04:00');
  const nextMorning = Date.parse('2026-09-05T07:00:00-04:00');

  expect(activeGear(trip, null, nextMorning, 'today').inDays.size).toBe(2);
  expect(activeGear(trip, null, nextMorning, 'earlier').inDays.size).toBe(2);
});

const flip = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.flip(effect));

const coded = (book: TripBook, code: string) =>
  run(book.placeDrop({ kind: 'pot', code }).result);

it('never ends a soak before the latest placement when the clock goes back', async () => {
  const setup = harness();
  const book = await setup.open();
  const pot = await place(book, 'pot');
  setup.advance(60_000);
  fixAt(setup, 0.002);
  await run(book.moveDrop(pot.drop.id));
  const net = await place(book, 'net');
  setup.state.now = T0;
  await run(book.lift(pot.drop.id));
  await run(book.collect(net.drop.id));
  const trip = await run(activeIn(await setup.open()));
  expect(trip?.drops).toMatchObject([
    { id: pot.drop.id, liftedAt: T0 + 60_000, collectedAt: null },
    { id: net.drop.id, collectedAt: T0 + 60_000 }
  ]);
});

it('keeps a lifted trap aboard after reload, ends its soak and lets Undo restore its original position', async () => {
  const setup = harness();
  const book = await setup.open();
  const { drop } = await coded(book, 'B7');
  setup.advance(60_000);
  fixAt(setup, 0.002);
  const moved = await run(book.moveDrop(drop.id));
  setup.advance(120_000);
  setup.state.fix = null;
  abortNextTransaction();
  expect((await flip(book.lift(drop.id)))._tag).toBe('StorageFailed');
  expect(await run(activeIn(book))).toEqual(moved.trip);
  const result = await run(book.lift(drop.id));
  expect(result.changed).toBe(true);
  const liftId = result.trip.drops[0].liftId;
  expect(liftId).toBeTruthy();
  setup.advance(60_000);
  const reopened = await setup.open();
  const trip = await run(activeIn(reopened));
  assert(trip);
  const lifted = trip.drops[0];
  expect(lifted).toEqual({
    ...moved.trip.drops[0],
    liftId,
    liftedAt: T0 + 180_000
  });
  expect(timeInWater(lifted, setup.state.now).short).toBe('2 min');
  expect(activeGear(trip, SEA, setup.state.now, 'all')).toMatchObject({
    aboard: [{ name: 'B7', drop: lifted }],
    inWater: [],
    nearest: null,
    collected: [],
    collectedCount: 0
  });
  expect(canUndoCollect(trip, lifted)).toBe(false);
  expect(canUndoLift(trip, lifted)).toBe(true);
  fixAt(setup, 0.003);
  expect((await run(book.lift(drop.id))).changed).toBe(false);
  expect((await run(book.collect(drop.id))).changed).toBe(false);
  expect((await flip(book.moveDrop(drop.id)))._tag).toBe('NotInWater');
  expect((await flip(book.undoMove(moved.move)))._tag).toBe('MovedSince');
  expect(
    (
      await flip(
        book.saveDrop(drop.id, { ...NO_DETAILS, catch: crabs(1, 0) }, null)
      )
    )._tag
  ).toBe('NotCollected');
  expect(await run(book.undoDrop(drop.id))).toEqual(trip);
  expect(await run(activeIn(reopened))).toEqual(trip);
  expect((await run(reopened.undoLift(drop.id))).changed).toBe(true);
  expect((await run(reopened.undoLift(drop.id))).changed).toBe(false);
  expect(await run(activeIn(book))).toEqual({
    ...moved.trip,
    drops: [{ ...moved.trip.drops[0], undoneLiftIds: [lifted.liftId] }]
  });
});

it.each(['named', 'unnamed'])(
  'starts a separate soak for %s gear and protects the earlier lift from stale actions',
  async (kind) => {
    const setup = withoutLocation();
    const book = await setup.open();
    const first =
      kind === 'named' ? await coded(book, 'B7') : await place(book, 'pot');
    setup.advance(60_000);
    await run(book.lift(first.drop.id));
    setup.advance(120_000);
    const second =
      kind === 'named'
        ? await coded(book, 'b7')
        : await dropAgain(book, first.drop.id);
    expect(second.trip.drops).toMatchObject([
      { id: first.drop.id, liftedAt: T0 + 60_000 },
      { gearId: first.drop.gearId, placedAt: T0 + 180_000, collectedAt: null }
    ]);
    expect(
      activeGear(second.trip, null, setup.state.now, 'all').aboard
    ).toEqual([]);
    expect((await flip(book.undoLift(first.drop.id)))._tag).toBe(
      'DroppedAgain'
    );
    expect(
      (await flip(book.placeDrop({ again: first.drop.id }).result))._tag
    ).toBe('CannotDropAgain');
    await run(book.collect(second.drop.id));
    await run(
      book.saveDrop(second.drop.id, { ...NO_DETAILS, catch: crabs(1, 0) }, null)
    );
    const ended = await run(book.endTrip(first.trip.id));
    expect(pastTripSummaries([ended])[0]).toMatchObject({
      counts: '2 drops',
      catchTotal: '1 Dungeness kept'
    });
    expect(pastGear(ended, 'all').rows[0].status).toBe('Brought aboard');
    expect((await flip(book.undoLift(first.drop.id)))._tag).toBe(
      'DropNotFound'
    );
  }
);

it('reuses one gear per code across soaks without treating a personal label as a code', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const details = prepared({ ...NO_DETAILS.details, label: 'A1' });
  const personal = await run(book.placeDrop({ kind: 'pot', details }).result);
  const first = await coded(book, ' A1 ');
  await run(book.collect(first.drop.id));
  const second = await coded(await open(), 'a1');
  const undo = await flip(book.undoCollect(first.drop.id));

  expect(personal.name).toBe('Pot 1');
  expect(first.name).toBe('A1');
  expect(first.drop.label).toBe('');
  expect(second.drop.gearId).toBe(first.drop.gearId);
  expect(second.trip.gear.map(gearName)).toEqual(['Pot 1', 'A1']);
  expect(undo._tag).toBe('DroppedAgain');
  expect(await run(activeIn(book))).toEqual(second.trip);
  await run(book.endTrip(first.trip.id));
  expect((await coded(book, 'A1')).drop.gearId).not.toBe(first.drop.gearId);
});

it('keeps each kind when a collected pot name is reused for a net', async () => {
  const { open, advance } = withoutLocation();
  const book = await open();
  const pot = await coded(book, 'Juniper');
  await run(book.collect(pot.drop.id));
  advance(1000);
  const net = await run(
    book.placeDrop({ kind: 'net', code: 'juniper' }).result
  );
  expect(net.trip.gear).toMatchObject([
    { id: pot.drop.gearId, kind: 'pot' },
    { id: net.drop.gearId, kind: 'net' }
  ]);
  const { deletion } = await run(book.deleteDrop(pot.drop.id));
  await run(book.restoreDrop(deletion));
  const { trip } = await run(book.collect(net.drop.id));
  expect(trip.drops.map((drop) => canUndoCollect(trip, drop))).toEqual([
    false,
    true
  ]);
  expect(trip.drops.map((drop) => canDropAgain(trip, drop))).toEqual([
    false,
    true
  ]);
  expect((await flip(book.undoCollect(pot.drop.id)))._tag).toBe('DroppedAgain');
  expect((await flip(book.placeDrop({ again: pot.drop.id }).result))._tag).toBe(
    'CannotDropAgain'
  );
  expect(await run(activeIn(await open()))).toEqual(trip);
  const other = await run(
    book.placeDrop({ kind: 'net', code: 'Clover' }).result
  );
  await run(book.reassign(other.drop.id, ' Juniper ', null));
  expect(
    (await run(activeIn(await open())))?.drops.map((drop) => drop.gearId)
  ).toEqual([pot.drop.gearId, net.drop.gearId, net.drop.gearId]);
  const blocked = await flip(
    book.placeDrop({ kind: 'pot', code: 'Juniper' }).result
  );
  expect(blocked._tag).toBe('CannotDropAgain');
});

it('rejects a stale Retry, a second placement and a restore after another tab deploys the same code', async () => {
  const { open, advance } = withoutLocation();
  const book = await open();
  await place(book, 'net');
  const first = await coded(book, 'A1');
  const { deletion } = await run(book.deleteDrop(first.drop.id));
  abortNextTransaction();
  const failed = await flip(book.placeDrop({ kind: 'pot', code: 'A1' }).result);
  assert(failed._tag === 'DropNotSaved');
  const deployed = await coded(await open(), ' a1 ');

  expect((await flip(book.retryDrop(failed.capture)))._tag).toBe(
    'CannotDropAgain'
  );
  const again = book.placeDrop({ kind: 'net', code: 'A1' });
  expect((await flip(again.result))._tag).toBe('CannotDropAgain');
  expect((await flip(book.restoreDrop(deletion)))._tag).toBe('DroppedAgain');
  expect(await run(activeIn(book))).toEqual(deployed.trip);

  advance(60_000);
  const lifted = await run(book.lift(deployed.drop.id));
  expect((await flip(book.retryDrop(failed.capture)))._tag).toBe(
    'CannotDropAgain'
  );
  expect(await run(activeIn(book))).toEqual(lifted.trip);
});

it('corrects an open code to new and free gear without renaming past soaks or leaving unused gear', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const first = await run(book.placeDrop({ kind: 'net', code: 'A1' }).result);
  const history = await run(book.collect(first.drop.id));
  const second = await dropAgain(book, first.drop.id);
  const changed = await run(book.reassign(second.drop.id, ' B2 ', null));

  expect(changed.name).toBe('B2');
  expect(changed.trip.gear).toEqual([
    ...history.trip.gear,
    expect.objectContaining({ kind: 'net', code: 'B2' })
  ]);
  expect(changed.trip.drops).toEqual([
    ...history.trip.drops,
    { ...second.drop, gearId: changed.trip.gear[1].id }
  ]);
  await run(book.reassign(second.drop.id, ' a1 ', null));
  const restored = await run(activeIn(await open()));
  expect(restored?.gear).toEqual(first.trip.gear);
  expect(restored?.drops).toEqual(second.trip.drops);
});

it('refuses overlapping corrections and both swap directions from the original placement, even after a move', async () => {
  const setup = harness();
  const book = await setup.open();
  const red = await coded(book, 'Red');
  setup.advance(1000);
  const blue = await coded(book, 'Blue');
  setup.advance(1000);
  await run(book.collect(blue.drop.id));
  setup.advance(1000);
  fixAt(setup, 0.001);
  await run(book.moveDrop(red.drop.id));
  const refused = async (from: string, to: string, swap: string | null) => {
    const result = await flip(book.reassign(from, to, swap));
    expect(result._tag).toBe('DroppedAgain');
  };
  await refused(red.drop.id, 'blue', null);
  const again = await coded(book, 'Blue');
  await refused(red.drop.id, 'Blue', again.drop.id);
  await refused(again.drop.id, 'Red', red.drop.id);
  await run(book.collect(red.drop.id));
  await run(book.undoCollect(red.drop.id));
  expect(await run(activeIn(await setup.open()))).toEqual(again.trip);
});

it('swaps only the two confirmed gear IDs in one write and rejects a stale confirmation', async () => {
  const { open, advance } = harness();
  const book = await open();
  const prior = await coded(book, 'A1');
  const history = await run(book.collect(prior.drop.id));
  const a = await coded(book, 'A1');
  advance(1000);
  const details = prepared({
    label: 'red',
    bait: 'squid',
    depthFt: 20,
    notes: 'reef'
  });
  const b = await run(
    book.placeDrop({ kind: 'pot', code: 'B2', details }).result
  );
  const before = await run(book.sync.readSyncState());
  const swap = book.reassign(a.drop.id, ' b2 ', b.drop.id);
  expect((await flip(book.reassign(a.drop.id, 'B2', null)))._tag).toBe(
    'DroppedAgain'
  );
  expect((await flip(book.reassign(a.drop.id, 'B2', prior.drop.id)))._tag).toBe(
    'DroppedAgain'
  );
  abortNextTransaction();
  expect((await flip(swap))._tag).toBe('StorageFailed');
  expect(await run(book.sync.readSyncState())).toEqual(before);
  const { trip } = await run(swap);
  expect(trip.gear).toEqual(b.trip.gear);
  expect(trip.drops).toEqual([
    ...history.trip.drops,
    { ...a.drop, gearId: b.drop.gearId },
    { ...b.drop, gearId: a.drop.gearId }
  ]);
  expect((await run(book.sync.readSyncState())).outbox[0].trip).toEqual(trip);
  const stale = book.reassign(b.drop.id, 'B2', a.drop.id);
  const collected = await run((await open()).collect(a.drop.id));
  expect((await flip(stale))._tag).toBe('DroppedAgain');
  expect(await run(activeIn(book))).toEqual(collected.trip);
});

it('rejects corrections for personal, collected and past drops and a blank code', async () => {
  const book = await withoutLocation().open();
  const personal = await place(book, 'pot');
  const a = await coded(book, 'A1');
  expect((await flip(book.reassign(personal.drop.id, 'B2', null)))._tag).toBe(
    'DroppedAgain'
  );
  expect((await flip(book.reassign(a.drop.id, '  ', null)))._tag).toBe(
    'DroppedAgain'
  );
  const collected = await run(book.collect(a.drop.id));
  expect((await flip(book.reassign(a.drop.id, 'B2', null)))._tag).toBe(
    'DroppedAgain'
  );
  expect(await run(activeIn(book))).toEqual(collected.trip);
  const b = await coded(book, 'B2');
  const ended = await run(book.endTrip(b.trip.id));
  expect((await flip(book.reassign(b.drop.id, 'C3', null)))._tag).toBe(
    'DropNotFound'
  );
  expect(await run(pastIn(book))).toEqual([ended]);
});

it('ends the trip once, keeping its gear in the water as uncollected drops, and the next drop starts a new trip at Pot 1 and Net 1', async () => {
  const { open, advance } = withoutLocation();
  const book = await open();
  const pot1 = await place(book, 'pot');
  await place(book, 'pot');
  await place(book, 'net');
  await run(book.collect(pot1.drop.id));
  advance(2 * 3_600_000);

  abortNextTransaction();
  const failed = await flip(book.endTrip(pot1.trip.id));
  const stillRunning = await run(activeIn(book));
  const ended = await run(book.endTrip(pot1.trip.id));
  advance(60_000);
  const again = await run(book.endTrip(pot1.trip.id));
  const afterEnd = await run(activeIn(book));
  const nextNet = await place(book, 'net');
  const nextPot = await place(book, 'pot');

  expect(failed._tag).toBe('StorageFailed');
  expect(stillRunning?.endedAt).toBeNull();
  expect(ended.endedAt).toBe(T0 + 2 * 3_600_000);
  expect(again).toEqual(ended);
  expect(pastTripSummaries([ended]).map(({ counts }) => counts)).toEqual([
    '3 drops, 2 uncollected'
  ]);
  expect(afterEnd).toBeNull();
  expect(await run(pastIn(book))).toEqual([ended]);
  expect([nextNet.name, nextPot.name]).toEqual(['Net 1', 'Pot 1']);
  expect(nextPot.trip.id).not.toBe(pot1.trip.id);
});

it('queues a resumed trip once and refuses a stale Undo after another tab ends it again or starts a trip', async () => {
  const { open, advance } = withoutLocation();
  const a = await open();
  const b = await open();
  const { trip } = await place(a, 'pot');
  const first = await run(a.endTrip(trip.id));
  assert(first.endedAt !== null);
  const [sent] = (await run(a.sync.readSyncState())).outbox;
  assert(sent);
  await run(a.undoEnd(trip.id, first.endedAt));
  const resumed = await run(a.sync.readSyncState());
  expect(resumed.outbox).toMatchObject([{ trip }]);
  await run(a.undoEnd(trip.id, first.endedAt));
  await run(
    a.sync.ackSyncBatch([
      { tripId: trip.id, generation: sent.generation, serverRevision: 1 }
    ])
  );
  expect((await run(a.sync.readSyncState())).outbox).toEqual([
    { ...resumed.outbox[0], expectedRevision: 1 }
  ]);
  advance(60_000);
  const second = await run(b.endTrip(trip.id));
  assert(second.endedAt !== null);
  expect((await flip(a.undoEnd(trip.id, first.endedAt)))._tag).toBe(
    'TripNotFound'
  );
  const next = await place(b, 'net');
  expect((await flip(a.undoEnd(trip.id, second.endedAt)))._tag).toBe(
    'AnotherTripActive'
  );
  expect(await run(a.trips())).toEqual({ active: next.trip, past: [second] });
});

it('reports good history and the damaged active record without allowing a new trip or exposing another account’s archive', async () => {
  const { idb, open } = withoutLocation();
  const reports: unknown[] = [];
  const book = await open({
    stored: (trips, recovery) => reports.push({ trips, recovery })
  });
  const { trip } = await place(book, 'pot');
  const ended = await run(book.endTrip(trip.id));
  const damaged = { id: 'broken', endedAt: null };
  const archive = {
    ...ended,
    id: archiveTripIdFor('fictional-session', 'ana')
  };
  await withStoredTrips(idb, 'readwrite', (store) => store.put(archive));
  assert(archive.endedAt !== null);
  expect((await flip(book.undoEnd(archive.id, archive.endedAt)))._tag).toBe(
    'TripNotFound'
  );
  await withStoredTrips(idb, 'readwrite', (store) =>
    store.put({ ...archive, gear: null })
  );
  await withStoredTrips(idb, 'readwrite', (store) => store.put(damaged));
  expect((await flip(book.trips()))._tag).toBe('StorageFailed');
  expect(reports.at(-1)).toEqual({
    trips: { active: null, past: [ended] },
    recovery: { records: [damaged], activeUnreadable: true }
  });
  expect((await flip(book.placeDrop({ kind: 'net' }).result))._tag).toBe(
    'DropNotSaved'
  );
  expect(await withStoredTrips(idb, 'readonly', (store) => store.count())).toBe(
    3
  );
});

it('never treats an unreadable archive as the running trip, even without an end time, and keeps another account’s archive hidden', async () => {
  const { idb, open } = withoutLocation();
  const ownReports: unknown[] = [];
  const foreignReports: unknown[] = [];
  const archive = {
    id: archiveTripIdFor('fictional-session', 'ana'),
    drops: 'not a list'
  };
  await open();
  await withStoredTrips(idb, 'readwrite', (store) => store.put(archive));
  const signedOut = await open({
    stored: (trips, recovery) => foreignReports.push({ trips, recovery })
  });
  const ana = await open({
    owner: 'ana',
    stored: (trips, recovery) => ownReports.push({ trips, recovery })
  });

  expect(foreignReports.at(-1)).toEqual({
    trips: { active: null, past: [] },
    recovery: { records: [], activeUnreadable: false }
  });
  expect(ownReports.at(-1)).toEqual({
    trips: { active: null, past: [] },
    recovery: { records: [archive], activeUnreadable: false }
  });
  const { trip } = await place(signedOut, 'pot');
  expect(await run(activeIn(ana))).toEqual(trip);
  expect(
    await withStoredTrips(idb, 'readonly', (store) => store.get(archive.id))
  ).toEqual(archive);
});

it('sets a damaged running trip aside only for the records named, keeps it unchanged for download after a reload, and lets a retried drop start a new trip once', async () => {
  const { idb, open } = withoutLocation();
  const reports: { recovery: unknown }[] = [];
  const book = await open({
    stored: (_trips, recovery) => reports.push({ recovery })
  });
  const { trip } = await place(book, 'pot');
  const damaged = { ...trip, drops: 'not a list', extra: [1n, new Date(T0)] };
  await withStoredTrips(idb, 'readwrite', (store) => store.put(damaged));
  const forDamaged = await flip(book.placeDrop({ kind: 'pot' }).result);
  assert(forDamaged._tag === 'DropNotSaved');
  expect((await flip(book.trips()))._tag).toBe('StorageFailed');
  const failure = await flip(book.placeDrop({ kind: 'net' }).result);
  assert(failure._tag === 'DropNotSaved');

  expect(await run(book.setAsideUnreadable(['fictional-unknown']))).toBe(0);
  expect((await flip(book.trips()))._tag).toBe('StorageFailed');
  expect(await run(book.setAsideUnreadable([trip.id]))).toBe(1);
  expect(reports.at(-1)).toEqual({
    recovery: { records: [damaged], activeUnreadable: false }
  });
  expect(await run(book.setAsideUnreadable([trip.id]))).toBe(0);

  expect((await flip(book.retryDrop(forDamaged.capture)))._tag).toBe(
    'TripChanged'
  );
  const retried = await run(book.retryDrop(failure.capture));
  const again = await run(book.retryDrop(failure.capture));
  expect(retried.trip.id).not.toBe(trip.id);
  expect(again.trip).toEqual(retried.trip);
  expect(again.trip.drops).toHaveLength(1);

  const reloads: unknown[] = [];
  const reopened = await open({
    stored: (trips, recovery) => reloads.push({ trips, recovery })
  });
  expect(reloads.at(-1)).toEqual({
    trips: { active: again.trip, past: [] },
    recovery: { records: [damaged], activeUnreadable: false }
  });
  expect(
    await withStoredTrips(idb, 'readonly', (store) => store.get(trip.id))
  ).toEqual(damaged);

  const second = { id: 'fictional-damaged', endedAt: null };
  await withStoredTrips(idb, 'readwrite', (store) => store.put(second));
  expect((await flip(reopened.trips()))._tag).toBe('StorageFailed');
  expect(reloads.at(-1)).toMatchObject({
    recovery: { activeUnreadable: true }
  });
});

it('preserves unreadable records when a cloud copy arrives with the same id', async () => {
  const { idb, open } = withoutLocation();
  const book = await open();
  const { trip } = await place(book, 'pot');
  const ended = await run(book.endTrip(trip.id));
  const recovery = { ...ended, id: 'unreadable', endedAt: 'broken' };
  await withStoredTrips(idb, 'readwrite', (store) => store.put(recovery));
  expect(await run(pastIn(book))).toEqual([ended]);
  const result = await flip(
    book.sync.applyRemoteSync({
      changes: [
        {
          tripId: recovery.id,
          trip: { ...ended, id: recovery.id },
          serverRevision: 2
        }
      ],
      cursor: 2,
      merge: (local) => local
    })
  );
  expect(result._tag).toBe('StorageFailed');
  expect(
    await withStoredTrips(idb, 'readonly', (store) => store.get(recovery.id))
  ).toEqual(recovery);
  expect((await run(book.sync.readSyncState())).cursor).toBe(0);
});

it('refuses to end a trip that is gone, such as one whose only drop was undone', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const only = await place(book, 'pot');
  await run(book.undoDrop(only.drop.id));

  const refusal = await flip(book.endTrip(only.trip.id));

  expect(refusal._tag).toBe('TripNotFound');
  expect(await run(pastIn(book))).toEqual([]);
});

it('never collects or undoes a collect on a past trip, refuses a catch on an uncollected past drop, and saves details and catch on a collected one with its position kept', async () => {
  const { open } = harness();
  const book = await open();
  const pot = await place(book, 'pot');
  const net = await place(book, 'net');
  const { trip: collected } = await run(book.collect(pot.drop.id));
  const ended = await run(book.endTrip(pot.trip.id));
  const details = {
    label: ' red float ',
    bait: 'squid',
    depthFt: 12,
    notes: 'late '
  };

  const refusals = await Promise.all([
    flip(book.collect(net.drop.id)),
    flip(book.undoCollect(pot.drop.id)),
    flip(book.saveDrop(net.drop.id, { details, catch: crabs(1, 0) }, null))
  ]);
  await run(book.saveDrop(pot.drop.id, { details, catch: crabs(3, 2) }, null));
  await run(book.saveDrop(net.drop.id, { details, catch: null }, null));
  const [past] = await run(pastIn(book));
  const trimmed = {
    label: 'red float',
    bait: 'squid',
    depthFt: 12,
    notes: 'late'
  };

  expect(refusals.map((failure) => failure._tag)).toEqual([
    'DropNotFound',
    'DropNotFound',
    'NotCollected'
  ]);
  expect(past.endedAt).toBe(ended.endedAt);
  expect(past.drops).toEqual([
    { ...collected.drops[0], ...trimmed, catch: crabs(3, 2) },
    { ...net.drop, ...trimmed }
  ]);
  expect(past.drops.map((drop) => drop.position)).toEqual([
    { ...SEA, accuracyM: 5 },
    { ...SEA, accuracyM: 5 }
  ]);
  expectTypeOf<DropEdit>().not.toHaveProperty('position');
  expectTypeOf<DropEdit['details']>().not.toHaveProperty('position');
});

it('changes the kind of past gear with one drop to that trip’s next number, and locks it while that trip’s gear has another drop', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const pot1 = await place(book, 'pot');
  await run(book.collect(pot1.drop.id));
  const again = await dropAgain(book, pot1.drop.id);
  const pot2 = await place(book, 'pot');
  await place(book, 'net');
  const ended = await run(book.endTrip(pot1.trip.id));
  await place(book, 'pot');

  const locked = await flip(book.saveDrop(pot1.drop.id, NO_DETAILS, 'net'));
  const renamed = await run(book.saveDrop(pot2.drop.id, NO_DETAILS, 'net'));
  await run(book.deleteDrop(again.drop.id));
  const unlocked = await run(book.saveDrop(pot1.drop.id, NO_DETAILS, 'net'));
  const nextPot = await place(book, 'pot');
  const nextNet = await place(book, 'net');

  expect(locked._tag).toBe('KindLocked');
  expect([renamed.name, unlocked.name]).toEqual(['Net 2', 'Net 3']);
  expect(unlocked.trip.endedAt).toBe(ended.endedAt);
  expect([nextPot.name, nextNet.name]).toEqual(['Pot 2', 'Net 1']);
});

it('deletes past drops down to removing the trip, and restoring brings back the same stored past trip while another trip runs', async () => {
  const { open, idb } = withoutLocation();
  const book = await open();
  const net = await place(book, 'net');
  const pot = await place(book, 'pot');
  await run(book.collect(net.drop.id));
  const ended = await run(book.endTrip(net.trip.id));
  const active = await place(book, 'pot');

  const second = await run(book.deleteDrop(pot.drop.id));
  const kept = await run(pastIn(book));
  const only = await run(book.deleteDrop(net.drop.id));
  const emptied = await run(pastIn(book));
  const restored = await run(book.restoreDrop(only.deletion));
  await run(book.restoreDrop(only.deletion));
  await run(book.restoreDrop(second.deletion));
  const stored: unknown = await withStoredTrips(idb, 'readonly', (trips) =>
    trips.get(ended.id)
  );

  expect([second.name, only.name, only.trip]).toEqual(['Pot 1', 'Net 1', null]);
  expect(kept.map((trip) => trip.drops.length)).toEqual([1]);
  expect(emptied).toEqual([]);
  expect(restored.trip.endedAt).toBe(ended.endedAt);
  expect(stored).toEqual(ended);
  expect(await run(pastIn(book))).toEqual([ended]);
  expect(await run(activeIn(book))).toEqual(active.trip);
});

it('deletes a past trip with its drops, leaving other trips alone, and refuses to delete the active trip', async () => {
  const { open, advance } = withoutLocation();
  const book = await open();
  const first = await place(book, 'pot');
  await run(book.endTrip(first.trip.id));
  advance(86_400_000);
  const second = await place(book, 'net');
  const kept = await run(book.endTrip(second.trip.id));
  advance(86_400_000);
  const active = await place(book, 'pot');

  const refusal = await flip(book.deleteTrip(active.trip.id));
  await run(book.deleteTrip(first.trip.id));
  await run(book.deleteTrip(first.trip.id));
  const gone = await flip(book.deleteDrop(first.drop.id));

  expect(refusal._tag).toBe('TripNotEnded');
  expect(gone._tag).toBe('DropNotFound');
  expect(await run(pastIn(book))).toEqual([kept]);
  expect(await run(activeIn(book))).toEqual(active.trip);
});

it('lists past trips newest first, with their dates and counts in prose', async () => {
  const { state, open } = withoutLocation();
  const book = await open();
  const endAt = async (localTime: string) => {
    const trip = await run(activeIn(book));
    state.now = Date.parse(localTime);
    if (trip) await run(book.endTrip(trip.id));
  };
  const oneDay = await placeAt(book, state, '2026-09-04T10:00:00-04:00');
  await run(book.collect(oneDay.drop.id));
  await endAt('2026-09-05T08:00:00-04:00');
  const twoDays = await placeAt(book, state, '2026-09-10T10:00:00-04:00');
  await run(book.collect(twoDays.drop.id));
  await placeAt(book, state, '2026-09-11T08:00:00-04:00');
  await endAt('2026-09-11T12:00:00-04:00');
  await placeAt(book, state, '2026-12-31T16:00:00-05:00');
  await placeAt(book, state, '2027-01-01T09:00:00-05:00');
  await endAt('2027-01-01T12:00:00-05:00');

  const listed = await run(pastIn(book));

  expect(
    pastTripSummaries(listed).map(({ dates, counts }) => [dates, counts])
  ).toEqual([
    [
      'Thursday, December 31, 2026 to Friday, January 1, 2027',
      '2 drops, 2 uncollected'
    ],
    [
      'Thursday, September 10 to Friday, September 11, 2026',
      '2 drops, 1 uncollected'
    ],
    ['Friday, September 4, 2026', '1 drop']
  ]);
});

const statusOf = (row: { name: string; status: string }) => [
  row.name,
  row.status
];

const statusByDay = (trip: Trip) =>
  dayGroups(pastGear(trip, 'all').rows).map(({ day, rows }) => [
    day.text,
    rows.map(statusOf)
  ]);

it.each<{ selection: PastDaySelection; names: string[] }>([
  { selection: 'last', names: ['Net 1'] },
  { selection: 'earlier', names: ['Pot 1', 'Pot 2'] },
  { selection: 'all', names: ['Pot 1', 'Pot 2', 'Net 1'] }
])(
  'shows a past trip’s $selection days by the trip’s own last day, with each drop’s catch or uncollected status',
  async ({ selection, names }) => {
    const { state, open } = withoutLocation();
    const book = await open();
    const pot1 = await placeAt(book, state, '2026-09-04T10:00:00-04:00');
    await placeAt(book, state, '2026-09-04T11:00:00-04:00');
    await run(book.collect(pot1.drop.id));
    await run(
      book.saveDrop(pot1.drop.id, { ...NO_DETAILS, catch: crabs(2, 0) }, null)
    );
    state.now = Date.parse('2026-09-05T08:00:00-04:00');
    const net = await place(book, 'net');
    await run(book.collect(net.drop.id));
    const ended = await run(book.endTrip(net.trip.id));

    const rows = pastGear(ended, selection).rows;

    expect(rows.map((row) => row.name)).toEqual(names);
    expect(statusByDay(ended)).toEqual([
      [
        'Day 1',
        [
          ['Pot 1', '2 Dungeness kept'],
          ['Pot 2', 'Uncollected']
        ]
      ],
      ['Day 2', [['Net 1', 'Catch not recorded']]]
    ]);
  }
);

it('totals a past trip’s collected catch, says Nothing caught only when every collected drop recorded zero, and leads with recorded coverage otherwise', async () => {
  const { open } = withoutLocation();
  const book = await open();
  const ended = async (catches: (Catch | null)[]) => {
    const uncollected = await place(book, 'pot');
    for (const recorded of catches) {
      const placed = await place(book, 'pot');
      await run(book.collect(placed.drop.id));
      await run(
        book.saveDrop(placed.drop.id, { ...NO_DETAILS, catch: recorded }, null)
      );
    }
    return run(book.endTrip(uncollected.trip.id));
  };

  const trips = [
    await ended([crabs(2, 1), crabs(0, 0, 3, 0), crabs(1, 0, 0, 0)]),
    await ended([crabs(0, 0), crabs(0, 0)]),
    await ended([crabs(0, 0), null]),
    await ended([crabs(2, 1), null, crabs(0, 0, 3, 0)]),
    await ended([
      { ...crabs(0, 0), unspecified: { kept: 1, released: 0 } },
      null
    ]),
    await ended([null, null]),
    await ended([])
  ];

  expect(pastTripSummaries(trips).map(({ catchTotal }) => catchTotal)).toEqual([
    '3 Dungeness kept, 1 Dungeness released, 3 Rock kept',
    'Nothing caught',
    '1/2 recorded',
    '2/3 recorded: 2 Dungeness kept, 1 Dungeness released, 3 Rock kept',
    '1/2 recorded: 1 unspecified kept',
    'Catch not recorded',
    null
  ]);
});

it('dates a past trip from its first saved soak after an overnight move, while its day choices follow where gear was last placed', async () => {
  const setup = harness();
  const book = await setup.open();
  setup.state.now = Date.parse('2031-06-10T22:00:00-04:00');
  fixAt(setup, 0);
  const pot = await place(book, 'pot');
  setup.state.now = Date.parse('2031-06-11T06:00:00-04:00');
  fixAt(setup, 0.001);
  await run(book.moveDrop(pot.drop.id));
  const moved = await run(book.endTrip(pot.trip.id));
  const unmoved = {
    ...moved,
    drops: moved.drops.map(({ moves: _moves, ...drop }) => drop)
  };

  expect(
    pastTripSummaries([moved, unmoved]).map(({ dates, shortDates }) => [
      dates,
      shortDates
    ])
  ).toEqual([
    [
      'Tuesday, June 10 to Wednesday, June 11, 2031',
      'Jun 10\u2009–\u200911, 2031'
    ],
    ['Wednesday, June 11, 2031', 'Jun 11, 2031']
  ]);
  expect(pastGear(moved, 'all')).toMatchObject({
    multiDay: false,
    rows: [{ name: 'Pot 1', day: null }]
  });
});

it('dates a stored past trip with no drops by the day it started', async () => {
  const { state, open } = withoutLocation();
  const book = await open();
  const placed = await placeAt(book, state, '2031-06-11T08:00:00-04:00');
  const ended = await run(book.endTrip(placed.trip.id));
  const empty = {
    ...ended,
    startedAt: Date.parse('2031-06-09T07:00:00-04:00'),
    gear: [],
    drops: []
  };
  expect(
    pastTripSummaries([empty]).map(({ dates, shortDates }) => ({
      dates,
      shortDates
    }))
  ).toEqual([{ dates: 'Monday, June 9, 2031', shortDates: 'Jun 9, 2031' }]);
});

it('shows past trip dates and start times on the phone’s wall clock across midnight, daylight saving and zone changes', async () => {
  const { state, open } = withoutLocation();
  const book = await open();
  await placeAt(book, state, '2031-11-02T01:50:00-04:00');
  const last = await placeAt(book, state, '2031-11-02T01:10:00-05:00');
  const ended = await run(book.endTrip(last.trip.id));
  const startingAt = (...times: string[]) =>
    pastTripSummaries(
      times.map((at) => ({
        ...ended,
        startedAt: Date.parse(at),
        gear: [],
        drops: []
      }))
    ).map(({ dates, shortDates, startTime }) => [dates, shortDates, startTime]);

  expect(
    pastTripSummaries([ended]).map(({ dates, shortDates }) => [
      dates,
      shortDates
    ])
  ).toEqual([['Sunday, November 2, 2031', 'Nov 2, 2031']]);
  expect(
    startingAt('2031-06-10T05:00:00-04:00', '2031-06-10T05:00:30-04:00')
  ).toEqual([
    ['Tuesday, June 10, 2031', 'Jun 10, 2031', '5:00:00 AM'],
    ['Tuesday, June 10, 2031', 'Jun 10, 2031', '5:00:30 AM']
  ]);
  expect(
    startingAt('2031-06-11T00:00:00-04:00', '2031-06-11T23:59:00-04:00')
  ).toEqual([
    ['Wednesday, June 11, 2031', 'Jun 11, 2031', '12:00 AM'],
    ['Wednesday, June 11, 2031', 'Jun 11, 2031', '11:59 PM']
  ]);
  expect(
    startingAt('2031-03-09T01:59:00-05:00', '2031-03-09T03:00:00-04:00')
  ).toEqual([
    ['Sunday, March 9, 2031', 'Mar 9, 2031', '1:59 AM'],
    ['Sunday, March 9, 2031', 'Mar 9, 2031', '3:00 AM']
  ]);
  expect(
    startingAt('2031-11-02T01:30:00-04:00', '2031-11-02T01:30:00-05:00')
  ).toEqual([
    ['Sunday, November 2, 2031', 'Nov 2, 2031', '1:30 AM'],
    ['Sunday, November 2, 2031', 'Nov 2, 2031', '1:30 AM']
  ]);

  vi.stubEnv('TZ', 'Asia/Kathmandu');

  expect(startingAt('2031-06-10T18:15:00Z', '2031-06-11T10:00:00Z')).toEqual([
    ['Wednesday, June 11, 2031', 'Jun 11, 2031', '12:00 AM'],
    ['Wednesday, June 11, 2031', 'Jun 11, 2031', '3:45 PM']
  ]);

  vi.stubEnv('TZ', 'America/Los_Angeles');

  expect(startingAt('2031-06-11T01:00:00-04:00')).toEqual([
    ['Tuesday, June 10, 2031', 'Jun 10, 2031', null]
  ]);
});

it('dates and groups a past trip in the phone’s current time zone after the zone changes', async () => {
  const { state, open } = withoutLocation();
  const book = await open();
  await placeAt(book, state, '2031-06-11T01:00:00-04:00');
  const last = await placeAt(book, state, '2031-06-11T08:00:00-04:00');
  const ended = await run(book.endTrip(last.trip.id));
  const datesOf = () => pastTripSummaries([ended]).map(({ dates }) => dates);
  const pastDays = () => {
    const { multiDay, rows } = pastGear(ended, 'all');
    return { multiDay, days: rows.map(({ day }) => day?.text ?? null) };
  };
  const activeDays = () => {
    const { multiDay, inWater } = activeGear(last.trip, null, state.now, 'all');
    return {
      multiDay,
      days: inWater
        .map(({ name, day }) => [name, day?.text ?? null])
        .sort(([a], [b]) => String(a).localeCompare(String(b)))
    };
  };
  expect(datesOf()).toEqual(['Wednesday, June 11, 2031']);
  expect(pastDays()).toEqual({ multiDay: false, days: [null, null] });
  expect(activeDays()).toEqual({
    multiDay: false,
    days: [
      ['Pot 1', null],
      ['Pot 2', null]
    ]
  });

  vi.stubEnv('TZ', 'America/Los_Angeles');

  expect(datesOf()).toEqual(['Tuesday, June 10 to Wednesday, June 11, 2031']);
  expect(pastDays()).toEqual({ multiDay: true, days: ['Day 1', 'Day 2'] });
  expect(activeDays()).toEqual({
    multiDay: true,
    days: [
      ['Pot 1', 'Day 1'],
      ['Pot 2', 'Day 2']
    ]
  });
  expect(statusByDay(ended)).toEqual([
    ['Day 1', [['Pot 1', 'Uncollected']]],
    ['Day 2', [['Pot 2', 'Uncollected']]]
  ]);

  vi.stubEnv('TZ', 'America/New_York');

  expect(pastDays()).toEqual({ multiDay: false, days: [null, null] });
  expect(activeDays().multiDay).toBe(false);
});

it('renumbers past trip days after a move to a zone that shares offsets but starts daylight saving on another date', async () => {
  vi.stubEnv('TZ', 'Europe/Helsinki');
  const { state, open } = withoutLocation();
  const book = await open();
  await placeAt(book, state, '2026-03-26T10:00:00Z');
  const last = await placeAt(book, state, '2026-03-27T21:30:00Z');
  const ended = await run(book.endTrip(last.trip.id));
  const days = () => pastGear(ended, 'all').rows.map(({ day }) => day?.text);

  expect(days()).toEqual(['Day 1', 'Day 2']);

  vi.stubEnv('TZ', 'Asia/Jerusalem');

  expect(days()).toEqual(['Day 1', 'Day 3']);
});

it('adds start times only to past trips that share a date text, with singular and plural drop counts', async () => {
  vi.stubEnv('TZ', 'America/New_York');
  const { state, open } = withoutLocation();
  const book = await open();
  const finish = async (at: string) => {
    const active = await run(activeIn(book));
    state.now = Date.parse(at);
    if (active) await run(book.endTrip(active.id));
  };
  const earliest = await placeAt(book, state, '2031-06-10T06:05:00-04:00');
  await placeAt(book, state, '2031-06-10T06:40:00-04:00');
  await placeAt(book, state, '2031-06-10T07:10:00-04:00');
  await run(book.deleteDrop(earliest.drop.id));
  await finish('2031-06-10T09:00:00-04:00');
  await placeAt(book, state, '2031-06-10T14:15:00-04:00');
  await finish('2031-06-10T16:00:00-04:00');
  await placeAt(book, state, '2031-06-11T08:00:00-04:00');
  await finish('2031-06-11T10:00:00-04:00');

  const summaries = pastTripSummaries(await run(pastIn(book)));

  expect(
    summaries.map(({ dates, startTime, dropCount }) => ({
      dates,
      startTime,
      dropCount
    }))
  ).toEqual([
    {
      dates: 'Wednesday, June 11, 2031',
      startTime: null,
      dropCount: '1 drop'
    },
    {
      dates: 'Tuesday, June 10, 2031',
      startTime: '2:15 PM',
      dropCount: '1 drop'
    },
    {
      dates: 'Tuesday, June 10, 2031',
      startTime: '6:05 AM',
      dropCount: '2 drops'
    }
  ]);
});

it('upgrades a version 1 database with its stored trips kept, and starts its sync outbox empty', async () => {
  const { idb, open } = harness();
  const db = await request(() => {
    const opening = idb.open('krab', 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore('trips', { keyPath: 'id' });
    };
    return opening;
  });
  const stored: Trip = {
    id: 'stored-trip',
    startedAt: T0,
    endedAt: T0 + 60_000,
    gear: [],
    drops: [],
    next: { pot: 1, net: 1 }
  };
  await request(() =>
    db.transaction('trips', 'readwrite').objectStore('trips').put(stored)
  );
  db.close();

  const book = await open();

  expect(await run(pastIn(book))).toEqual([stored]);
  expect(await run(book.sync.readSyncState())).toEqual({
    owner: null,
    cursor: 0,
    outbox: [],
    missing: 0
  });
});

const abortNextSyncWrite = () => {
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put');
  spy.mockImplementationOnce(function (this: IDBObjectStore, ...args) {
    spy.mockRestore();
    const write = this.put(...args);
    if (this.name !== 'sync') abortNextSyncWrite();
    else
      write.addEventListener('success', () => {
        this.transaction.abort();
      });
    return write;
  });
};

it('queues each committed trip write and delete for sync and rolls both back on failure', async () => {
  const { open } = harness();
  const book = await open();
  const placed = await place(book, 'pot');
  const tripId = placed.trip.id;
  const queued = await run(book.sync.readSyncState());
  expect(queued.outbox).toMatchObject([{ tripId, trip: placed.trip }]);

  abortNextSyncWrite();
  const failed = await run(Effect.flip(book.placeDrop({ kind: 'net' }).result));
  expect(failed._tag).toBe('DropNotSaved');
  expect(await run(book.sync.readSyncState())).toEqual(queued);

  abortNextSyncWrite();
  const undo = book.undoDrop(placed.drop.id);
  expect((await run(Effect.flip(undo)))._tag).toBe('StorageFailed');
  expect(await run(book.sync.readSyncState())).toEqual(queued);
  expect(await run(activeIn(book))).toEqual(placed.trip);

  await run(undo);
  const { outbox } = await run(book.sync.readSyncState());
  expect(outbox).toMatchObject([{ tripId, trip: null }]);
  expect(outbox[0].generation).toBeGreaterThan(queued.outbox[0].generation);
  expect(await run(activeIn(book))).toBeNull();
});

it('acknowledges a pushed trip only while it is unchanged since the push, so a later edit stays queued through its own echo', async () => {
  const { open } = harness();
  const book = await open();
  const placed = await place(book, 'pot');
  const [sent] = (await run(book.sync.readSyncState())).outbox;
  assert(sent);
  await place(book, 'net');

  await run(
    book.sync.ackSyncBatch([
      { tripId: sent.tripId, generation: sent.generation, serverRevision: 7 }
    ])
  );
  await run(
    book.sync.applyRemoteSync({
      changes: [{ tripId: sent.tripId, serverRevision: 7, trip: placed.trip }],
      cursor: 7,
      merge: (_, remote) => remote
    })
  );
  const [edited] = (await run(book.sync.readSyncState())).outbox;
  assert(edited);
  await run(
    book.sync.ackSyncBatch([
      {
        tripId: edited.tripId,
        generation: edited.generation,
        serverRevision: 8
      }
    ])
  );

  expect(edited).toMatchObject({
    tripId: placed.trip.id,
    expectedRevision: 7
  });
  expect(edited.trip?.drops).toHaveLength(2);
  expect((await run(book.sync.readSyncState())).outbox).toEqual([]);
});

it('applies remote trips, a tombstone and the cursor in one write and shows only the committed merge', async () => {
  const shown = vi.fn();
  const { open } = harness(shown);
  const book = await open();
  const { trip } = await place(book, 'pot');
  const gone: Trip = {
    id: 'gone',
    startedAt: T0 - 86_400_000,
    endedAt: T0,
    gear: [],
    drops: [],
    next: { pot: 1, net: 1 }
  };
  await run(
    book.sync.applyRemoteSync({
      changes: [{ tripId: gone.id, serverRevision: 1, trip: gone }],
      cursor: 1,
      merge: (mine) => mine
    })
  );
  const before = await run(book.sync.readSyncState());
  const past = { ...gone, id: 'past' };
  const ended = { ...trip, endedAt: T0 + 5 };
  const merge = vi.fn((mine: Trip, theirs: Trip) => ({
    ...mine,
    endedAt: theirs.endedAt
  }));
  const apply = book.sync.applyRemoteSync({
    changes: [
      { tripId: gone.id, serverRevision: 2, trip: null },
      { tripId: past.id, serverRevision: 3, trip: past },
      { tripId: trip.id, serverRevision: 4, trip: ended }
    ],
    cursor: 4,
    merge
  });

  shown.mockClear();
  abortNextSyncWrite();
  expect((await run(Effect.flip(apply)))._tag).toBe('StorageFailed');
  expect(shown).not.toHaveBeenCalled();
  expect(await run(book.trips())).toEqual({ active: trip, past: [gone] });
  expect(await run(book.sync.readSyncState())).toEqual(before);

  shown.mockClear();
  merge.mockClear();
  await run(apply);
  const committed = { active: null, past: [ended, past] };
  expect(shown.mock.calls).toEqual([
    [committed, { records: [], activeUnreadable: false }]
  ]);
  expect(merge.mock.calls).toEqual([[trip, ended]]);
  expect(await run(book.sync.readSyncState())).toMatchObject({
    cursor: 4,
    outbox: [],
    missing: 0
  });
  expect(await run(book.trips())).toEqual(committed);
});

const idsOf = (trip: Trip | null | undefined) =>
  trip?.drops.map(({ id, collectedAt }) => [id, collectedAt !== null]);

it('starts one shared trip when two tabs place their first drops at the same time', async () => {
  const { open } = withoutLocation();
  const tabA = await open();
  const tabB = await open();

  const [a, b] = await Promise.all([place(tabA, 'pot'), place(tabB, 'net')]);
  const trips = await run((await open()).trips());

  expect(b.trip.id).toBe(a.trip.id);
  expect(trips.past).toEqual([]);
  expect(idsOf(trips.active)).toEqual([
    [a.drop.id, false],
    [b.drop.id, false]
  ]);
});

it('keeps a drop another tab added between two changes this tab makes to the active trip', async () => {
  const { open } = withoutLocation();
  const tabA = await open();
  const first = await place(tabA, 'pot');
  const second = await place(tabA, 'pot');
  const tabB = await open();

  await run(tabA.collect(first.drop.id));
  const foreign = await place(tabB, 'net');
  await run(tabA.collect(second.drop.id));

  expect(idsOf(await run(activeIn(await open())))).toEqual([
    [first.drop.id, true],
    [second.drop.id, true],
    [foreign.drop.id, false]
  ]);
});

it('never brings back a past trip another tab deleted when this tab saves next, and then shows it gone', async () => {
  const shown: Trips[] = [];
  const { open, advance } = withoutLocation();
  const tabA = await open({ stored: (trips) => shown.push(trips) });
  const past = await place(tabA, 'pot');
  await run(tabA.endTrip(past.trip.id));
  advance(86_400_000);
  const active = await place(tabA, 'net');
  const tabB = await open();

  await run(tabB.deleteTrip(past.trip.id));
  await run(tabA.collect(active.drop.id));

  expect(await run(pastIn(await open()))).toEqual([]);
  await vi.waitFor(() => {
    expect(shown.at(-1)?.past).toEqual([]);
  });
  expect(idsOf(shown.at(-1)?.active)).toEqual([[active.drop.id, true]]);
});

it('read cost: acknowledging a sync batch and resetting sync scan no trips and show nothing', async () => {
  let shown = 0;
  const { open } = harness(() => {
    shown += 1;
  });
  const book = await open();
  await place(book, 'pot');
  const [sent] = (await run(book.sync.readSyncState())).outbox;
  assert(sent);
  const before = shown;
  const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');

  const left = await run(
    book.sync.ackSyncBatch([
      { tripId: sent.tripId, generation: sent.generation, serverRevision: 3 }
    ])
  );
  await run(book.sync.resetSyncState('ana'));

  expect(getAll).not.toHaveBeenCalled();
  expect(shown).toBe(before);
  expect(left).toBe(0);
  expect(await run(book.sync.readSyncState())).toEqual({
    owner: 'ana',
    cursor: 0,
    outbox: [],
    missing: 0
  });
});

it('read cost: a change scans every trip before trips are shown or once another tab ended the active trip, and only the active trip once it is shown', async () => {
  const { open, attach, advance } = withoutLocation();
  vi.stubGlobal('BroadcastChannel', undefined);
  const tabA = await open();
  const first = await place(tabA, 'pot');
  const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');
  const reads = async <A, E>(effect: Effect.Effect<A, E>) => {
    const before = getAll.mock.calls.length;
    const result = await run(effect);
    return { result, reads: getAll.mock.calls.length - before };
  };

  const cold = attach();
  const unshown = await reads(cold.collect(first.drop.id));
  const shown = await reads(tabA.undoCollect(first.drop.id));
  const finish = await reads(cold.endTrip(first.trip.id));
  expect(finish.reads).toBe(0);
  advance(60_000);
  const started = await place(cold, 'net');
  const ended = await reads(tabA.placeDrop({ kind: 'pot' }).result);
  const trips = await run((await open()).trips());

  expect([unshown.reads, shown.reads, ended.reads]).toEqual([1, 0, 1]);
  expect(shown.result.changed).toBe(true);
  expect(ended.result.trip.id).toBe(started.trip.id);
  expect(trips.past.map(({ id }) => id)).toEqual([first.trip.id]);
  expect(idsOf(trips.active)).toEqual([
    [started.drop.id, false],
    [ended.result.drop.id, false]
  ]);
});

const HOUR_MS = 3_600_000;

type RecordState = 'wet' | 'lifted' | 'collected';

const recorded = (
  id: string,
  gearId: string,
  hour: number,
  state: RecordState,
  moved = false
): Drop => {
  const placedAt = T0 + hour * HOUR_MS;
  const base = {
    id,
    gearId,
    placedAt,
    position: null,
    noPosition: 'skipped' as const,
    label: '',
    bait: '',
    depthFt: null,
    notes: '',
    ...(moved && {
      moves: [
        {
          placedAt: placedAt - HOUR_MS,
          position: null,
          noPosition: 'skipped' as const
        }
      ]
    })
  };
  if (state === 'lifted')
    return {
      ...base,
      liftId: `lift-${id}`,
      liftedAt: placedAt + HOUR_MS,
      collectedAt: null,
      catch: null
    };
  if (state === 'collected')
    return { ...base, collectedAt: placedAt + HOUR_MS, catch: null };
  return { ...base, collectedAt: null, catch: null };
};

const mixedHistory: Trip = {
  id: 'mixed',
  startedAt: T0,
  endedAt: null,
  next: { pot: 6, net: 2 },
  gear: [
    { id: 'alder-pot', kind: 'pot', number: 1, code: 'Alder' },
    { id: 'alder-net', kind: 'net', number: 1, code: 'alder ' },
    { id: 'plain', kind: 'pot', number: 3 },
    { id: 'birch', kind: 'pot', number: 4, code: 'Birch' },
    { id: 'cedar', kind: 'pot', number: 5, code: 'Cedar' }
  ],
  drops: [
    recorded('alder-lifted', 'alder-pot', 0, 'lifted'),
    recorded('alder-collected', 'alder-net', 3, 'collected'),
    recorded('plain-first', 'plain', 4, 'lifted'),
    recorded('plain-again', 'plain', 6, 'lifted'),
    recorded('birch-lifted', 'birch', 7, 'lifted'),
    recorded('birch-wet', 'birch', 9, 'wet'),
    recorded('missing-gear', 'gone', 10, 'lifted'),
    recorded('cedar-moved', 'cedar', 30, 'lifted', true)
  ]
};

it.each([
  ['alder-lifted', false, false],
  ['alder-collected', true, false],
  ['plain-first', false, false],
  ['plain-again', true, true],
  ['birch-lifted', false, false],
  ['birch-wet', false, false],
  ['missing-gear', true, true],
  ['cedar-moved', true, true]
])(
  'in a mixed history, %s can drop again: %s, and can undo its lift: %s',
  (id, again, undoLift) => {
    const drop = mixedHistory.drops.find((item) => item.id === id);
    assert(drop);
    expect(canDropAgain(mixedHistory, drop)).toBe(again);
    expect(canUndoLift(mixedHistory, drop)).toBe(undoLift);
    const ended = { ...mixedHistory, endedAt: T0 + 40 * HOUR_MS };
    expect([canDropAgain(ended, drop), canUndoLift(ended, drop)]).toEqual([
      false,
      false
    ]);
  }
);

it('lists only the latest lifted drop of each named or unnamed gear aboard, by day, and follows a changed trip', () => {
  const at = T0 + 40 * HOUR_MS;
  const aboard = (trip: Trip) =>
    activeGear(trip, SEA, at, 'all').aboard.map(({ drop, name, day }) => [
      drop.id,
      name,
      day?.text ?? null
    ]);
  expect(aboard(mixedHistory)).toEqual([
    ['plain-again', 'Pot 3', 'Day 1'],
    ['cedar-moved', 'Cedar', 'Day 2']
  ]);
  const later = mixedHistory.drops.find((drop) => drop.id === 'plain-again');
  assert(later);
  expect(canDropAgain(mixedHistory, later, later.placedAt)).toBe(false);

  const birchOut = {
    ...mixedHistory,
    drops: mixedHistory.drops.filter((drop) => drop.id !== 'birch-wet')
  };
  expect(aboard(birchOut)).toEqual([
    ['plain-again', 'Pot 3', 'Day 1'],
    ['birch-lifted', 'Birch', 'Day 1'],
    ['cedar-moved', 'Cedar', 'Day 2']
  ]);
  expect(aboard({ ...birchOut, endedAt: at })).toEqual([]);
  expect(activeGear(mixedHistory, SEA, at, 'today')).toMatchObject({
    multiDay: true,
    collectedCount: 1,
    counts: { inWater: '1 in the water', collected: '1 collected' }
  });
});

it('dates and lists a trip with 200,000 drops', () => {
  const drops = Array.from({ length: 200_000 }, (_, index) =>
    recorded(`drop-${String(index)}`, 'plain', index / 1000, 'collected')
  );
  const huge = { ...mixedHistory, drops, endedAt: T0 + 300 * HOUR_MS };
  expect(pastTripSummaries([huge])[0]?.dropCount).toBe('200000 drops');
  expect(
    activeGear({ ...huge, endedAt: null }, SEA, T0, 'all').collectedCount
  ).toBe(200_000);
});

it('restores an absent mark without moving gear and persists its alarm through reopen and move undo', async () => {
  const setup = harness();
  setup.state.denied = true;
  setup.state.fix = null;
  const book = await setup.open();
  const { trip, drop } = await place(book, 'pot');
  const adjust = async (d: Drop, change: Parameters<typeof adjustment>[1]) =>
    (
      await run(
        book.adjustSoak(trip.id, adjustment(d, change, setup.state.now))
      )
    ).drops[0];
  const alarm = await adjust(drop, { type: 'alarm', minutes: 30 });
  const fix = {
    type: 'correction',
    lat: 0,
    lon: -140,
    reason: 'Missed fix'
  } as const;
  const corrected = await adjust(alarm, fix);
  const changed = await adjust(corrected, {
    ...fix,
    lat: 2,
    reason: 'Wrong latitude'
  });
  const reopened = await run(activeIn(await setup.open()));
  expect(reopened?.drops).toEqual([changed]);
  expect(changed).toMatchObject({
    placedAt: T0,
    position: { lat: 2, lon: -140 },
    correction: {
      original: { position: null, noPosition: drop.noPosition },
      reason: 'Wrong latitude'
    }
  });
  expect(changed.moves).toBeUndefined();
  expect(alarmTime(changed)).toBe(T0 + 1800000);
  const restored = await adjust(changed, { type: 'restore' });
  expect(restored.position).toBeNull();
  expect(restored.noPosition).toBe(drop.noPosition);
  setup.state.denied = false;
  setup.advance(60000);
  setup.report({ ...SEA, accuracyM: 3, at: setup.state.now });
  const { trip: moved, move } = await run(book.moveDrop(drop.id));
  expect(moved.drops[0].alarm).toBeUndefined();
  expect(moved.drops[0].correction).toBeUndefined();
  expect(
    await run(
      Effect.flip(
        book.adjustSoak(trip.id, adjustment(restored, fix, setup.state.now))
      )
    )
  ).toMatchObject({ _tag: 'DropChanged' });
  await run(book.undoMove(move));
  expect((await run(activeIn(book)))?.drops).toEqual([restored]);
});

it.each(['replacement', 'alarm', 'correction'] as const)(
  'retained move undo cannot erase a later %s at the same time',
  async (later) => {
    const setup = harness();
    const book = await setup.open();
    const { drop } = await place(book, 'pot');
    const moved = await run(book.moveDrop(drop.id));
    if (later === 'replacement') {
      await run(book.undoMove(moved.move));
      await run(book.moveDrop(drop.id));
    } else {
      const change =
        later === 'alarm'
          ? { type: later, minutes: 30 }
          : { type: later, lat: 1, lon: -140, reason: 'Wrong mark' };
      await run(
        book.adjustSoak(
          moved.trip.id,
          adjustment(moved.trip.drops[0], change, setup.state.now)
        )
      );
    }
    const before = await run(activeIn(book));
    expect((await run(Effect.flip(book.undoMove(moved.move))))._tag).toBe(
      'MovedSince'
    );
    expect(await run(activeIn(book))).toEqual(before);
  }
);

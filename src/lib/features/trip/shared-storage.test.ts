import { Deferred, Effect, Result } from 'effect';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import {
  archiveTripIdFor,
  createGuestId,
  createGuestToken,
  decodeTrip,
  EMPTY_SHARED_STATE,
  guestArchiveOwnerOf,
  isArchiveOwnedBy,
  isArchiveTripId,
  isForeignArchive,
  isGuestArchiveTripId,
  isGuestOwner,
  isProvisionalArchiveFor,
  NO_DETAILS,
  sharedProvisionalArchiveTripId,
  tripBook,
  ZERO_FIELD_REVS,
  type Fix,
  type GuestCredential,
  type PositionSource,
  type SharedLocalState,
  type SharedOp,
  type SharedSessionMeta,
  type SharedSnapshotSession,
  type TripBook,
  type Trips
} from './index';
import { buildConfirmedState } from './shared-reducer';

const T0 = Date.UTC(2026, 7, 1, 14, 0, 0);
const FIX: Fix = { lat: 47.61, lon: -122.4, accuracyM: 5, at: T0 };

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const flip = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.flip(effect));

const makePositions = (initial: Fix | null = FIX) => {
  let latest: Fix | null = initial;
  let listeners: (() => void)[] = [];
  const source: PositionSource = {
    latest: () => latest,
    denied: () => false,
    subscribe: (listener) => {
      listeners = [...listeners, listener];
      return () => {
        listeners = listeners.filter((other) => other !== listener);
      };
    }
  };
  return {
    source,
    push: (fix: Fix | null) => {
      latest = fix;
      for (const listener of listeners) listener();
    }
  };
};

const makeClock = (start = T0) => {
  let now = start;
  const sleepers: Deferred.Deferred<undefined>[] = [];
  return {
    clock: {
      now: () => now,
      sleepUntil: () => {
        const wait = Deferred.makeUnsafe<undefined>();
        sleepers.push(wait);
        return Effect.asVoid(Deferred.await(wait));
      }
    },
    setNow: (value: number) => {
      now = value;
    },
    wakeAll: () => {
      for (const wait of sleepers) {
        Deferred.doneUnsafe(wait, Effect.succeed(undefined));
      }
    }
  };
};

const activeDropIds = (trips: Trips | undefined) =>
  trips?.active?.drops.map((drop) => drop.id) ?? [];

const snapshotSession = (
  sessionId: string,
  overrides: Partial<SharedSnapshotSession> = {}
): SharedSnapshotSession => ({
  sessionId,
  hostUserId: 'userA',
  startedAt: T0,
  endedAt: null,
  rev: 0,
  memberRev: 1,
  rosterRev: 0,
  inviteCode: 'ABCDEF',
  inviteExpiresAt: T0 + 86_400_000,
  nextPot: 1,
  nextNet: 1,
  approxBytes: 256,
  role: 'host',
  membershipGen: 1,
  displayName: 'Host',
  ...overrides
});

const sessionMeta = (
  sessionId: string,
  overrides: Partial<SharedSessionMeta> = {}
): SharedSessionMeta => ({
  sessionId,
  hostUserId: 'userA',
  startedAt: T0,
  endedAt: null,
  rev: 0,
  memberRev: 1,
  rosterRev: 0,
  inviteCode: 'ABCDEF',
  inviteExpiresAt: T0 + 86_400_000,
  role: 'host',
  membershipGen: 1,
  displayName: 'Host',
  memberCount: 1,
  ...overrides
});

const placeDropOp = (
  dropId: string,
  gearId: string,
  overrides: Partial<Extract<SharedOp, { type: 'placeDrop' }>> = {}
): Extract<SharedOp, { type: 'placeDrop' }> => ({
  type: 'placeDrop',
  dropId,
  gearId,
  kind: 'pot',
  placedAt: T0 + 1_000,
  position: { lat: 47.61, lon: -122.4, accuracyM: 5 },
  noPosition: null,
  label: '',
  bait: 'Chicken',
  depthFt: 45,
  notes: '',
  ...overrides
});

const openRawDb = (idb: IDBFactory) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = idb.open('krab');
    req.onsuccess = () => {
      resolve(req.result);
    };
    req.onerror = () => {
      reject(req.error ?? new Error('open failed'));
    };
  });

const readSyncKey = (db: IDBDatabase, key: string) =>
  new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction(['sync'], 'readonly');
    const req = tx.objectStore('sync').get(key);
    req.onsuccess = () => {
      resolve(req.result);
    };
    req.onerror = () => {
      reject(req.error ?? new Error('read failed'));
    };
  });

const makeBook = (
  idb: IDBFactory,
  options?: {
    owner?: string | null;
    positions?: PositionSource;
    clock?: ReturnType<typeof makeClock>['clock'];
  }
) => {
  const seenTrips: Trips[] = [];
  const seenShared: SharedLocalState[] = [];
  const queuedCounts: number[] = [];
  const pos = options?.positions ?? makePositions().source;
  const clk = options?.clock ?? makeClock().clock;
  const book: TripBook = tripBook({
    idb,
    positions: pos,
    clock: clk,
    owner: options?.owner,
    stored: (trips) => {
      seenTrips.push(trips);
    },
    queued: (count) => {
      queuedCounts.push(count);
    }
  });
  book.shared.subscribe((state) => {
    seenShared.push(state);
  });
  return { book, seenTrips, seenShared, queuedCounts };
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('keeps IndexedDB strictly at version 2 and stores shared state under sync["shared"]', async () => {
  const idb = new IDBFactory();
  const { book } = makeBook(idb, { owner: 'userA' });
  const confirmed = buildConfirmedState(snapshotSession('s1'), [], []);
  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s1'),
      confirmed
    })
  );

  const db = await openRawDb(idb);
  expect(db.version).toBe(2);
  expect(
    [...db.objectStoreNames].toSorted((a, b) => a.localeCompare(b))
  ).toEqual(['sync', 'trips']);
  const stored = (await readSyncKey(db, 'shared')) as SharedLocalState;
  expect(stored.owner).toBe('userA');
  expect(stored.session?.sessionId).toBe('s1');
  db.close();
});

it('atomically refuses solo active-trip writes while shared is active, parks solo active trip, and still allows editing past trips', async () => {
  const idb = new IDBFactory();
  const { book, seenTrips } = makeBook(idb, { owner: 'userA' });

  const pastDrop = await run(book.placeDrop({ kind: 'pot' }).result);
  await run(book.endTrip(pastDrop.trip.id));

  const soloDrop = await run(
    book.placeDrop({ kind: 'pot', code: 'Solo1' }).result
  );
  const soloTripId = soloDrop.trip.id;

  const sharedSnap = snapshotSession('s-active');
  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-active'),
      confirmed: buildConfirmedState(sharedSnap, [], [])
    })
  );

  const visible = await run(book.trips());
  expect(visible.active?.id).toBe('s-active');
  expect(visible.past.map((trip) => trip.id)).toEqual([pastDrop.trip.id]);
  expect(seenTrips.at(-1)?.active?.id).toBe('s-active');

  expect((await flip(book.collect(soloDrop.drop.id)))._tag).toBe(
    'SharedSessionActive'
  );
  expect((await flip(book.lift(soloDrop.drop.id)))._tag).toBe(
    'SharedSessionActive'
  );
  expect((await flip(book.undoCollect(soloDrop.drop.id)))._tag).toBe(
    'SharedSessionActive'
  );
  expect((await flip(book.undoLift(soloDrop.drop.id)))._tag).toBe(
    'SharedSessionActive'
  );
  expect((await flip(book.moveDrop(soloDrop.drop.id)))._tag).toBe(
    'SharedSessionActive'
  );
  expect(
    (
      await flip(
        book.undoMove({
          dropId: soloDrop.drop.id,
          placementId: 'solo-move',
          placedAt: T0,
          moves: 1
        })
      )
    )._tag
  ).toBe('SharedSessionActive');
  expect(
    (await flip(book.reassign(soloDrop.drop.id, 'Solo2', null)))._tag
  ).toBe('SharedSessionActive');
  expect((await flip(book.undoDrop(soloDrop.drop.id)))._tag).toBe(
    'SharedSessionActive'
  );
  expect(
    (
      await flip(
        book.saveDrop(
          soloDrop.drop.id,
          { details: { ...NO_DETAILS, notes: 'blocked' }, catch: null },
          null
        )
      )
    )._tag
  ).toBe('SharedSessionActive');
  expect((await flip(book.deleteDrop(soloDrop.drop.id)))._tag).toBe(
    'SharedSessionActive'
  );
  expect(
    (
      await flip(
        book.restoreDrop({
          trip: {
            id: soloTripId,
            startedAt: T0,
            endedAt: null,
            next: { pot: 2, net: 1 }
          },
          drop: soloDrop.drop,
          gear: soloDrop.trip.gear[0]
        })
      )
    )._tag
  ).toBe('SharedSessionActive');
  expect((await flip(book.endTrip(soloTripId)))._tag).toBe(
    'SharedSessionActive'
  );

  const editedPast = await run(
    book.saveDrop(
      pastDrop.drop.id,
      { details: { ...NO_DETAILS, notes: 'past edit ok' }, catch: null },
      null
    )
  );
  expect(editedPast.trip.drops[0]?.notes).toBe('past edit ok');

  await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-active',
      reason: 'ended',
      endedAt: T0 + 10_000
    })
  );

  const afterEnd = await run(book.trips());
  expect(afterEnd.active?.id).toBe(soloTripId);
  expect(afterEnd.active?.drops).toHaveLength(1);
});

it('enforces strict confirmed monotonicity, zero 1-frame flicker on ok ack, and zero out-of-band patching on conflict', async () => {
  const idb = new IDBFactory();
  const { book } = makeBook(idb, { owner: 'userA' });

  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-mono'),
      confirmed: buildConfirmedState(snapshotSession('s-mono'), [], [])
    })
  );

  const op1 = placeDropOp('d1', 'g1', { notes: 'local-1' });
  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-mono',
      membershipGen: 1,
      opId: 'op-1',
      op: op1,
      createdAt: T0 + 1_000
    })
  );

  await run(
    book.shared.recordOpResults({
      owner: 'userA',
      sessionId: 's-mono',
      membershipGen: 1,
      results: [
        { opId: 'op-1', kind: 'ok', rev: 1, dropId: 'd1', gearId: 'g1' }
      ],
      now: T0 + 2_000
    })
  );

  const afterAck = await run(book.shared.read());
  expect(afterAck.confirmed?.rev).toBe(0);
  expect(afterAck.outbox).toHaveLength(1);
  expect(afterAck.outbox[0]?.ackedRev).toBe(1);
  expect((await run(book.trips())).active?.drops.map((d) => d.id)).toEqual([
    'd1'
  ]);

  const gapAttempt = await run(
    book.shared.applyRemoteOps({
      owner: 'userA',
      sessionId: 's-mono',
      ops: [
        {
          rev: 2,
          opId: 'op-2',
          actorId: 'userB',
          op: {
            type: 'editDrop',
            dropId: 'd1',
            patch: { notes: 'partner' },
            baseFieldRevs: { notes: 0 }
          }
        }
      ]
    })
  );
  expect(gapAttempt.applied).toBe(0);
  expect(gapAttempt.gap).toBe(true);
  expect(gapAttempt.state.confirmed?.rev).toBe(0);

  const landed1 = await run(
    book.shared.applyRemoteOps({
      owner: 'userA',
      sessionId: 's-mono',
      ops: [{ rev: 1, opId: 'op-1', actorId: 'userA', op: op1 }]
    })
  );
  expect(landed1.applied).toBe(1);
  expect(landed1.state.confirmed?.rev).toBe(1);
  expect(landed1.state.outbox).toEqual([]);

  const localEdit: SharedOp = {
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'mine-edit' },
    baseFieldRevs: { notes: 0 }
  };
  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-mono',
      membershipGen: 1,
      opId: 'op-conflict',
      op: localEdit,
      createdAt: T0 + 3_000
    })
  );

  const drop1 = landed1.state.confirmed?.drops.d1;
  expect(drop1).toBeDefined();
  if (!drop1) return;
  const serverDrop = {
    ...drop1,
    notes: 'partner-won',
    fieldRevs: { ...ZERO_FIELD_REVS, notes: 2 },
    rev: 2,
    updatedBy: 'userB'
  };
  const conflictRes = await run(
    book.shared.recordOpResults({
      owner: 'userA',
      sessionId: 's-mono',
      membershipGen: 1,
      results: [
        {
          opId: 'op-conflict',
          kind: 'conflict',
          conflictedFields: ['notes'],
          serverDrop
        }
      ],
      now: T0 + 4_000
    })
  );
  expect(conflictRes.needsPull).toBe(true);
  expect(conflictRes.state.confirmed?.rev).toBe(1);
  expect(conflictRes.state.confirmed?.drops.d1?.notes).toBe('local-1');
  expect(conflictRes.state.outbox[0]?.supersededAtRev).toBe(2);
  expect(conflictRes.state.conflicts).toHaveLength(1);
  expect(conflictRes.state.conflicts[0]?.owner).toBe('userA');
  expect((await run(book.trips())).active?.drops[0]?.notes).toBe('mine-edit');

  const landed2 = await run(
    book.shared.applyRemoteOps({
      owner: 'userA',
      sessionId: 's-mono',
      ops: [
        {
          rev: 2,
          opId: 'op-partner',
          actorId: 'userB',
          op: {
            type: 'editDrop',
            dropId: 'd1',
            patch: { notes: 'partner-won' },
            baseFieldRevs: { notes: 0 }
          }
        }
      ]
    })
  );
  expect(landed2.state.confirmed?.rev).toBe(2);
  expect(landed2.state.outbox).toEqual([]);
  expect((await run(book.trips())).active?.drops[0]?.notes).toBe('partner-won');

  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-mono',
      membershipGen: 1,
      opId: 'op-noop',
      op: { type: 'deleteDrop', dropId: 'd1' },
      createdAt: T0 + 5_000
    })
  );
  const noopRes = await run(
    book.shared.recordOpResults({
      owner: 'userA',
      sessionId: 's-mono',
      membershipGen: 1,
      results: [
        { opId: 'op-noop', kind: 'ok', rev: 2, dropId: 'd1', noop: true }
      ],
      now: T0 + 5_500
    })
  );
  expect(noopRes.state.outbox).toEqual([]);
});

it('isolates ownedArchives, conflicts, and recovery across Account A and Account B including solo sync', async () => {
  const idb = new IDBFactory();
  const { book } = makeBook(idb, { owner: 'userA' });
  await run(book.sync.resetSyncState('userA'));

  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-iso'),
      confirmed: buildConfirmedState(snapshotSession('s-iso'), [], [])
    })
  );
  const op1 = placeDropOp('d1', 'g1');
  const moveOp: SharedOp = {
    type: 'moveDrop',
    dropId: 'd1',
    moveId: 'mv-1',
    at: T0 + 5_000,
    position: { lat: 47.62, lon: -122.41, accuracyM: 4 }
  };
  await run(
    book.shared.applyRemoteOps({
      owner: 'userA',
      sessionId: 's-iso',
      ops: [
        { rev: 1, opId: 'o1', actorId: 'userA', op: op1 },
        { rev: 2, opId: 'o2', actorId: 'userA', op: moveOp }
      ]
    })
  );
  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-iso',
      membershipGen: 1,
      opId: 'unsent-a',
      op: {
        type: 'editDrop',
        dropId: 'd1',
        patch: { notes: 'unsent' },
        baseFieldRevs: { notes: 0 }
      },
      createdAt: T0 + 6_000
    })
  );

  const finalized = await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-iso',
      reason: 'ended',
      endedAt: T0 + 10_000
    })
  );
  const archiveId = archiveTripIdFor('s-iso', 'userA');
  expect(finalized.archivedTripId).toBe(archiveId);
  expect(finalized.state.recovery.map((item) => item.owner)).toEqual(['userA']);

  const tripsA = await run(book.trips());
  expect(tripsA.past.map((trip) => trip.id)).toEqual([archiveId]);
  const archivedTrip = tripsA.past[0];
  expect(archivedTrip).toBeDefined();
  expect(Result.isSuccess(decodeTrip(archivedTrip))).toBe(true);
  expect(archivedTrip.drops[0]?.moves?.[0]).toBeDefined();
  expect('moveId' in (archivedTrip.drops[0]?.moves?.[0] ?? {})).toBe(false);

  await run(book.shared.setOwner('userB'));
  await run(book.sync.resetSyncState('userB'));

  const tripsB = await run(book.trips());
  expect(tripsB.past).toEqual([]);

  const enqueuedB = await run(book.sync.enqueueAllTripsForSync());
  expect(enqueuedB).toBe(0);
  const syncSnapB = await run(book.sync.readSyncState());
  expect(syncSnapB.outbox.map((item) => item.tripId)).not.toContain(archiveId);

  await run(
    book.sync.applyRemoteSync({
      changes: [],
      cursor: 1,
      merge: (local) => local
    })
  );
  await run(book.deleteTrip(archiveId));

  await run(book.shared.setOwner('userA'));
  await run(book.sync.resetSyncState('userA'));
  const tripsAReturned = await run(book.trips());
  expect(tripsAReturned.past.map((trip) => trip.id)).toEqual([archiveId]);

  await run(book.deleteTrip(archiveId));
  expect((await run(book.trips())).past).toEqual([]);

  const reFinalize = await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-iso',
      reason: 'ended',
      endedAt: T0 + 20_000,
      confirmed: finalized.state.confirmed ?? undefined
    })
  );
  expect(reFinalize.archivedTripId).toBeNull();
  expect((await run(book.trips())).past).toEqual([]);
});

it('projects active shared trip offline on reload using remembered sync.owner', async () => {
  const idb = new IDBFactory();
  const first = makeBook(idb, { owner: 'userA' });
  await run(first.book.sync.resetSyncState('userA'));
  await run(
    first.book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-offline'),
      confirmed: buildConfirmedState(snapshotSession('s-offline'), [], [])
    })
  );
  await run(
    first.book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-offline',
      membershipGen: 1,
      opId: 'o1',
      op: placeDropOp('d1', 'g1'),
      createdAt: T0 + 1_000
    })
  );

  const reloaded = makeBook(idb);
  const visible = await run(reloaded.book.trips());
  expect(visible.active?.id).toBe('s-offline');
  expect(visible.active?.drops.map((drop) => drop.id)).toEqual(['d1']);
});

it('guards drop.ts placement and Retry against remote session end and solo-vs-shared race', async () => {
  const idb = new IDBFactory();
  const pos = makePositions(null);
  const clk = makeClock();
  const { book } = makeBook(idb, {
    owner: 'userA',
    positions: pos.source,
    clock: clk.clock
  });

  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-guard'),
      confirmed: buildConfirmedState(snapshotSession('s-guard'), [], [])
    })
  );
  await run(book.trips());

  const waiting = book.placeDrop({ kind: 'pot' });
  expect(waiting.phase()).toBe('acquiring');

  await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-guard',
      reason: 'ended',
      endedAt: T0 + 2_000
    })
  );

  pos.push({ ...FIX, at: T0 + 500 });
  const err = await flip(waiting.result);
  expect(err._tag).toBe('SharedSessionEnded');
  expect((await run(book.trips())).active).toBeNull();

  const soloPos = makePositions(null);
  const soloBook = makeBook(idb, {
    owner: 'userA',
    positions: soloPos.source,
    clock: clk.clock
  }).book;
  await run(soloBook.trips());
  const soloWaiting = soloBook.placeDrop({ kind: 'net' });
  expect(soloWaiting.phase()).toBe('acquiring');

  await run(
    soloBook.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-race'),
      confirmed: buildConfirmedState(snapshotSession('s-race'), [], [])
    })
  );
  soloPos.push({ ...FIX, at: T0 + 1_000 });
  const raceErr = await flip(soloWaiting.result);
  expect(raceErr._tag).toBe('SharedSessionActive');
});

it('fails DropNotSaved Retry with SharedSessionEnded if shared session ends before Retry runs', async () => {
  const realIdb = new IDBFactory();
  let failWrites = false;
  const bindProp = (owner: object, prop: string | symbol): unknown => {
    const value: unknown = Reflect.get(owner, prop);
    return typeof value === 'function'
      ? (...args: unknown[]): unknown => Reflect.apply(value, owner, args)
      : value;
  };
  const proxyIdb = {
    open: (name: string, version?: number) => {
      const req = realIdb.open(name, version);
      const wrapped = new Proxy(req, {
        get(target, prop) {
          if (prop === 'result') {
            const db = target.result;
            return new Proxy(db, {
              get(dbTarget, dbProp) {
                if (dbProp === 'transaction') {
                  return (
                    stores: string | string[],
                    mode?: IDBTransactionMode
                  ) => {
                    if (failWrites && mode === 'readwrite') {
                      const aborted = dbTarget.transaction(stores, mode);
                      aborted.abort();
                      return aborted;
                    }
                    return dbTarget.transaction(stores, mode);
                  };
                }
                return bindProp(dbTarget, dbProp);
              }
            });
          }
          return bindProp(target, prop);
        }
      });
      return wrapped;
    }
  } as unknown as IDBFactory;

  const { book } = makeBook(proxyIdb, { owner: 'userA' });
  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-retry-end'),
      confirmed: buildConfirmedState(snapshotSession('s-retry-end'), [], [])
    })
  );

  failWrites = true;
  const firstFail = await flip(book.placeDrop({ kind: 'pot' }).result);
  expect(firstFail._tag).toBe('DropNotSaved');
  if (firstFail._tag !== 'DropNotSaved') return;

  failWrites = false;
  await run(book.shared.setOwner('userB'));
  expect((await flip(book.retryDrop(firstFail.capture)))._tag).toBe(
    'TripChanged'
  );
  await run(book.shared.setOwner('userA'));
  await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-retry-end',
      reason: 'ended',
      endedAt: T0 + 3_000
    })
  );

  const retryFail = await flip(book.retryDrop(firstFail.capture));
  expect(retryFail._tag).toBe('SharedSessionEnded');
  expect((await run(book.trips())).active).toBeNull();
});

it('atomically handles promotion tombstone, join with solo end, and pendingTransition persistence', async () => {
  const idb = new IDBFactory();
  const { book } = makeBook(idb, { owner: 'userA' });
  await run(book.sync.resetSyncState('userA'));

  const solo = await run(book.placeDrop({ kind: 'pot' }).result);
  const syncBefore = await run(book.sync.readSyncState());
  await run(
    book.sync.ackSyncBatch([
      {
        tripId: solo.trip.id,
        generation: syncBefore.outbox[0]?.generation ?? 1,
        serverRevision: 1
      }
    ])
  );

  await run(
    book.shared.setPendingTransition({
      kind: 'promote',
      owner: 'userA',
      opId: 'op-promote',
      sessionId: 's-promoted',
      sourceSoloTripId: solo.trip.id,
      createdAt: T0 + 1_000
    })
  );
  expect((await run(book.shared.read())).pendingTransition?.kind).toBe(
    'promote'
  );

  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-promoted'),
      confirmed: buildConfirmedState(snapshotSession('s-promoted'), [], []),
      deleteSoloTripId: solo.trip.id
    })
  );

  const afterPromote = await run(book.shared.read());
  expect(afterPromote.pendingTransition).toBeNull();
  const syncAfterPromote = await run(book.sync.readSyncState());
  expect(syncAfterPromote.outbox).toEqual([
    expect.objectContaining({
      tripId: solo.trip.id,
      trip: null,
      expectedRevision: 1
    })
  ]);

  await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-promoted',
      reason: 'ended',
      endedAt: T0 + 2_000
    })
  );

  const solo2 = await run(book.placeDrop({ kind: 'net' }).result);
  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-joined', { role: 'member' }),
      confirmed: buildConfirmedState(
        snapshotSession('s-joined', { role: 'member' }),
        [],
        []
      ),
      endSoloTripId: solo2.trip.id,
      endSoloAt: T0 + 5_000
    })
  );

  const visible = await run(book.trips());
  expect(visible.active?.id).toBe('s-joined');
  expect(visible.past.map((trip) => trip.id)).toContain(solo2.trip.id);
});

it('broadcasts shared commits over BroadcastChannel so sibling tabs refresh both Trips and SharedLocalState', async () => {
  const channels: FakeChannel[] = [];
  class FakeChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    readonly name: string;
    constructor(name: string) {
      this.name = name;
      channels.push(this);
    }
    postMessage(data: unknown) {
      for (const peer of channels) {
        if (peer !== this && peer.name === this.name) {
          peer.onmessage?.({ data } as MessageEvent);
        }
      }
    }
    close() {
      const at = channels.indexOf(this);
      if (at >= 0) channels.splice(at, 1);
    }
  }
  vi.stubGlobal('BroadcastChannel', FakeChannel);

  const idb = new IDBFactory();
  const tabA = makeBook(idb, { owner: 'userA' });
  const tabB = makeBook(idb, { owner: 'userA' });
  await run(tabA.book.trips());
  await run(tabB.book.trips());

  await run(
    tabA.book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-tabs'),
      confirmed: buildConfirmedState(snapshotSession('s-tabs'), [], [])
    })
  );
  await run(
    tabA.book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-tabs',
      membershipGen: 1,
      opId: 'o1',
      op: placeDropOp('d-tab', 'g-tab'),
      createdAt: T0 + 1_000
    })
  );

  await vi.waitFor(() => {
    expect(tabB.seenTrips.at(-1)?.active?.id).toBe('s-tabs');
    expect(activeDropIds(tabB.seenTrips.at(-1))).toEqual(['d-tab']);
    expect(tabB.seenShared.at(-1)?.outbox).toHaveLength(1);
  });

  expect(EMPTY_SHARED_STATE.owner).toBeNull();
});

const archiveForOwner = async (owner: string, sessionId: string) => {
  const { book } = makeBook(new IDBFactory(), { owner });
  await run(book.sync.resetSyncState(owner));
  await run(
    book.shared.installSnapshot({
      owner,
      session: sessionMeta(sessionId, { hostUserId: owner }),
      confirmed: buildConfirmedState(
        snapshotSession(sessionId, { hostUserId: owner }),
        [],
        []
      )
    })
  );
  await run(
    book.shared.applyRemoteOps({
      owner,
      sessionId,
      ops: [
        {
          rev: 1,
          opId: `${sessionId}-o1`,
          actorId: owner,
          op: placeDropOp(`${sessionId}-d1`, `${sessionId}-g1`)
        }
      ]
    })
  );
  await run(
    book.shared.finalizeSession({
      owner,
      sessionId,
      reason: 'ended',
      endedAt: T0 + 9_000
    })
  );
  const archive = (await run(book.trips())).past[0];
  expect(archive.id).toBe(archiveTripIdFor(sessionId, owner));
  return archive;
};

it('records downloaded shared archives as owner-scoped so a second account on another device never sees or uploads them', async () => {
  const downloaded = await archiveForOwner('userA', 's-remote');

  const { book } = makeBook(new IDBFactory(), { owner: 'userA' });
  await run(book.sync.resetSyncState('userA'));
  await run(
    book.sync.applyRemoteSync({
      changes: [{ tripId: downloaded.id, serverRevision: 3, trip: downloaded }],
      cursor: 3,
      merge: (local) => local
    })
  );
  expect((await run(book.shared.read())).ownedArchives.userA).toEqual([
    downloaded.id
  ]);
  expect((await run(book.trips())).past.map((trip) => trip.id)).toEqual([
    downloaded.id
  ]);

  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-local'),
      confirmed: buildConfirmedState(snapshotSession('s-local'), [], [])
    })
  );
  await run(
    book.shared.applyRemoteOps({
      owner: 'userA',
      sessionId: 's-local',
      ops: [
        {
          rev: 1,
          opId: 'local-o1',
          actorId: 'userA',
          op: placeDropOp('local-d1', 'local-g1')
        }
      ]
    })
  );
  await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-local',
      reason: 'ended',
      endedAt: T0 + 9_500
    })
  );
  const localArchive = archiveTripIdFor('s-local', 'userA');
  expect(
    (await run(book.trips())).past.map((trip) => trip.id).toSorted()
  ).toEqual([downloaded.id, localArchive].toSorted());

  await run(book.shared.setOwner('userB'));
  await run(book.sync.resetSyncState('userB'));
  expect((await run(book.trips())).past).toEqual([]);
  expect(await run(book.sync.enqueueAllTripsForSync())).toBe(0);
  const outboxB = (await run(book.sync.readSyncState())).outbox;
  expect(outboxB.map((item) => item.tripId)).not.toContain(downloaded.id);
  expect(outboxB.map((item) => item.tripId)).not.toContain(localArchive);

  const unrecorded = await archiveForOwner('userA', 's-legacy');
  const legacy = makeBook(new IDBFactory(), { owner: 'userB' });
  await run(legacy.book.sync.resetSyncState('userB'));
  await run(
    legacy.book.sync.applyRemoteSync({
      changes: [{ tripId: unrecorded.id, serverRevision: 1, trip: unrecorded }],
      cursor: 1,
      merge: (local) => local
    })
  );
  expect((await run(legacy.book.trips())).past).toEqual([]);
  expect(await run(legacy.book.sync.enqueueAllTripsForSync())).toBe(0);
});

it('folds chained offline edits into one conflict so Reapply keeps the latest value, resends unconflicted fields, and keeps unresolved conflicts in recovery on finalize', async () => {
  const { book } = makeBook(new IDBFactory(), { owner: 'userA' });
  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-chain'),
      confirmed: buildConfirmedState(snapshotSession('s-chain'), [], [])
    })
  );
  await run(
    book.shared.applyRemoteOps({
      owner: 'userA',
      sessionId: 's-chain',
      ops: [
        {
          rev: 1,
          opId: 'o-place',
          actorId: 'userA',
          op: placeDropOp('d1', 'g1')
        }
      ]
    })
  );
  const enqueue = (opId: string, op: SharedOp) =>
    run(
      book.shared.enqueueOp({
        owner: 'userA',
        sessionId: 's-chain',
        membershipGen: 1,
        opId,
        op,
        createdAt: T0 + 2_000
      })
    );
  await enqueue('e-first', {
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'first' },
    baseFieldRevs: { notes: 0 }
  });
  await enqueue('e-second', {
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'second', bait: 'Squid' },
    baseFieldRevs: { notes: 0, bait: 0 }
  });
  const before = await run(book.shared.read());
  const serverDrop = before.confirmed?.drops.d1;
  if (!serverDrop) return;
  const partnerDrop = {
    ...serverDrop,
    notes: 'partner',
    rev: 2,
    fieldRevs: { ...serverDrop.fieldRevs, notes: 2 }
  };

  const recorded = await run(
    book.shared.recordOpResults({
      owner: 'userA',
      sessionId: 's-chain',
      membershipGen: 1,
      now: T0 + 3_000,
      results: [
        {
          opId: 'e-first',
          kind: 'conflict',
          conflictedFields: ['notes'],
          serverDrop: partnerDrop
        }
      ]
    })
  );
  expect(recorded.state.conflicts).toHaveLength(1);
  expect(recorded.state.conflicts[0]?.localPatch).toEqual({ notes: 'second' });
  const unsent = recorded.state.outbox.filter(
    (entry) =>
      entry.ackedRev === undefined && entry.supersededAtRev === undefined
  );
  expect(unsent.map((entry) => entry.op)).toEqual([
    {
      type: 'editDrop',
      dropId: 'd1',
      patch: { bait: 'Squid' },
      baseFieldRevs: { bait: 0 }
    }
  ]);

  const finalized = await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-chain',
      reason: 'ended',
      endedAt: T0 + 4_000
    })
  );
  expect(finalized.state.conflicts).toEqual([]);
  const recoveryById = new Map(
    finalized.state.recovery.map((item) => [item.id, item])
  );
  expect(recoveryById.get('e-first')).toMatchObject({
    reason: 'ended',
    detail: 'conflict',
    dropName: 'Pot 1'
  });
  expect(recoveryById.get('e-first')?.op).toMatchObject({
    patch: { notes: 'second' }
  });
  expect(recoveryById.get('e-second')).toMatchObject({ dropName: 'Pot 1' });
  expect(recoveryById.get('e-second')?.op).toMatchObject({
    patch: { bait: 'Squid' }
  });
});

it('blocks solo writes while a promotion is sending and keeps drops added outside the promoted snapshot', async () => {
  const { book } = makeBook(new IDBFactory(), { owner: 'userA' });
  await run(book.sync.resetSyncState('userA'));
  const first = await run(book.placeDrop({ kind: 'pot' }).result);
  const intent = {
    kind: 'promote',
    owner: 'userA',
    opId: 'op-promote',
    sessionId: 's-promote',
    sourceSoloTripId: first.trip.id,
    sourceDropIds: [first.drop.id],
    createdAt: T0 + 1_000
  } as const;

  await run(book.shared.setPendingTransition({ ...intent, sending: true }));
  expect((await flip(book.placeDrop({ kind: 'pot' }).result))._tag).toBe(
    'SharedSessionActive'
  );
  expect((await flip(book.collect(first.drop.id)))._tag).toBe(
    'SharedSessionActive'
  );

  await run(book.shared.setPendingTransition({ ...intent, sending: false }));
  const late = await run(book.placeDrop({ kind: 'pot' }).result);
  expect(late.trip.id).toBe(first.trip.id);

  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-promote'),
      confirmed: buildConfirmedState(snapshotSession('s-promote'), [], []),
      deleteSoloTripId: first.trip.id,
      sourceDropIds: [first.drop.id]
    })
  );
  const visible = await run(book.trips());
  expect(visible.active?.id).toBe('s-promote');
  const kept = visible.past.find((trip) => trip.id === first.trip.id);
  expect(kept?.drops.map((drop) => drop.id)).toEqual([late.drop.id]);
  expect(kept?.endedAt).not.toBeNull();
  const outbox = (await run(book.sync.readSyncState())).outbox;
  expect(outbox).toContainEqual(
    expect.objectContaining({ tripId: first.trip.id, trip: kept })
  );
});

it('rejects snapshot rollback, quarantines stale operations, and preserves later arrivals across discard and Undo', async () => {
  const { book } = makeBook(new IDBFactory(), { owner: 'userA' });
  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-gen'),
      confirmed: buildConfirmedState(snapshotSession('s-gen'), [], [])
    })
  );
  await run(
    book.shared.applyRemoteOps({
      owner: 'userA',
      sessionId: 's-gen',
      ops: [
        { rev: 1, opId: 'g-o1', actorId: 'userA', op: placeDropOp('d1', 'g1') },
        { rev: 2, opId: 'g-o2', actorId: 'userA', op: placeDropOp('d2', 'g2') }
      ]
    })
  );
  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-gen',
      membershipGen: 1,
      opId: 'gen1-edit',
      op: {
        type: 'editDrop',
        dropId: 'd1',
        patch: { notes: 'gen one' },
        baseFieldRevs: { notes: 0 }
      },
      createdAt: T0 + 5_000
    })
  );

  const rolledBack = await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-gen'),
      confirmed: buildConfirmedState(snapshotSession('s-gen'), [], [])
    })
  );
  expect(rolledBack.confirmed?.rev).toBe(2);
  expect(rolledBack.outbox.map((entry) => entry.opId)).toEqual(['gen1-edit']);

  const current = await run(book.shared.read());
  const drops = Object.values(current.confirmed?.drops ?? {}).filter(
    (drop) => drop !== undefined
  );
  const gear = Object.values(current.confirmed?.gear ?? {}).filter(
    (item) => item !== undefined
  );
  const regen = await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-gen', { rev: 2, membershipGen: 2 }),
      confirmed: buildConfirmedState(
        snapshotSession('s-gen', { rev: 2, membershipGen: 2 }),
        gear,
        drops
      ),
      now: T0 + 6_000
    })
  );
  expect(regen.confirmed?.rev).toBe(2);
  expect(regen.outbox).toEqual([]);
  expect(regen.recovery).toEqual([
    expect.objectContaining({
      id: 'gen1-edit',
      reason: 'rejected',
      detail: 'stale-membership',
      dropName: 'Pot 1'
    })
  ]);

  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-gen',
      membershipGen: 2,
      opId: 'gen2-edit',
      op: {
        type: 'editDrop',
        dropId: 'd2',
        patch: { notes: 'gen two' },
        baseFieldRevs: { notes: 0 }
      },
      createdAt: T0 + 7_000
    })
  );
  const quarantined = await run(
    book.shared.quarantineStaleOutbox({
      owner: 'userA',
      sessionId: 's-gen',
      membershipGen: 3,
      now: T0 + 8_000
    })
  );
  expect(quarantined.outbox).toEqual([]);
  expect(quarantined.recovery.map((item) => item.id)).toEqual([
    'gen1-edit',
    'gen2-edit'
  ]);

  const [reviewed] = regen.recovery;
  const recoveryIds = async () =>
    (await run(book.shared.read())).recovery.map((item) => item.id).sort();
  await run(book.shared.updateRecovery('userB', reviewed, 'discard'));
  expect(await recoveryIds()).toEqual(['gen1-edit', 'gen2-edit']);
  await run(book.shared.updateRecovery('userA', reviewed, 'discard'));
  expect(await recoveryIds()).toEqual(['gen2-edit']);
  await run(book.shared.updateRecovery(null, reviewed, 'restore'));
  expect(await recoveryIds()).toEqual(['gen2-edit']);
  await run(book.shared.updateRecovery('userA', reviewed, 'restore'));
  await run(book.shared.updateRecovery('userA', reviewed, 'restore'));
  expect(await recoveryIds()).toEqual(['gen1-edit', 'gen2-edit']);
});

it('preserves recoverable writes on not-found acks before requesting pullOps', async () => {
  const idb = new IDBFactory();
  const { book } = makeBook(idb, { owner: 'userA' });

  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-nf'),
      confirmed: buildConfirmedState(snapshotSession('s-nf'), [], [])
    })
  );
  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-nf',
      membershipGen: 1,
      opId: 'nf-edit-1',
      op: {
        type: 'editDrop',
        dropId: 'd-missing',
        patch: { notes: 'keeper spot' },
        baseFieldRevs: { notes: 0 }
      },
      createdAt: T0 + 1_000
    })
  );
  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-nf',
      membershipGen: 1,
      opId: 'nf-edit-2',
      op: {
        type: 'editDrop',
        dropId: 'd-missing',
        patch: { bait: 'herring' },
        baseFieldRevs: { bait: 0 }
      },
      createdAt: T0 + 2_000
    })
  );
  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-nf',
      membershipGen: 1,
      opId: 'nf-delete',
      op: {
        type: 'deleteDrop',
        dropId: 'd-missing-other'
      },
      createdAt: T0 + 3_000
    })
  );

  const recorded = await run(
    book.shared.recordOpResults({
      owner: 'userA',
      sessionId: 's-nf',
      membershipGen: 1,
      results: [
        { opId: 'nf-edit-1', kind: 'not-found' },
        { opId: 'nf-delete', kind: 'not-found' }
      ],
      now: T0 + 4_000
    })
  );

  expect(recorded.needsPull).toBe(true);
  expect(recorded.state.outbox).toEqual([]);
  expect(recorded.state.recovery).toEqual([
    expect.objectContaining({
      id: 'nf-edit-1',
      owner: 'userA',
      sessionId: 's-nf',
      reason: 'rejected',
      detail: 'not-found'
    }),
    expect.objectContaining({
      id: 'nf-edit-2',
      owner: 'userA',
      sessionId: 's-nf',
      reason: 'rejected'
    })
  ]);
});

it('preserves prior owner unsent outbox, unresolved conflicts, and last-known archive on cross-owner snapshot install', async () => {
  const idb = new IDBFactory();
  const { book } = makeBook(idb, { owner: 'userA' });
  await run(book.sync.resetSyncState('userA'));

  await run(
    book.shared.installSnapshot({
      owner: 'userC',
      session: sessionMeta('s-user-c'),
      confirmed: buildConfirmedState(snapshotSession('s-user-c'), [], [])
    })
  );
  await run(
    book.shared.enqueueOp({
      owner: 'userC',
      sessionId: 's-user-c',
      membershipGen: 1,
      opId: 'op-c-keep',
      op: {
        type: 'editDrop',
        dropId: 'dc',
        patch: { notes: 'user C note' },
        baseFieldRevs: { notes: 0 }
      },
      createdAt: T0 + 500
    })
  );
  await run(
    book.shared.finalizeSession({
      owner: 'userC',
      sessionId: 's-user-c',
      reason: 'ended',
      endedAt: T0 + 600
    })
  );

  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-user-a'),
      confirmed: buildConfirmedState(snapshotSession('s-user-a'), [], [])
    })
  );
  await run(
    book.shared.applyRemoteOps({
      owner: 'userA',
      sessionId: 's-user-a',
      ops: [
        {
          rev: 1,
          opId: 'op-a-place',
          actorId: 'userA',
          op: placeDropOp('dA', 'gA')
        }
      ]
    })
  );
  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-user-a',
      membershipGen: 1,
      opId: 'op-a-conflict',
      op: {
        type: 'editDrop',
        dropId: 'dA',
        patch: { bait: 'squid' },
        baseFieldRevs: { bait: 0 }
      },
      createdAt: T0 + 1_000
    })
  );
  const confirmedA = (await run(book.shared.read())).confirmed;
  const serverDropA = confirmedA?.drops.dA;
  const serverGearA =
    confirmedA && serverDropA ? confirmedA.gear[serverDropA.gearId] : undefined;
  await run(
    book.shared.recordOpResults({
      owner: 'userA',
      sessionId: 's-user-a',
      membershipGen: 1,
      results: [
        {
          opId: 'op-a-conflict',
          kind: 'conflict',
          conflictedFields: ['bait'],
          ...(serverDropA ? { serverDrop: serverDropA } : {}),
          ...(serverGearA ? { serverGear: serverGearA } : {})
        }
      ],
      now: T0 + 1_500
    })
  );
  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-user-a',
      membershipGen: 1,
      opId: 'op-a-unsent',
      op: {
        type: 'editDrop',
        dropId: 'dA',
        patch: { notes: 'north channel' },
        baseFieldRevs: { notes: 0 }
      },
      createdAt: T0 + 2_000
    })
  );

  await run(book.shared.setOwner('userB'));
  await run(book.sync.resetSyncState('userB'));
  const installedB = await run(
    book.shared.installSnapshot({
      owner: 'userB',
      session: sessionMeta('s-user-b'),
      confirmed: buildConfirmedState(snapshotSession('s-user-b'), [], []),
      now: T0 + 5_000
    })
  );

  const provisionalIdA = sharedProvisionalArchiveTripId('s-user-a', 'userA', 1);
  const archiveIdA = archiveTripIdFor('s-user-a', 'userA');
  expect(installedB.owner).toBe('userB');
  expect(installedB.session?.sessionId).toBe('s-user-b');
  expect(installedB.outbox).toEqual([]);
  expect(installedB.conflicts).toEqual([]);
  expect(installedB.ownedArchives.userA).toContain(provisionalIdA);
  expect(installedB.archivedByOwner.userA).toBeUndefined();
  expect(
    installedB.recovery.map((item) => ({
      id: item.id,
      owner: item.owner,
      reason: item.reason
    }))
  ).toEqual([
    { id: 'op-c-keep', owner: 'userC', reason: 'ended' },
    { id: 'op-a-conflict', owner: 'userA', reason: 'signed-out' },
    { id: 'op-a-unsent', owner: 'userA', reason: 'signed-out' }
  ]);

  const tripsB = await run(book.trips());
  expect(tripsB.past).toEqual([]);
  expect(await run(book.sync.enqueueAllTripsForSync())).toBe(0);

  await run(book.shared.setOwner('userA'));
  await run(book.sync.resetSyncState('userA'));
  const tripsA = await run(book.trips());
  expect(tripsA.past.map((trip) => trip.id)).toEqual([provisionalIdA]);
  expect(tripsA.past[0]?.drops.map((drop) => drop.id)).toEqual(['dA']);

  const resumedConfirmed = buildConfirmedState(
    snapshotSession('s-user-a', { rev: 2 }),
    Object.values(confirmedA?.gear ?? {}).filter((item) => item !== undefined),
    Object.values(confirmedA?.drops ?? {}).filter((item) => item !== undefined)
  );
  const reattached = await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-user-a', { rev: 2 }),
      confirmed: resumedConfirmed,
      now: T0 + 7_000
    })
  );
  expect(
    reattached.recovery.filter((item) => item.owner === 'userA')
  ).toHaveLength(2);
  expect((await run(book.trips())).past).toEqual([]);

  const finalizedA = await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-user-a',
      reason: 'ended',
      endedAt: T0 + 9_000
    })
  );
  expect(finalizedA.archivedTripId).toBe(archiveIdA);
  expect(finalizedA.state.archivedByOwner.userA).toContain('s-user-a');
  expect((await run(book.trips())).past.map((trip) => trip.id)).toEqual([
    archiveIdA
  ]);
});

it('preserves same-owner outbox unconditionally on snapshot install, rejects membershipGen rollback, and keeps left archives provisional and idempotent', async () => {
  const idb = new IDBFactory();
  const { book } = makeBook(idb, { owner: 'userA' });
  await run(book.sync.resetSyncState('userA'));

  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-b1', { rev: 0, membershipGen: 2 }),
      confirmed: buildConfirmedState(
        snapshotSession('s-b1', { rev: 0, membershipGen: 2 }),
        [],
        []
      )
    })
  );
  await run(
    book.shared.enqueueOp({
      owner: 'userA',
      sessionId: 's-b1',
      membershipGen: 2,
      opId: 'pending-drop',
      op: placeDropOp('d-pending', 'g-pending'),
      createdAt: T0 + 1_000
    })
  );

  const afterSameGen = await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-b1', { rev: 0, membershipGen: 2 }),
      confirmed: buildConfirmedState(
        snapshotSession('s-b1', { rev: 0, membershipGen: 2 }),
        [],
        []
      )
    })
  );
  expect(afterSameGen.outbox.map((entry) => entry.opId)).toEqual([
    'pending-drop'
  ]);

  const afterGenRollback = await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-b1', { rev: 0, membershipGen: 1 }),
      confirmed: buildConfirmedState(
        snapshotSession('s-b1', { rev: 0, membershipGen: 1 }),
        [],
        []
      )
    })
  );
  expect(afterGenRollback.session?.membershipGen).toBe(2);
  expect(afterGenRollback.outbox.map((entry) => entry.opId)).toEqual([
    'pending-drop'
  ]);
  expect(afterGenRollback.recovery).toEqual([]);

  await run(
    book.shared.applyRemoteOps({
      owner: 'userA',
      sessionId: 's-b1',
      ops: [
        {
          rev: 1,
          opId: 'pending-drop',
          actorId: 'userA',
          op: placeDropOp('d-pending', 'g-pending')
        }
      ]
    })
  );

  const left1 = await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-b1',
      reason: 'left',
      endedAt: T0 + 2_000
    })
  );
  const archiveId = sharedProvisionalArchiveTripId('s-b1', 'userA', 2);
  expect(left1.archivedTripId).toBe(archiveId);
  expect(left1.state.archivedByOwner.userA).toBeUndefined();
  expect(left1.state.ownedArchives.userA).toEqual([archiveId]);

  const left2 = await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-b1',
      reason: 'left',
      endedAt: T0 + 2_500
    })
  );
  expect(left2.archivedTripId).toBeNull();
  expect((await run(book.trips())).past.map((trip) => trip.id)).toEqual([
    archiveId
  ]);

  const rejoined = await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-b1', { rev: 1, membershipGen: 3 }),
      confirmed: buildConfirmedState(
        snapshotSession('s-b1', { rev: 1, membershipGen: 3 }),
        [],
        []
      )
    })
  );
  expect(rejoined.ownedArchives.userA).toBeUndefined();
  expect((await run(book.trips())).past).toEqual([]);
  expect((await run(book.sync.readSyncState())).missing).toBe(0);
});

const GUEST_A = 'guest:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const GUEST_B = 'guest:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

const makeGuestCred = (
  guestId: string,
  sessionId: string,
  joinOpId: string
): GuestCredential => ({
  guestId,
  sessionId,
  membershipGen: 1,
  token: createGuestToken(),
  joinOpId
});

const guestSessionSnapshot = (sessionId: string, guestId: string, rev = 1) => {
  const base = buildConfirmedState(
    snapshotSession(sessionId, {
      rev: 0,
      role: 'member',
      membershipGen: 1,
      displayName: 'Crew 2'
    }),
    [],
    []
  );
  return {
    meta: sessionMeta(sessionId, {
      rev,
      role: 'member',
      membershipGen: 1,
      displayName: 'Crew 2'
    }),
    confirmed: base
  };
};

it('disambiguates guest archive IDs, isolates them from Clerk accounts, keeps them read-only, and deletes with zero solo pending', async () => {
  const finalId = archiveTripIdFor('p1-x', GUEST_A);
  const provId = sharedProvisionalArchiveTripId('p1-x', GUEST_A, 1);

  expect(finalId).toBe(
    'archive-guest-f1-p1-x-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-local'
  );
  expect(provId).toBe(
    'archive-guest-p1-p1-x-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-local'
  );
  expect(isGuestOwner(GUEST_A)).toBe(true);
  expect(isGuestOwner('userA')).toBe(false);
  expect(isGuestArchiveTripId(finalId)).toBe(true);
  expect(isGuestArchiveTripId(provId)).toBe(true);
  expect(isGuestArchiveTripId(archiveTripIdFor('p1-x', 'userA'))).toBe(false);
  expect(guestArchiveOwnerOf(finalId)).toBe(GUEST_A);
  expect(guestArchiveOwnerOf(provId)).toBe(GUEST_A);
  expect(isProvisionalArchiveFor(finalId, 'p1-x', GUEST_A)).toBe(false);
  expect(isProvisionalArchiveFor(provId, 'p1-x', GUEST_A)).toBe(true);
  expect(isProvisionalArchiveFor(provId, 'x', GUEST_A)).toBe(false);
  expect(isArchiveTripId(finalId)).toBe(true);
  expect(isArchiveOwnedBy(finalId, GUEST_A)).toBe(true);
  expect(isArchiveOwnedBy(finalId, 'userA')).toBe(false);
  expect(isForeignArchive(EMPTY_SHARED_STATE, null, finalId, [GUEST_A])).toBe(
    false
  );
  expect(
    isForeignArchive(EMPTY_SHARED_STATE, GUEST_B, finalId, [GUEST_A])
  ).toBe(false);
  expect(isForeignArchive(EMPTY_SHARED_STATE, null, finalId, [])).toBe(true);
  expect(
    isForeignArchive(EMPTY_SHARED_STATE, 'userA', finalId, [GUEST_A])
  ).toBe(true);

  const idb = new IDBFactory();
  const queuedEvents: number[] = [];
  const positions = makePositions(FIX);
  const { clock } = makeClock(T0);
  const book = tripBook({
    idb,
    positions: positions.source,
    clock,
    stored: () => undefined,
    queued: (pending) => {
      queuedEvents.push(pending);
    }
  });

  const cred = makeGuestCred(GUEST_A, 'p1-x', 'join-op-1');
  const prep = await run(
    book.shared.prepareGuestJoin({
      guestId: cred.guestId,
      token: cred.token,
      joinOpId: cred.joinOpId,
      targetSessionId: 'p1-x'
    })
  );
  expect(prep.kind).toBe('ok');

  const snap = guestSessionSnapshot('p1-x', GUEST_A, 0);
  const committed = await run(
    book.shared.commitGuestJoin({
      credential: cred,
      session: snap.meta,
      confirmed: snap.confirmed,
      now: T0
    })
  );
  expect(committed.kind).toBe('ok');

  await run(
    book.shared.applyRemoteOps({
      owner: GUEST_A,
      sessionId: 'p1-x',
      ops: [
        {
          rev: 1,
          opId: 'op-d1',
          actorId: GUEST_A,
          op: placeDropOp('d-guest-1', 'g-guest-1', { notes: 'initial' })
        }
      ]
    })
  );
  const finalized = await run(
    book.shared.finalizeSession({
      owner: GUEST_A,
      sessionId: 'p1-x',
      reason: 'ended',
      endedAt: T0 + 5_000
    })
  );
  expect(finalized.archivedTripId).toBe(finalId);
  expect((await run(book.shared.readGuest())).credential).toBeNull();
  expect((await run(book.shared.readGuest())).guestOwners).toEqual([GUEST_A]);

  const signedOutBook = tripBook({
    idb,
    positions: positions.source,
    clock,
    stored: () => undefined,
    queued: (pending) => {
      queuedEvents.push(pending);
    }
  });
  expect((await run(signedOutBook.trips())).past.map((t) => t.id)).toEqual([
    finalId
  ]);

  const guestBBook = tripBook({
    idb,
    positions: positions.source,
    clock,
    stored: () => undefined,
    owner: GUEST_B
  });
  expect((await run(guestBBook.trips())).past.map((t) => t.id)).toEqual([
    finalId
  ]);

  const accountBook = tripBook({
    idb,
    positions: positions.source,
    clock,
    stored: () => undefined,
    owner: 'userA'
  });
  expect((await run(accountBook.trips())).past).toEqual([]);

  expect(
    (
      await flip(
        signedOutBook.saveDrop(
          'd-guest-1',
          { details: { ...NO_DETAILS, notes: 'edited' }, catch: null },
          null
        )
      )
    )._tag
  ).toBe('DropNotFound');
  expect((await flip(signedOutBook.deleteDrop('d-guest-1')))._tag).toBe(
    'DropNotFound'
  );

  queuedEvents.length = 0;
  await run(signedOutBook.deleteTrip(finalId));
  expect((await run(signedOutBook.trips())).past).toEqual([]);
  expect((await run(signedOutBook.shared.read())).ownedArchives[GUEST_A]).toBe(
    undefined
  );
  expect(queuedEvents).toEqual([]);
  expect((await run(signedOutBook.sync.readSyncState())).outbox).toEqual([]);
});

it('excludes guest archives unconditionally from every solo sync path while uploading solo trips and account archives', async () => {
  const idb = new IDBFactory();
  const positions = makePositions(FIX);
  const { clock } = makeClock(T0);
  const book = tripBook({
    idb,
    positions: positions.source,
    clock,
    stored: () => undefined
  });

  const solo = await run(
    book.placeDrop({ kind: 'pot', details: NO_DETAILS }).result
  );
  await run(book.endTrip(solo.trip.id));

  const cred = makeGuestCred(GUEST_A, 's-guest-iso', 'join-iso-1');
  await run(
    book.shared.prepareGuestJoin({
      guestId: cred.guestId,
      token: cred.token,
      joinOpId: cred.joinOpId,
      targetSessionId: 's-guest-iso'
    })
  );
  const snap = guestSessionSnapshot('s-guest-iso', GUEST_A, 0);
  await run(
    book.shared.commitGuestJoin({
      credential: cred,
      session: snap.meta,
      confirmed: snap.confirmed,
      now: T0
    })
  );
  await run(
    book.shared.applyRemoteOps({
      owner: GUEST_A,
      sessionId: 's-guest-iso',
      ops: [
        {
          rev: 1,
          opId: 'op-g-iso',
          actorId: GUEST_A,
          op: placeDropOp('d-g-iso', 'g-g-iso')
        }
      ]
    })
  );
  const guestFinal = await run(
    book.shared.finalizeSession({
      owner: GUEST_A,
      sessionId: 's-guest-iso',
      reason: 'ended',
      endedAt: T0 + 10_000
    })
  );
  const guestArchiveId = guestFinal.archivedTripId ?? '';
  expect(isGuestArchiveTripId(guestArchiveId)).toBe(true);

  await run(book.sync.resetSyncState('userA'));
  await run(book.shared.setOwner('userA'));
  await run(
    book.shared.installSnapshot({
      owner: 'userA',
      session: sessionMeta('s-acct-iso', { rev: 0 }),
      confirmed: buildConfirmedState(
        snapshotSession('s-acct-iso', { rev: 0 }),
        [],
        []
      )
    })
  );
  await run(
    book.shared.applyRemoteOps({
      owner: 'userA',
      sessionId: 's-acct-iso',
      ops: [
        {
          rev: 1,
          opId: 'op-a-iso',
          actorId: 'userA',
          op: placeDropOp('d-a-iso', 'g-a-iso')
        }
      ]
    })
  );
  const acctFinal = await run(
    book.shared.finalizeSession({
      owner: 'userA',
      sessionId: 's-acct-iso',
      reason: 'ended',
      endedAt: T0 + 20_000
    })
  );
  const acctArchiveId = acctFinal.archivedTripId ?? '';
  expect(acctArchiveId).toBe(archiveTripIdFor('s-acct-iso', 'userA'));

  const queuedCount = await run(book.sync.enqueueAllTripsForSync());
  const syncState = await run(book.sync.readSyncState());
  const outboxIds = syncState.outbox.map((entry) => entry.tripId).toSorted();
  expect(queuedCount).toBe(2);
  expect(outboxIds).toEqual([acctArchiveId, solo.trip.id].toSorted());
  expect(outboxIds).not.toContain(guestArchiveId);

  const remotePending = await run(
    book.sync.applyRemoteSync({
      changes: [
        {
          tripId: guestArchiveId,
          serverRevision: 99,
          trip: null
        }
      ],
      cursor: 99,
      merge: (local) => local
    })
  );
  expect(remotePending).toBe(2);
  const afterRemote = await run(book.shared.read());
  expect(afterRemote.ownedArchives.userA).toEqual([acctArchiveId]);

  await run(book.shared.setOwner(null));
  expect((await run(book.trips())).past.map((t) => t.id)).toContain(
    guestArchiveId
  );
});

it.each(['switch', 'displace', 'leave', 'removed', 'expired'] as const)(
  'preserves acknowledged-but-unconfirmed edits in archive with zero recovery duplication on %s exit',
  async (exitKind) => {
    const idb = new IDBFactory();
    const positions = makePositions(FIX);
    const { clock } = makeClock(T0);
    const book = tripBook({
      idb,
      positions: positions.source,
      clock,
      stored: () => undefined
    });

    const cred1 = makeGuestCred(GUEST_A, 's-ack-1', 'join-ack-1');
    await run(
      book.shared.prepareGuestJoin({
        guestId: cred1.guestId,
        token: cred1.token,
        joinOpId: cred1.joinOpId,
        targetSessionId: 's-ack-1'
      })
    );
    const snap1 = guestSessionSnapshot('s-ack-1', GUEST_A, 0);
    await run(
      book.shared.commitGuestJoin({
        credential: cred1,
        session: snap1.meta,
        confirmed: snap1.confirmed,
        now: T0
      })
    );
    await run(
      book.shared.applyRemoteOps({
        owner: GUEST_A,
        sessionId: 's-ack-1',
        ops: [
          {
            rev: 1,
            opId: 'op-place',
            actorId: GUEST_A,
            op: placeDropOp('d-ack', 'g-ack', { notes: 'before-ack' })
          }
        ]
      })
    );

    await run(
      book.shared.enqueueOp({
        owner: GUEST_A,
        sessionId: 's-ack-1',
        membershipGen: 1,
        opId: 'op-acked-edit',
        op: {
          type: 'editDrop',
          dropId: 'd-ack',
          patch: { notes: 'acked-survived' },
          baseFieldRevs: { notes: 0 }
        },
        createdAt: T0 + 1_000
      })
    );
    await run(
      book.shared.recordOpResults({
        owner: GUEST_A,
        sessionId: 's-ack-1',
        membershipGen: 1,
        results: [{ opId: 'op-acked-edit', kind: 'ok', rev: 2 }],
        now: T0 + 1_500
      })
    );
    await run(
      book.shared.enqueueOp({
        owner: GUEST_A,
        sessionId: 's-ack-1',
        membershipGen: 1,
        opId: 'op-unsent-edit',
        op: {
          type: 'editDrop',
          dropId: 'd-ack',
          patch: { label: 'unsent-only' },
          baseFieldRevs: { label: 0 }
        },
        createdAt: T0 + 2_000
      })
    );

    let expectedArchiveId = sharedProvisionalArchiveTripId(
      's-ack-1',
      GUEST_A,
      1
    );
    if (exitKind === 'switch') {
      const cred2 = makeGuestCred(GUEST_B, 's-ack-2', 'join-ack-2');
      await run(
        book.shared.prepareGuestJoin({
          guestId: cred2.guestId,
          token: cred2.token,
          joinOpId: cred2.joinOpId,
          targetSessionId: 's-ack-2',
          replaceGuest: {
            memberId: cred1.guestId,
            sessionId: cred1.sessionId,
            membershipGen: 1,
            token: cred1.token
          }
        })
      );
      const snap2 = guestSessionSnapshot('s-ack-2', GUEST_B, 0);
      const switched = await run(
        book.shared.commitGuestJoin({
          credential: cred2,
          session: snap2.meta,
          confirmed: snap2.confirmed,
          now: T0 + 3_000
        })
      );
      expect(switched.kind).toBe('ok');
    } else if (exitKind === 'displace') {
      const displaced = await run(
        book.shared.displaceGuestForSignIn({
          userId: 'userA',
          now: T0 + 3_000
        })
      );
      expect(displaced.archivedTripId).toBe(expectedArchiveId);
    } else {
      const reasons = {
        leave: 'left',
        removed: 'removed',
        expired: 'expired'
      } as const;
      const reason = reasons[exitKind];
      if (reason !== 'left') {
        expectedArchiveId = archiveTripIdFor('s-ack-1', GUEST_A);
      }
      const fin = await run(
        book.shared.finalizeSession({
          owner: GUEST_A,
          sessionId: 's-ack-1',
          reason,
          endedAt: T0 + 3_000
        })
      );
      expect(fin.archivedTripId).toBe(expectedArchiveId);
    }

    const reloaded = tripBook({
      idb,
      positions: positions.source,
      clock,
      stored: () => undefined,
      owner: null
    });
    const archived = (await run(reloaded.trips())).past.find(
      (trip) => trip.id === expectedArchiveId
    );
    expect(archived).toBeDefined();
    expect(archived?.drops[0]?.notes).toBe('acked-survived');
    expect(archived?.drops[0]?.label).toBe('');

    const sharedState = await run(reloaded.shared.read());
    const guestRecovery = sharedState.recovery.filter(
      (item) => item.owner === GUEST_A
    );
    expect(guestRecovery.map((item) => item.opId)).toEqual(['op-unsent-edit']);
    expect(guestRecovery[0]?.dropName).toBe('Pot 1');
  }
);

it('guards prepareGuestJoin and commitGuestJoin atomically, enqueues both G1 and G2 on interrupted switch displacement, and summarizes guest state', async () => {
  const idb = new IDBFactory();
  const positions = makePositions(FIX);
  const { clock } = makeClock(T0);
  const book = tripBook({
    idb,
    positions: positions.source,
    clock,
    stored: () => undefined
  });

  const emptySummary = await run(book.shared.peekGuestSummary());
  expect(emptySummary).toEqual({
    activeGuestId: null,
    activeSessionId: null,
    hasPreparedJoin: false,
    pendingRevocationCount: 0,
    hasGuestWork: false,
    hasGuestRecovery: false,
    guestOwners: []
  });

  const cred1 = makeGuestCred(GUEST_A, 's-1', 'join-1');
  const prep1 = await run(
    book.shared.prepareGuestJoin({
      guestId: cred1.guestId,
      token: cred1.token,
      joinOpId: cred1.joinOpId,
      targetSessionId: 's-1'
    })
  );
  expect(prep1.kind).toBe('ok');
  const snap1 = guestSessionSnapshot('s-1', GUEST_A, 0);
  const comm1 = await run(
    book.shared.commitGuestJoin({
      credential: cred1,
      session: snap1.meta,
      confirmed: snap1.confirmed,
      now: T0
    })
  );
  expect(comm1.kind).toBe('ok');

  const blockedWithoutReplace = await run(
    book.shared.prepareGuestJoin({
      guestId: createGuestId(),
      token: createGuestToken(),
      joinOpId: 'join-no-replace',
      targetSessionId: 's-2'
    })
  );
  expect(blockedWithoutReplace).toEqual({
    kind: 'blocked',
    reason: 'foreign-session'
  });

  const cred2 = makeGuestCred(GUEST_B, 's-2', 'join-2');
  const prep2 = await run(
    book.shared.prepareGuestJoin({
      guestId: cred2.guestId,
      token: cred2.token,
      joinOpId: cred2.joinOpId,
      targetSessionId: 's-2',
      replaceGuest: {
        memberId: cred1.guestId,
        sessionId: cred1.sessionId,
        membershipGen: 1,
        token: cred1.token
      }
    })
  );
  expect(prep2.kind).toBe('ok');

  const midSummary = await run(book.shared.peekGuestSummary());
  expect(midSummary.activeGuestId).toBe(GUEST_A);
  expect(midSummary.hasPreparedJoin).toBe(true);
  expect(midSummary.hasGuestWork).toBe(true);

  const displaced = await run(
    book.shared.displaceGuestForSignIn({ userId: 'userA', now: T0 + 5_000 })
  );
  expect(displaced.guest.credential).toBeNull();
  expect(displaced.guest.preparedJoin).toBeNull();
  expect(displaced.guest.pendingRevocations).toHaveLength(2);
  expect(
    displaced.guest.pendingRevocations.map((entry) => ({
      guestId: entry.guestId,
      sessionId: entry.sessionId,
      admitted: entry.admitted,
      joinOpId: entry.joinOpId
    }))
  ).toEqual([
    { guestId: GUEST_A, sessionId: 's-1', admitted: true, joinOpId: 'join-1' },
    { guestId: GUEST_B, sessionId: 's-2', admitted: false, joinOpId: 'join-2' }
  ]);
  expect((await run(book.sync.readSyncState())).owner).toBe('userA');

  const staleCommit = await run(
    book.shared.commitGuestJoin({
      credential: cred2,
      session: guestSessionSnapshot('s-2', GUEST_B, 0).meta,
      confirmed: guestSessionSnapshot('s-2', GUEST_B, 0).confirmed,
      now: T0 + 6_000
    })
  );
  expect(staleCommit.kind).toBe('aborted');

  const blockedByAccount = await run(
    book.shared.prepareGuestJoin({
      guestId: createGuestId(),
      token: createGuestToken(),
      joinOpId: 'join-after-acct',
      targetSessionId: 's-3'
    })
  );
  expect(blockedByAccount).toEqual({
    kind: 'blocked',
    reason: 'account-owned'
  });
});

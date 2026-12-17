import { Effect, Result } from 'effect';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  applyOps,
  createSession,
  endSession,
  getSnapshot,
  joinSession,
  leaveSession,
  listActiveSession,
  previewInvite,
  pullOps,
  removeMember,
  rotateInvite,
  updateDisplayName,
  watchHead,
  watchMembers
} from '../../../../convex/shared';
import {
  archiveTripIdFor,
  decodeTrip,
  tripBook,
  type SharedHead,
  type SharedLocalState,
  type SharedOp,
  type SharedSnapshotPage,
  type TripBook
} from '#lib/features/trip/index.js';
import type { SyncTimers } from './engine';
import {
  fetchFullSnapshot,
  type PullOpsResponse,
  type SharedConnectionState,
  type SharedTransport,
  type WatchMembersResponse
} from './live-convex';
import {
  capturePendingJoin,
  clearPendingJoin,
  extractInviteCode,
  formatInviteCode,
  PENDING_JOIN_KEY,
  PENDING_JOIN_TTL_MS,
  readPendingJoin
} from './pending-join';
import {
  SharedSessionController,
  type SharedAuthSource
} from './shared-controller.svelte';
import { syncFailed } from './transport';

const T0 = Date.UTC(2026, 7, 1, 14, 0, 0);
const POS_A = { lat: 47.6101, lon: -122.4021, accuracyM: 5 };
const POS_B = { lat: 47.6202, lon: -122.4122, accuracyM: 6 };

type Value = string | number | boolean | null | object | undefined;
type Row = { _id: string; _creationTime: number } & Record<string, Value>;
type Condition = { field: string; op: 'eq' | 'gt' | 'lt'; value: Value };

const INDEXES: Record<string, readonly string[]> = {
  by_session: ['sessionId'],
  by_invite: ['inviteCode'],
  by_session_user: ['sessionId', 'userId'],
  by_user_status: ['userId', 'status'],
  by_session_gear: ['sessionId', 'gearId'],
  by_session_code: ['sessionId', 'codeKey'],
  by_session_drop: ['sessionId', 'dropId'],
  by_session_gear_active: ['sessionId', 'gearId', 'active'],
  by_session_rev: ['sessionId', 'rev'],
  by_session_op: ['sessionId', 'opId'],
  by_user: ['userId'],
  by_prefix: ['codePrefix']
};

const stripUndefined = (doc: Record<string, Value>): Record<string, Value> => {
  const cleaned: Record<string, Value> = {};
  for (const [key, val] of Object.entries(doc)) {
    if (val !== undefined) cleaned[key] = val;
  }
  return cleaned;
};

const compareVal = (a: Value, b: Value): number => {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b);
  }
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : 1;
  return 0;
};

const holds = (row: Row, { field, op, value }: Condition): boolean => {
  if (op === 'eq') return row[field] === value;
  const order = compareVal(row[field], value);
  return op === 'gt' ? order > 0 : order < 0;
};

const createFakeDb = () => {
  const tables = new Map<string, Row[]>();
  let seq = 0;
  const rowsOf = (table: string) => tables.get(table) ?? [];
  const sorter = (index: string) => (a: Row, b: Row) => {
    for (const field of INDEXES[index] ?? []) {
      const diff = compareVal(a[field], b[field]);
      if (diff !== 0) return diff;
    }
    return a._creationTime - b._creationTime;
  };
  const matching = (table: string, index: string, conditions: Condition[]) =>
    rowsOf(table)
      .filter((row) => conditions.every((cond) => holds(row, cond)))
      .toSorted(sorter(index));
  const query = (table: string) => ({
    withIndex: (index: string, build: (q: unknown) => unknown) => {
      const conditions: Condition[] = [];
      const range = {
        eq: (field: string, value: Value) => {
          conditions.push({ field, op: 'eq', value });
          return range;
        },
        gt: (field: string, value: Value) => {
          conditions.push({ field, op: 'gt', value });
          return range;
        },
        lt: (field: string, value: Value) => {
          conditions.push({ field, op: 'lt', value });
          return range;
        }
      };
      build(range);
      const found = () => matching(table, index, conditions);
      return {
        unique: () => Promise.resolve(found()[0] ?? null),
        take: (count: number) => Promise.resolve(found().slice(0, count)),
        collect: () => Promise.resolve(found())
      };
    }
  });
  const replaceRow = (table: string, id: string, next: Row | null) => {
    tables.set(
      table,
      rowsOf(table).flatMap((row) => {
        if (row._id !== id) return [row];
        return next ? [next] : [];
      })
    );
    return Promise.resolve();
  };
  const find = (table: string, id: string) =>
    rowsOf(table).find((row) => row._id === id);

  return {
    rowsOf,
    db: {
      query,
      insert: (table: string, document: Record<string, Value>) => {
        seq += 1;
        const row = {
          ...stripUndefined(document),
          _id: `${table}:${String(seq)}`,
          _creationTime: seq
        };
        tables.set(table, [...rowsOf(table), row]);
        return Promise.resolve(row._id);
      },
      replace: (table: string, id: string, document: Record<string, Value>) => {
        const row = find(table, id);
        return replaceRow(
          table,
          id,
          row
            ? {
                ...stripUndefined(document),
                _id: id,
                _creationTime: row._creationTime
              }
            : null
        );
      },
      patch: (table: string, id: string, value: Record<string, Value>) => {
        const row = find(table, id);
        if (!row) return Promise.resolve();
        const merged: Record<string, Value> = { ...row };
        for (const [key, val] of Object.entries(value)) {
          merged[key] = val;
        }
        return replaceRow(table, id, {
          ...stripUndefined(merged),
          _id: id,
          _creationTime: row._creationTime
        });
      },
      delete: (table: string, id: string) => replaceRow(table, id, null)
    }
  };
};

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const handlerOf = (fn: unknown): Handler =>
  Reflect.get(fn as object, '_handler') as Handler;

type HeadSub = {
  readonly userId: () => string | null;
  readonly sessionId: string;
  readonly onUpdate: (head: SharedHead) => void;
  readonly isOffline: () => boolean;
  readonly pushPaused: () => boolean;
};

type MembersSub = {
  readonly userId: () => string | null;
  readonly sessionId: string;
  readonly onUpdate: (res: WatchMembersResponse) => void;
  readonly isOffline: () => boolean;
};

const createFakeServer = () => {
  const store = createFakeDb();
  const headSubs = new Set<HeadSub>();
  const memberSubs = new Set<MembersSub>();

  const ctxFor = (userId: string | null) => ({
    auth: {
      getUserIdentity: () =>
        Promise.resolve(
          userId === null
            ? null
            : { subject: userId, email: `${userId}@example.com` }
        )
    },
    db: store.db
  });

  const call = <T>(fn: unknown, userId: string | null, args: unknown) =>
    handlerOf(fn)(ctxFor(userId), args) as Promise<T>;

  const pushHeadTo = async (sub: HeadSub) => {
    if (sub.isOffline() || sub.pushPaused()) return;
    const head = await call<SharedHead>(watchHead, sub.userId(), {
      sessionId: sub.sessionId
    });
    sub.onUpdate(head);
  };

  const pushMembersTo = async (sub: MembersSub) => {
    if (sub.isOffline()) return;
    const members = await call<WatchMembersResponse>(
      watchMembers,
      sub.userId(),
      {
        sessionId: sub.sessionId
      }
    );
    sub.onUpdate(members);
  };

  const broadcastSession = async (sessionId?: string) => {
    for (const sub of [...headSubs]) {
      if (sessionId === undefined || sub.sessionId === sessionId) {
        await pushHeadTo(sub);
      }
    }
    for (const sub of [...memberSubs]) {
      if (sessionId === undefined || sub.sessionId === sessionId) {
        await pushMembersTo(sub);
      }
    }
  };

  const createTransport = () => {
    let fetchToken: (() => Promise<string | null>) | null = null;
    let offline = false;
    let failPulls = false;
    let pushPaused = false;
    let pullCount = 0;
    let closeCount = 0;
    let onSnapshotPageHook:
      | ((callIndex: number) => Promise<void> | void)
      | null = null;
    let snapshotPageCalls = 0;
    const connListeners = new Set<(state: SharedConnectionState) => void>();

    const currentUser = async () => (fetchToken ? fetchToken() : null);

    const invoke = <T>(
      fn: unknown,
      args: unknown,
      afterCommit?: () => Promise<void>
    ): Effect.Effect<T, ReturnType<typeof syncFailed>> =>
      Effect.suspend(() => {
        if (offline) return Effect.fail(syncFailed('offline'));
        return Effect.tryPromise({
          try: async () => {
            const userId = await currentUser();
            const res = await call<T>(fn, userId, args);
            if (afterCommit) await afterCommit();
            return res;
          },
          catch: () => syncFailed('offline')
        });
      });

    const transport: SharedTransport = {
      setAuth: (fetcher) => {
        fetchToken = fetcher;
        return Effect.void;
      },
      subscribeConnectionState: (cb) => {
        connListeners.add(cb);
        cb({ isWebSocketConnected: !offline, hasInflightRequests: false });
        return Effect.succeed(() => {
          connListeners.delete(cb);
        });
      },
      watchHead: (sessionId, onUpdate) =>
        Effect.sync(() => {
          const sub: HeadSub = {
            userId: () => null,
            sessionId,
            onUpdate,
            isOffline: () => offline,
            pushPaused: () => pushPaused
          };
          const liveSub: HeadSub = {
            ...sub,
            userId: () => lastResolvedUser
          };
          headSubs.add(liveSub);
          void currentUser().then((uid) => {
            lastResolvedUser = uid;
            return pushHeadTo(liveSub);
          });
          return () => {
            headSubs.delete(liveSub);
          };
        }),
      watchMembers: (sessionId, onUpdate) =>
        Effect.sync(() => {
          const liveSub: MembersSub = {
            userId: () => lastResolvedUser,
            sessionId,
            onUpdate,
            isOffline: () => offline
          };
          memberSubs.add(liveSub);
          void currentUser().then((uid) => {
            lastResolvedUser = uid;
            return pushMembersTo(liveSub);
          });
          return () => {
            memberSubs.delete(liveSub);
          };
        }),
      createSession: (args) =>
        invoke(createSession, args, () => broadcastSession(args.sessionId)),
      previewInvite: (code) => invoke(previewInvite, { code }),
      joinSession: (args) =>
        invoke(joinSession, args, () => broadcastSession()),
      listActiveSession: () => invoke(listActiveSession, {}),
      getSnapshotPage: (args) =>
        Effect.suspend(() => {
          if (offline) return Effect.fail(syncFailed('offline'));
          return Effect.tryPromise({
            try: async () => {
              snapshotPageCalls += 1;
              if (onSnapshotPageHook)
                await onSnapshotPageHook(snapshotPageCalls);
              const userId = await currentUser();
              return call<SharedSnapshotPage>(getSnapshot, userId, args);
            },
            catch: () => syncFailed('offline')
          });
        }),
      pullOps: (args) =>
        Effect.suspend(() => {
          if (offline) return Effect.fail(syncFailed('offline'));
          if (failPulls) {
            pullCount += 1;
            return Effect.fail(syncFailed('failed'));
          }
          return Effect.tryPromise({
            try: async () => {
              pullCount += 1;
              const userId = await currentUser();
              return call<PullOpsResponse>(pullOps, userId, args);
            },
            catch: () => syncFailed('offline')
          });
        }),
      applyOps: (args) =>
        invoke(applyOps, args, () => broadcastSession(args.sessionId)),
      endSession: (args) =>
        invoke(endSession, args, () => broadcastSession(args.sessionId)),
      leaveSession: (sessionId) =>
        invoke(leaveSession, { sessionId }, () => broadcastSession(sessionId)),
      removeMember: (args) =>
        invoke(removeMember, args, () => broadcastSession(args.sessionId)),
      rotateInvite: (sessionId) =>
        invoke(rotateInvite, { sessionId }, () => broadcastSession(sessionId)),
      updateDisplayName: (args) =>
        invoke(updateDisplayName, args, () => broadcastSession(args.sessionId)),
      close: () =>
        Effect.sync(() => {
          closeCount += 1;
          fetchToken = null;
        })
    };

    let lastResolvedUser: string | null = null;
    const origSetAuth = transport.setAuth;
    transport.setAuth = (fetcher, onChange) => {
      void fetcher().then((uid) => {
        lastResolvedUser = uid;
      });
      return origSetAuth(async () => {
        const uid = await fetcher();
        lastResolvedUser = uid;
        return uid;
      }, onChange);
    };

    return {
      transport,
      setOffline: (next: boolean) => {
        offline = next;
        for (const cb of connListeners) {
          cb({ isWebSocketConnected: !offline, hasInflightRequests: false });
        }
        if (!offline) void broadcastSession();
      },
      setPushPaused: (next: boolean) => {
        pushPaused = next;
      },
      setFailPulls: (next: boolean) => {
        failPulls = next;
      },
      triggerPush: (sessionId?: string) => broadcastSession(sessionId),
      pullCount: () => pullCount,
      resetPullCount: () => {
        pullCount = 0;
      },
      closeCount: () => closeCount,
      setOnSnapshotPage: (
        hook: ((callIndex: number) => Promise<void> | void) | null
      ) => {
        onSnapshotPageHook = hook;
        snapshotPageCalls = 0;
      }
    };
  };

  return {
    store,
    call,
    broadcastSession,
    createTransport,
    memberSubCount: () => memberSubs.size,
    headSubCount: () => headSubs.size
  };
};

type Timer = { at: number; wake: () => void; id: number };

const createFakeTimers = (start = T0) => {
  let now = start;
  let seq = 0;
  let list: Timer[] = [];
  const timers: SyncTimers = {
    now: () => now,
    set: (wake, ms) => {
      seq += 1;
      list = [...list, { at: now + ms, wake, id: seq }];
      return seq;
    },
    clear: (handle) => {
      list = list.filter((item) => item.id !== handle);
    }
  };
  return {
    timers,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
      const due = list.filter((item) => item.at <= now);
      list = list.filter((item) => item.at > now);
      for (const item of due) item.wake();
    }
  };
};

const createFakeAuth = (initialUser: string | null, verified = true) => {
  let userId = initialUser;
  let remembered = initialUser;
  let isVerified = verified && initialUser !== null;
  let listeners: (() => void)[] = [];
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const auth: SharedAuthSource = {
    get userId() {
      return isVerified ? userId : null;
    },
    get rememberedUserId() {
      return remembered;
    },
    get verified() {
      return isVerified;
    },
    getToken: (uid) =>
      Effect.succeed(isVerified && userId === uid ? uid : null),
    subscribe: (listener) => {
      listeners = [...listeners, listener];
      return () => {
        listeners = listeners.filter((other) => other !== listener);
      };
    }
  };
  return {
    auth,
    setUser: (nextUser: string | null, nextVerified = true) => {
      userId = nextUser;
      remembered = nextUser;
      isVerified = nextVerified && nextUser !== null;
      notify();
    }
  };
};

const placeOp = (
  dropId: string,
  gearId: string,
  overrides: Partial<Extract<SharedOp, { type: 'placeDrop' }>> = {}
): Extract<SharedOp, { type: 'placeDrop' }> => ({
  type: 'placeDrop',
  dropId,
  gearId,
  kind: 'pot',
  placedAt: T0 + 1_000,
  position: POS_A,
  noPosition: null,
  label: '',
  bait: 'Chicken',
  depthFt: 45,
  notes: '',
  ...overrides
});

const createDevice = (
  server: ReturnType<typeof createFakeServer>,
  timers: ReturnType<typeof createFakeTimers>,
  userId: string | null,
  options?: { idb?: IDBFactory; verified?: boolean }
) => {
  const idb = options?.idb ?? new IDBFactory();
  const book: TripBook = tripBook({
    idb,
    clock: { now: timers.now, sleepUntil: () => Effect.void },
    positions: {
      latest: () => ({ ...POS_A, at: timers.now() }),
      denied: () => false,
      subscribe: () => () => undefined
    },
    stored: () => undefined
  });
  const authHandle = createFakeAuth(userId, options?.verified ?? true);
  const net = server.createTransport();
  let soloSyncCalls = 0;
  const undoChanged: string[] = [];
  const renumbered: { opId: string; dropId: string; number: number }[] = [];
  const lockCalls: string[] = [];
  const controller = new SharedSessionController({
    store: book.shared,
    transport: net.transport,
    auth: authHandle.auth,
    timers: timers.timers,
    now: timers.now,
    random: () => 0.5,
    requestLock: async (name, task) => {
      lockCalls.push(name);
      return task();
    },
    onSoloSyncNeeded: () => {
      soloSyncCalls += 1;
    },
    onUndoChanged: (opId) => {
      undoChanged.push(opId);
    },
    onRenumbered: (info) => {
      renumbered.push(info);
    }
  });
  const disconnect = controller.connect();
  return {
    idb,
    book,
    auth: authHandle,
    net,
    controller,
    disconnect,
    soloSyncCalls: () => soloSyncCalls,
    undoChanged,
    renumbered,
    lockCalls
  };
};

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const memberNames = (controller: SharedSessionController) =>
  controller.members.map((member) => member.displayName);

const makeMemoryStorage = (failWrites = false) => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failWrites) {
        Object.defineProperty(Object.freeze({}), 'x', { value: 1 });
        return;
      }
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    }
  };
};

let server: ReturnType<typeof createFakeServer>;
let timers: ReturnType<typeof createFakeTimers>;

beforeEach(() => {
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('localStorage', makeMemoryStorage());
  clearPendingJoin();
  server = createFakeServer();
  timers = createFakeTimers(T0);
  vi.spyOn(Date, 'now').mockImplementation(() => timers.now());
});

afterEach(() => {
  clearPendingJoin();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('promotes a backed-up solo trip with personal tombstone and recovers cleanly after a mid-promotion crash', async () => {
  const host = createDevice(server, timers, 'host-1');
  await run(host.book.sync.resetSyncState('host-1'));
  const solo = await run(
    host.book.placeDrop({ kind: 'pot', code: 'Red' }).result
  );
  const syncSnap = await run(host.book.sync.readSyncState());
  await run(
    host.book.sync.ackSyncBatch([
      {
        tripId: solo.trip.id,
        generation: syncSnap.outbox[0]?.generation ?? 1,
        serverRevision: 1
      }
    ])
  );

  const created = await host.controller.createSession({
    initialTrip: solo.trip,
    displayName: 'Skipper'
  });
  expect(created.kind).toBe('ok');
  expect(host.soloSyncCalls()).toBeGreaterThanOrEqual(1);
  const syncAfter = await run(host.book.sync.readSyncState());
  expect(syncAfter.outbox).toEqual([
    expect.objectContaining({ tripId: solo.trip.id, trip: null })
  ]);
  expect((await run(host.book.trips())).active?.drops).toHaveLength(1);
  host.disconnect();

  const crashedIdb = new IDBFactory();
  const crashedBook = tripBook({
    idb: crashedIdb,
    clock: { now: timers.now, sleepUntil: () => Effect.void },
    positions: {
      latest: () => ({ ...POS_A, at: timers.now() }),
      denied: () => false,
      subscribe: () => () => undefined
    },
    stored: () => undefined
  });
  const solo2 = await run(crashedBook.placeDrop({ kind: 'net' }).result);
  const serverRes = await server.call<{ kind: string }>(
    createSession,
    'host-2',
    {
      opId: 'crash-op-1',
      sessionId: 'crash-session-1',
      initialTrip: solo2.trip
    }
  );
  expect(serverRes.kind).toBe('ok');

  await run(
    crashedBook.shared.setPendingTransition({
      kind: 'promote',
      owner: 'host-2',
      opId: 'crash-op-1',
      sessionId: 'crash-session-1',
      sourceSoloTripId: solo2.trip.id,
      createdAt: T0
    })
  );

  const recovered = createDevice(server, timers, 'host-2', { idb: crashedIdb });
  await vi.waitFor(() => {
    expect(recovered.controller.session?.sessionId).toBe('crash-session-1');
  });
  const sharedAfterCrash = await run(recovered.book.shared.read());
  expect(sharedAfterCrash.pendingTransition).toBeNull();
  const visible = await run(recovered.book.trips());
  expect(visible.active?.id).toBe('crash-session-1');
  expect(visible.past).toEqual([]);
  recovered.disconnect();
});

it('persists krab.pending-join across OAuth callback params, storage failure fallback, and 15-min TTL', () => {
  const replaced: string[] = [];
  vi.stubGlobal(
    'location',
    new URL(
      'https://krab.example/?join=abc-def&google=callback&attempt=att-123#map'
    )
  );
  vi.stubGlobal('history', {
    state: null,
    replaceState: (_state: unknown, _title: string, url: string) => {
      replaced.push(url);
    }
  });

  expect(extractInviteCode('https://krab.example/?join=ab2-cd3')).toBe(
    'AB2CD3'
  );
  expect(formatInviteCode('ab2cd3')).toBe('AB2-CD3');

  const captured = capturePendingJoin({ now: () => T0, tabId: 'tab-1' });
  expect(captured).toEqual({
    code: 'ABCDEF',
    capturedAt: T0,
    tabId: 'tab-1'
  });
  expect(replaced).toEqual(['/?google=callback&attempt=att-123#map']);
  expect(localStorage.getItem(PENDING_JOIN_KEY)).toContain('ABCDEF');

  expect(readPendingJoin(T0 + PENDING_JOIN_TTL_MS - 1)?.code).toBe('ABCDEF');
  expect(readPendingJoin(T0 + PENDING_JOIN_TTL_MS + 1)).toBeNull();
  expect(localStorage.getItem(PENDING_JOIN_KEY)).toBeNull();

  vi.stubGlobal('localStorage', makeMemoryStorage(true));
  vi.stubGlobal(
    'location',
    new URL('https://krab.example/?join=234-567&facebook=callback&attempt=fb-9')
  );
  const fallback = capturePendingJoin({ now: () => T0, tabId: 'tab-2' });
  expect(fallback?.code).toBe('234567');
  expect(replaced.at(-1)).toBe('/?facebook=callback&attempt=fb-9');
  expect(readPendingJoin(T0 + 5_000)?.code).toBe('234567');
});

it('joins with solo-trip end, performs atomic replaceSessionId switch, and guards failed invites', async () => {
  const hostA = createDevice(server, timers, 'host-a');
  const hostB = createDevice(server, timers, 'host-b');
  const crew = createDevice(server, timers, 'crew-1');

  await hostA.controller.createSession();
  await hostB.controller.createSession();
  const codeA = hostA.controller.session?.inviteCode ?? '';
  const codeB = hostB.controller.session?.inviteCode ?? '';
  const sessionA = hostA.controller.session?.sessionId ?? '';
  const sessionB = hostB.controller.session?.sessionId ?? '';

  await hostA.controller.enqueueSharedOp(placeOp('d-a1', 'g-a1'));
  await vi.waitFor(() => {
    expect(hostA.controller.session?.rev).toBe(1);
  });

  const solo = await run(crew.book.placeDrop({ kind: 'pot' }).result);
  crew.controller.setPendingJoin('ZZZZZZ');
  const badJoin = await crew.controller.joinSession({
    code: 'ZZZZZZ',
    endSoloTripId: solo.trip.id
  });
  expect(badJoin.kind).toBe('not-found');
  expect((await run(crew.book.trips())).active?.id).toBe(solo.trip.id);

  crew.controller.setPendingJoin(codeA);
  const preview = await crew.controller.previewInvite(codeA);
  expect(preview).toEqual({
    kind: 'ok',
    sessionId: sessionA,
    memberCount: 1,
    dropCount: 1,
    alreadyMember: false
  });

  const joinedA = await crew.controller.joinSession({
    code: codeA,
    endSoloTripId: solo.trip.id
  });
  expect(joinedA).toEqual({
    kind: 'ok',
    sessionId: sessionA,
    alreadyMember: false
  });
  expect(crew.controller.pendingJoin).toBeNull();
  const crewTripsA = await run(crew.book.trips());
  expect(crewTripsA.active?.id).toBe(sessionA);
  expect(crewTripsA.past.map((trip) => trip.id)).toContain(solo.trip.id);

  const switched = await crew.controller.joinSession({
    code: codeB,
    replaceSessionId: sessionA
  });
  expect(switched).toEqual({
    kind: 'ok',
    sessionId: sessionB,
    alreadyMember: false
  });
  const crewTripsB = await run(crew.book.trips());
  expect(crewTripsB.active?.id).toBe(sessionB);
  expect(crewTripsB.past.map((trip) => trip.id)).toContain(
    archiveTripIdFor(sessionA, 'crew-1')
  );

  hostA.disconnect();
  hostB.disconnect();
  crew.disconnect();
});

it('delivers steady-state ops in O(1) watchHead frames with 0 pullOps, catches up gaps via pullOps, and subscribes watchMembers only on watchCrew()', async () => {
  const host = createDevice(server, timers, 'host-1');
  const crew = createDevice(server, timers, 'crew-1');

  await host.controller.createSession();
  const code = host.controller.session?.inviteCode ?? '';
  const sessionId = host.controller.session?.sessionId ?? '';
  await crew.controller.joinSession({ code });

  await vi.waitFor(() => {
    expect(crew.controller.status).toBe('live');
  });
  expect(server.memberSubCount()).toBe(0);

  crew.net.resetPullCount();
  await host.controller.enqueueSharedOp(placeOp('d1', 'g1'));
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(1);
  });
  expect(crew.net.pullCount()).toBe(0);

  crew.net.setPushPaused(true);
  for (let i = 2; i <= 6; i += 1) {
    await host.controller.enqueueSharedOp(
      placeOp(`d${String(i)}`, `g${String(i)}`)
    );
  }
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(6);
  });

  crew.net.setPushPaused(false);
  await crew.net.triggerPush(sessionId);
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(6);
  });
  expect(crew.net.pullCount()).toBe(1);
  expect((await run(crew.book.trips())).active?.drops).toHaveLength(6);

  const stopCrew = crew.controller.watchCrew();
  await vi.waitFor(() => {
    expect(server.memberSubCount()).toBe(1);
    expect(crew.controller.members).toHaveLength(2);
  });
  await crew.controller.updateDisplayName('First Mate');
  await vi.waitFor(() => {
    expect(memberNames(crew.controller)).toContain('First Mate');
  });
  stopCrew();
  expect(server.memberSubCount()).toBe(0);

  let injected = false;
  crew.net.setOnSnapshotPage(async (pageNum) => {
    if (pageNum === 2 && !injected) {
      injected = true;
      await server.call(applyOps, 'host-1', {
        sessionId,
        membershipGen: 1,
        ops: [{ opId: 'mid-page-op', op: placeOp('d-mid', 'g-mid') }]
      });
    }
  });
  const paged = await run(
    fetchFullSnapshot(crew.net.transport, sessionId, { limit: 2 })
  );
  crew.net.setOnSnapshotPage(null);
  expect(paged.kind).toBe('ok');
  if (paged.kind === 'ok') {
    expect(paged.session.rev).toBe(7);
    expect(Object.keys(paged.confirmed.drops)).toHaveLength(7);
  }

  host.disconnect();
  crew.disconnect();
});

it.each(['host-first', 'crew-first'] as const)(
  'converges identically after a 20-op offline burst when reconnecting %s',
  async (order) => {
    const host = createDevice(server, timers, 'host-1');
    const crew = createDevice(server, timers, 'crew-1');

    await host.controller.createSession();
    const code = host.controller.session?.inviteCode ?? '';
    const sessionId = host.controller.session?.sessionId ?? '';
    await crew.controller.joinSession({ code });
    await vi.waitFor(() => {
      expect(crew.controller.status).toBe('live');
    });

    await host.controller.enqueueSharedOp(
      placeOp('shared-base', 'shared-gear', { code: 'Alpha' })
    );
    await vi.waitFor(() => {
      expect(crew.controller.session?.rev).toBe(1);
    });
    await host.controller.enqueueSharedOp({
      type: 'collectDrop',
      dropId: 'shared-base',
      at: T0 + 5_000
    });
    await vi.waitFor(() => {
      expect(crew.controller.session?.rev).toBe(2);
    });

    host.net.setOffline(true);
    crew.net.setOffline(true);

    await host.controller.enqueueSharedOp(
      placeOp('h-detach', 'shared-gear', {
        code: 'Alpha',
        placedAt: T0 + 10_000
      })
    );
    await crew.controller.enqueueSharedOp(
      placeOp('c-detach', 'shared-gear', {
        code: 'Alpha',
        placedAt: T0 + 11_000
      })
    );

    for (let i = 1; i <= 5; i += 1) {
      await host.controller.enqueueSharedOp(
        placeOp(`h-d-${String(i)}`, `h-g-${String(i)}`, {
          expectedNumber: 1 + i,
          placedAt: T0 + 12_000 + i * 1_000
        })
      );
      await host.controller.enqueueSharedOp({
        type: 'editDrop',
        dropId: `h-d-${String(i)}`,
        patch: { notes: `host-n-${String(i)}` },
        baseFieldRevs: { notes: 0 }
      });
    }
    for (let i = 1; i <= 5; i += 1) {
      await crew.controller.enqueueSharedOp(
        placeOp(`c-d-${String(i)}`, `c-g-${String(i)}`, {
          expectedNumber: 1 + i,
          placedAt: T0 + 13_000 + i * 1_000
        })
      );
      await crew.controller.enqueueSharedOp({
        type: 'editDrop',
        dropId: `c-d-${String(i)}`,
        patch: { notes: `crew-n-${String(i)}` },
        baseFieldRevs: { notes: 0 }
      });
    }

    expect(host.controller.pendingCount).toBe(11);
    expect(crew.controller.pendingCount).toBe(11);

    if (order === 'host-first') {
      host.net.setOffline(false);
      await vi.waitFor(() => {
        expect(host.controller.pendingCount).toBe(0);
      });
      crew.net.setOffline(false);
      await vi.waitFor(() => {
        expect(crew.controller.pendingCount).toBe(0);
        expect(host.controller.session?.rev).toBe(crew.controller.session?.rev);
      });
    } else {
      crew.net.setOffline(false);
      await vi.waitFor(() => {
        expect(crew.controller.pendingCount).toBe(0);
      });
      host.net.setOffline(false);
      await vi.waitFor(() => {
        expect(host.controller.pendingCount).toBe(0);
        expect(host.controller.session?.rev).toBe(crew.controller.session?.rev);
      });
    }

    const hostState = await run(host.book.shared.read());
    const crewState = await run(crew.book.shared.read());
    expect(hostState.confirmed).toEqual(crewState.confirmed);
    expect(await run(host.book.trips())).toEqual(await run(crew.book.trips()));
    expect(hostState.confirmed?.dropCount).toBe(13);
    expect(host.renumbered.length + crew.renumbered.length).toBeGreaterThan(0);

    const freshSnap = await run(
      fetchFullSnapshot(host.net.transport, sessionId)
    );
    expect(freshSnap.kind).toBe('ok');
    if (freshSnap.kind === 'ok') {
      expect(freshSnap.confirmed).toEqual(hostState.confirmed);
    }

    host.disconnect();
    crew.disconnect();
  }
);

it('merges disjoint fields, resolves same-field conflicts with CAS reapply, handles deleted drop reapply, and refuses op-aware Undo after partner edit', async () => {
  const host = createDevice(server, timers, 'host-1');
  const crew = createDevice(server, timers, 'crew-1');

  await host.controller.createSession();
  const code = host.controller.session?.inviteCode ?? '';
  await crew.controller.joinSession({ code });
  await vi.waitFor(() => {
    expect(crew.controller.status).toBe('live');
  });

  const placedOpId = await host.controller.enqueueSharedOp(
    placeOp('d1', 'g1', { bait: 'Squid', notes: 'initial' })
  );
  expect(Result.isSuccess(placedOpId)).toBe(true);
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(1);
  });

  host.net.setOffline(true);
  crew.net.setOffline(true);
  await host.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { bait: 'Mackerel' },
    baseFieldRevs: { bait: 0 }
  });
  await crew.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'deep kelp' },
    baseFieldRevs: { notes: 0 }
  });
  host.net.setOffline(false);
  crew.net.setOffline(false);
  await vi.waitFor(() => {
    expect(host.controller.pendingCount).toBe(0);
    expect(crew.controller.pendingCount).toBe(0);
    expect(host.controller.session?.rev).toBe(3);
    expect(crew.controller.session?.rev).toBe(3);
  });
  expect(crew.controller.conflicts).toEqual([]);
  const merged = (await run(host.book.trips())).active?.drops[0];
  expect(merged?.bait).toBe('Mackerel');
  expect(merged?.notes).toBe('deep kelp');

  if (Result.isSuccess(placedOpId)) {
    const undoOpId = await host.controller.enqueueSharedOp({
      type: 'undoDrop',
      dropId: 'd1',
      originalOpId: placedOpId.success
    });
    expect(Result.isSuccess(undoOpId)).toBe(true);
    await vi.waitFor(() => {
      expect(host.undoChanged).toHaveLength(1);
    });
  }

  const dropRevBeforeConflict =
    (await run(crew.book.shared.read())).confirmed?.drops.d1?.fieldRevs.notes ??
    0;
  host.net.setOffline(true);
  crew.net.setOffline(true);
  await host.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'host-final' },
    baseFieldRevs: { notes: dropRevBeforeConflict }
  });
  await crew.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'crew-override' },
    baseFieldRevs: { notes: dropRevBeforeConflict }
  });

  host.net.setOffline(false);
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(4);
  });
  crew.net.setOffline(false);
  await vi.waitFor(() => {
    expect(crew.controller.conflicts).toHaveLength(1);
    expect(crew.controller.session?.rev).toBe(4);
  });
  expect((await run(crew.book.trips())).active?.drops[0]?.notes).toBe(
    'host-final'
  );

  const conflictId = crew.controller.conflicts[0]?.id ?? '';
  const reapplied = await crew.controller.resolveConflictReapply(conflictId);
  expect(reapplied.kind).toBe('ok');
  await vi.waitFor(() => {
    expect(crew.controller.conflicts).toEqual([]);
    expect(host.controller.session?.rev).toBe(5);
  });
  expect((await run(host.book.trips())).active?.drops[0]?.notes).toBe(
    'crew-override'
  );

  const notesRevAfterReapply =
    (await run(crew.book.shared.read())).confirmed?.drops.d1?.fieldRevs.notes ??
    0;
  host.net.setOffline(true);
  crew.net.setOffline(true);
  await host.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'host-v2' },
    baseFieldRevs: { notes: notesRevAfterReapply }
  });
  await crew.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'crew-v2' },
    baseFieldRevs: { notes: notesRevAfterReapply }
  });
  host.net.setOffline(false);
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(6);
  });
  crew.net.setOffline(false);
  await vi.waitFor(() => {
    expect(crew.controller.conflicts).toHaveLength(1);
  });
  await crew.controller.resolveConflictKeepLatest(
    crew.controller.conflicts[0]?.id ?? ''
  );
  expect(crew.controller.conflicts).toEqual([]);
  expect((await run(crew.book.trips())).active?.drops[0]?.notes).toBe(
    'host-v2'
  );

  host.disconnect();
  crew.disconnect();
});

it('handles Host endSession archiving, 7-day expired retention fallback with recovery, Member leaveSession, and Host removeMember auto-rotate & block', async () => {
  const host = createDevice(server, timers, 'host-1');
  const crewA = createDevice(server, timers, 'crew-a');
  const crewB = createDevice(server, timers, 'crew-b');

  await host.controller.createSession();
  const initialCode = host.controller.session?.inviteCode ?? '';
  const sessionId = host.controller.session?.sessionId ?? '';
  await crewA.controller.joinSession({ code: initialCode });
  await crewB.controller.joinSession({ code: initialCode });
  await vi.waitFor(() => {
    expect(host.controller.session?.memberCount).toBe(3);
  });

  await host.controller.enqueueSharedOp(placeOp('d1', 'g1'));
  await host.controller.enqueueSharedOp({
    type: 'moveDrop',
    dropId: 'd1',
    moveId: 'mv-1',
    at: T0 + 2_000,
    position: POS_B
  });
  await vi.waitFor(() => {
    expect(crewA.controller.session?.rev).toBe(2);
    expect(crewB.controller.session?.rev).toBe(2);
  });

  crewA.net.setOffline(true);
  await crewA.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'unsent-before-removal' },
    baseFieldRevs: { notes: 0 }
  });
  const removed = await host.controller.removeMember('crew-a');
  expect(removed.kind).toBe('ok');
  const rotatedCode = removed.kind === 'ok' ? removed.inviteCode : '';
  expect(rotatedCode).not.toBe(initialCode);

  crewA.net.setOffline(false);
  await vi.waitFor(() => {
    expect(crewA.controller.session).toBeNull();
    expect(crewA.controller.recovery).toHaveLength(1);
  });
  expect(crewA.controller.recovery[0]?.reason).toBe('removed');
  expect((await run(crewA.book.trips())).past.map((t) => t.id)).toContain(
    archiveTripIdFor(sessionId, 'crew-a')
  );

  const rejoinBlocked = await crewA.controller.joinSession({
    code: rotatedCode
  });
  expect(rejoinBlocked.kind).toBe('removed');

  const crewC = createDevice(server, timers, 'crew-c');
  await crewC.controller.joinSession({ code: rotatedCode });
  await vi.waitFor(() => {
    expect(crewC.controller.session?.rev).toBe(2);
  });
  const leftRes = await crewC.controller.leaveSession();
  expect(leftRes.kind).toBe('ok');
  expect(crewC.controller.session).toBeNull();
  expect((await run(crewC.book.trips())).past.map((t) => t.id)).toContain(
    archiveTripIdFor(sessionId, 'crew-c')
  );

  crewB.net.setOffline(true);
  await crewB.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'offline-past-7d' },
    baseFieldRevs: { notes: 0 }
  });

  const ended = await host.controller.endSession();
  expect(ended.kind).toBe('ok');
  expect(host.controller.session).toBeNull();
  const hostPast = (await run(host.book.trips())).past;
  expect(hostPast.map((trip) => trip.id)).toContain(
    archiveTripIdFor(sessionId, 'host-1')
  );
  expect(Result.isSuccess(decodeTrip(hostPast[0]))).toBe(true);
  expect('moveId' in (hostPast[0]?.drops[0]?.moves?.[0] ?? {})).toBe(false);

  const eightDays = 8 * 24 * 60 * 60 * 1000;
  timers.advance(eightDays);
  crewB.net.setOffline(false);
  await vi.waitFor(() => {
    expect(crewB.controller.session).toBeNull();
    expect(crewB.controller.recovery).toHaveLength(1);
  });
  expect((await run(crewB.book.trips())).past.map((t) => t.id)).toContain(
    archiveTripIdFor(sessionId, 'crew-b')
  );

  host.disconnect();
  crewA.disconnect();
  crewB.disconnect();
  crewC.disconnect();
});

it('restores active session on a second device via listActiveSession, warns before sign-out with unsent edits, fences account switches, and serializes flush via lock & backoff', async () => {
  const phone1 = createDevice(server, timers, 'user-a');
  await phone1.controller.createSession();
  const sessionId = phone1.controller.session?.sessionId ?? '';
  await phone1.controller.enqueueSharedOp(placeOp('d-sync', 'g-sync'));
  await vi.waitFor(() => {
    expect(phone1.controller.session?.rev).toBe(1);
  });
  expect(phone1.lockCalls).toContain(`krab-shared-sync-${sessionId}`);

  const phone2 = createDevice(server, timers, 'user-a');
  await vi.waitFor(() => {
    expect(phone2.controller.session?.sessionId).toBe(sessionId);
    expect(phone2.controller.status).toBe('live');
  });
  expect(
    (await run(phone2.book.trips())).active?.drops.map((d) => d.id)
  ).toEqual(['d-sync']);

  phone2.net.setOffline(true);
  await phone2.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd-sync',
    patch: { notes: 'queued-offline' },
    baseFieldRevs: { notes: 0 }
  });
  await vi.waitFor(() => {
    expect(phone2.controller.pendingCount).toBe(1);
  });

  const blockedSignOut = await phone2.controller.signOut();
  expect(blockedSignOut).toEqual({ kind: 'unsent-edits', pendingCount: 1 });

  const forcedSignOut = await phone2.controller.signOut({ force: true });
  expect(forcedSignOut).toEqual({ kind: 'ok' });
  expect(phone2.net.closeCount()).toBeGreaterThanOrEqual(1);
  expect(phone2.controller.session).toBeNull();
  expect(phone2.controller.recovery).toEqual([]);

  phone2.auth.setUser('user-b', true);
  await vi.waitFor(() => {
    expect(phone2.controller.owner).toBe('user-b');
  });
  expect(phone2.controller.session).toBeNull();
  expect(phone2.controller.recovery).toEqual([]);

  phone2.auth.setUser('user-a', true);
  await vi.waitFor(() => {
    expect(phone2.controller.recovery).toHaveLength(1);
    expect(phone2.controller.recovery[0]?.reason).toBe('signed-out');
  });
  await phone2.controller.dismissRecovery();
  expect(phone2.controller.recovery).toEqual([]);

  phone1.net.setOffline(true);
  await phone1.controller.enqueueSharedOp(placeOp('d-backoff', 'g-backoff'));
  await vi.waitFor(() => {
    expect(phone1.controller.status).toBe('offline');
  });
  phone1.net.setOffline(false);
  await vi.waitFor(() => {
    expect(phone1.controller.pendingCount).toBe(0);
    expect(phone1.controller.session?.rev).toBe(2);
  });

  phone1.disconnect();
  phone2.disconnect();
});

it('auto-flushes book.placeDrop into shared outbox, rebases chained same-field offline edits without self-conflict, handles partner-delete reapply, and rotates invite codes', async () => {
  const host = createDevice(server, timers, 'host-1');
  const crew = createDevice(server, timers, 'crew-1');

  await host.controller.createSession();
  const oldCode = host.controller.session?.inviteCode ?? '';
  await crew.controller.joinSession({ code: oldCode });
  await vi.waitFor(() => {
    expect(crew.controller.status).toBe('live');
  });

  const rotated = await host.controller.rotateInvite();
  expect(rotated.kind).toBe('ok');
  if (rotated.kind === 'ok') {
    expect(rotated.inviteCode).not.toBe(oldCode);
    expect(host.controller.session?.inviteCode).toBe(rotated.inviteCode);
  }
  const stalePreview = await crew.controller.previewInvite(oldCode);
  expect(stalePreview.kind).toBe('not-found');

  const placed = await run(
    host.book.placeDrop({ kind: 'pot', code: 'A1' }).result
  );
  expect(placed.opId).toBeDefined();
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(1);
  });
  expect((await run(crew.book.trips())).active?.drops.map((d) => d.id)).toEqual(
    [placed.drop.id]
  );

  host.net.setOffline(true);
  await host.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: placed.drop.id,
    patch: { notes: 'first-offline' },
    baseFieldRevs: { notes: 0 }
  });
  await host.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: placed.drop.id,
    patch: { notes: 'second-offline' },
    baseFieldRevs: { notes: 0 }
  });
  expect((await run(host.book.trips())).active?.drops[0]?.notes).toBe(
    'second-offline'
  );

  host.net.setOffline(false);
  await vi.waitFor(() => {
    expect(host.controller.pendingCount).toBe(0);
    expect(crew.controller.session?.rev).toBe(3);
  });
  expect(host.controller.conflicts).toEqual([]);
  expect((await run(crew.book.trips())).active?.drops[0]?.notes).toBe(
    'second-offline'
  );

  const notesRev =
    (await run(crew.book.shared.read())).confirmed?.drops[placed.drop.id]
      ?.fieldRevs.notes ?? 0;
  crew.net.setOffline(true);
  await host.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: placed.drop.id,
    patch: { notes: 'host-before-delete' },
    baseFieldRevs: { notes: notesRev }
  });
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(4);
  });
  await crew.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: placed.drop.id,
    patch: { notes: 'crew-conflicting' },
    baseFieldRevs: { notes: notesRev }
  });
  crew.net.setOffline(false);
  await vi.waitFor(() => {
    expect(crew.controller.conflicts).toHaveLength(1);
  });

  await host.controller.enqueueSharedOp({
    type: 'deleteDrop',
    dropId: placed.drop.id
  });
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(5);
  });
  const reapplyAfterDelete = await crew.controller.resolveConflictReapply(
    crew.controller.conflicts[0]?.id ?? ''
  );
  expect(reapplyAfterDelete).toEqual({ kind: 'deleted' });
  expect(crew.controller.conflicts).toEqual([]);

  host.disconnect();
  crew.disconnect();
});

const hasAckedRev = (state: SharedLocalState, rev: number) =>
  state.outbox.some((entry) => entry.ackedRev === rev);

const hasAnyAcked = (state: SharedLocalState) =>
  state.outbox.some((entry) => entry.ackedRev !== undefined);

const settle = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 30);
  });

it('backs off instead of spinning when an acked same-field edit blocks the batch and pullOps keeps failing', async () => {
  const host = createDevice(server, timers, 'host-1');
  await host.controller.createSession();
  await host.controller.enqueueSharedOp(placeOp('d1', 'g1'));
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(1);
  });

  host.net.setPushPaused(true);
  host.net.setFailPulls(true);
  await host.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'a' },
    baseFieldRevs: { notes: 0 }
  });
  await vi.waitFor(async () => {
    expect(hasAckedRev(await run(host.book.shared.read()), 2)).toBe(true);
  });
  host.net.resetPullCount();
  await host.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'b' },
    baseFieldRevs: { notes: 0 }
  });
  await vi.waitFor(() => {
    expect(host.controller.status).toBe('reconnecting');
  });
  await settle();
  const pullsWhileBlocked = host.net.pullCount();
  expect(pullsWhileBlocked).toBeGreaterThan(0);
  expect(pullsWhileBlocked).toBeLessThanOrEqual(2);
  await settle();
  expect(host.net.pullCount()).toBe(pullsWhileBlocked);

  host.net.setFailPulls(false);
  host.net.setPushPaused(false);
  timers.advance(60_000);
  await vi.waitFor(() => {
    expect(host.controller.pendingCount).toBe(0);
    expect(host.controller.session?.rev).toBe(3);
  });
  expect((await run(host.book.trips())).active?.drops[0]?.notes).toBe('b');
  host.disconnect();
});

it('keeps an ended session resumable when the final pullOps fails and archives the complete trip on retry', async () => {
  const host = createDevice(server, timers, 'host-1');
  const crew = createDevice(server, timers, 'crew-1');
  await host.controller.createSession();
  const sessionId = host.controller.session?.sessionId ?? '';
  await crew.controller.joinSession({
    code: host.controller.session?.inviteCode ?? ''
  });
  await vi.waitFor(() => {
    expect(crew.controller.status).toBe('live');
  });

  host.net.setPushPaused(true);
  await crew.controller.enqueueSharedOp(placeOp('d-crew', 'g-crew'));
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(1);
  });
  expect(host.controller.session?.rev).toBe(0);

  host.net.setFailPulls(true);
  const ended = await host.controller.endSession();
  expect(ended).toEqual({ kind: 'error' });
  expect(host.controller.session?.sessionId).toBe(sessionId);
  const archiveId = archiveTripIdFor(sessionId, 'host-1');
  expect((await run(host.book.trips())).past.map((t) => t.id)).not.toContain(
    archiveId
  );
  expect((await run(host.book.shared.read())).archivedByOwner).toEqual({});

  host.net.setFailPulls(false);
  timers.advance(60_000);
  await vi.waitFor(() => {
    expect(host.controller.session).toBeNull();
  });
  const archive = (await run(host.book.trips())).past.find(
    (trip) => trip.id === archiveId
  );
  expect(archive?.drops.map((drop) => drop.id)).toEqual(['d-crew']);
  host.disconnect();
  crew.disconnect();
});

it('reapplies the latest of two queued offline edits after a partner conflict', async () => {
  const host = createDevice(server, timers, 'host-1');
  const crew = createDevice(server, timers, 'crew-1');
  await host.controller.createSession();
  await crew.controller.joinSession({
    code: host.controller.session?.inviteCode ?? ''
  });
  await host.controller.enqueueSharedOp(placeOp('d1', 'g1'));
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(1);
  });

  crew.net.setOffline(true);
  for (const notes of ['first', 'second']) {
    await crew.controller.enqueueSharedOp({
      type: 'editDrop',
      dropId: 'd1',
      patch: { notes },
      baseFieldRevs: { notes: 0 }
    });
  }
  await host.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'partner' },
    baseFieldRevs: { notes: 0 }
  });
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(2);
  });

  crew.net.setOffline(false);
  await vi.waitFor(() => {
    expect(crew.controller.conflicts).toHaveLength(1);
    expect(crew.controller.pendingCount).toBe(0);
  });
  expect(crew.controller.conflicts[0]?.localPatch).toEqual({
    notes: 'second'
  });
  const reapplied = await crew.controller.resolveConflictReapply(
    crew.controller.conflicts[0]?.id ?? ''
  );
  expect(reapplied.kind).toBe('ok');
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(3);
  });
  expect((await run(host.book.trips())).active?.drops[0]?.notes).toBe('second');
  host.disconnect();
  crew.disconnect();
});

it('attaches to the replacement session when the old session reports left after an interrupted switch', async () => {
  const hostA = createDevice(server, timers, 'host-a');
  const hostB = createDevice(server, timers, 'host-b');
  await hostA.controller.createSession();
  await hostB.controller.createSession();
  const sessionB = hostB.controller.session?.sessionId ?? '';
  const sessionA = hostA.controller.session?.sessionId ?? '';

  const phone1 = createDevice(server, timers, 'crew-1');
  await phone1.controller.joinSession({
    code: hostA.controller.session?.inviteCode ?? ''
  });
  await vi.waitFor(() => {
    expect(phone1.controller.status).toBe('live');
  });

  const switched = await server.call<{ kind: string }>(joinSession, 'crew-1', {
    code: hostB.controller.session?.inviteCode ?? '',
    replaceSessionId: sessionA
  });
  expect(switched.kind).toBe('ok');
  await server.broadcastSession(sessionA);
  await vi.waitFor(() => {
    expect(phone1.controller.session?.sessionId).toBe(sessionB);
    expect(phone1.controller.status).toBe('live');
  });
  hostA.disconnect();
  hostB.disconnect();
  phone1.disconnect();
});

it('adopts the replacement session when applyOps, pullOps, or snapshot restore observes left before watchHead', async () => {
  const hostA = createDevice(server, timers, 'host-a');
  const hostB = createDevice(server, timers, 'host-b');
  await hostA.controller.createSession();
  await hostB.controller.createSession();
  await hostA.controller.enqueueSharedOp(placeOp('d1', 'g1'));
  await vi.waitFor(() => {
    expect(hostA.controller.session?.rev).toBe(1);
  });
  const sessionA = hostA.controller.session?.sessionId ?? '';
  const sessionB = hostB.controller.session?.sessionId ?? '';
  const codeA = hostA.controller.session?.inviteCode ?? '';
  const codeB = hostB.controller.session?.inviteCode ?? '';

  const viaFlush = createDevice(server, timers, 'crew-flush');
  await viaFlush.controller.joinSession({ code: codeA });
  await vi.waitFor(() => {
    expect(viaFlush.controller.status).toBe('live');
  });
  viaFlush.net.setPushPaused(true);
  const switchedFlush = await server.call<{ kind: string }>(
    joinSession,
    'crew-flush',
    { code: codeB, replaceSessionId: sessionA }
  );
  expect(switchedFlush.kind).toBe('ok');
  await viaFlush.controller.enqueueSharedOp(placeOp('d-flush', 'g-flush'));
  await vi.waitFor(() => {
    expect(viaFlush.controller.session?.sessionId).toBe(sessionB);
  });
  expect(viaFlush.controller.recovery.map((item) => item.op.type)).toEqual([
    'placeDrop'
  ]);
  viaFlush.net.setPushPaused(false);
  await server.broadcastSession(sessionB);
  await vi.waitFor(() => {
    expect(viaFlush.controller.status).toBe('live');
  });

  const viaPull = createDevice(server, timers, 'crew-pull');
  await viaPull.controller.joinSession({ code: codeA });
  await vi.waitFor(() => {
    expect(viaPull.controller.status).toBe('live');
  });
  viaPull.net.setPushPaused(true);
  viaPull.net.setFailPulls(true);
  await viaPull.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'first' },
    baseFieldRevs: { notes: 0 }
  });
  await vi.waitFor(async () => {
    expect(hasAnyAcked(await run(viaPull.book.shared.read()))).toBe(true);
  });
  await viaPull.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'second' },
    baseFieldRevs: { notes: 0 }
  });
  await vi.waitFor(() => {
    expect(viaPull.controller.status).toBe('reconnecting');
  });
  const switchedPull = await server.call<{ kind: string }>(
    joinSession,
    'crew-pull',
    { code: codeB, replaceSessionId: sessionA }
  );
  expect(switchedPull.kind).toBe('ok');
  viaPull.net.setFailPulls(false);
  timers.advance(60_000);
  await vi.waitFor(() => {
    expect(viaPull.controller.session?.sessionId).toBe(sessionB);
  });

  const viaRestore = createDevice(server, timers, 'crew-restore');
  await viaRestore.controller.joinSession({ code: codeA });
  await vi.waitFor(() => {
    expect(viaRestore.controller.status).toBe('live');
  });
  viaRestore.net.setPushPaused(true);
  await server.call(leaveSession, 'crew-restore', { sessionId: sessionA });
  await server.call(joinSession, 'crew-restore', { code: codeA });
  let switchedDuringRestore = false;
  viaRestore.net.setOnSnapshotPage(async (callIndex) => {
    if (callIndex !== 1 || switchedDuringRestore) return;
    switchedDuringRestore = true;
    await server.call(joinSession, 'crew-restore', {
      code: codeB,
      replaceSessionId: sessionA
    });
  });
  await viaRestore.controller.enqueueSharedOp(
    placeOp('d-restore', 'g-restore')
  );
  await vi.waitFor(() => {
    expect(viaRestore.controller.session?.sessionId).toBe(sessionB);
  });
  expect(switchedDuringRestore).toBe(true);

  hostA.disconnect();
  hostB.disconnect();
  viaFlush.disconnect();
  viaPull.disconnect();
  viaRestore.disconnect();
});

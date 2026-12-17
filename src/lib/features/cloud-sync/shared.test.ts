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
import { pull, pushBatch } from '../../../../convex/trips';
import {
  archiveTripIdFor,
  decodeTrip,
  sharedProvisionalArchiveTripId,
  tripBook,
  type SharedHead,
  type SharedLocalState,
  type SharedOp,
  type SharedSnapshotPage,
  type Trip,
  type TripBook
} from '#lib/features/trip/index.js';
import { SyncEngine, type SyncTimers } from './engine';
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
import { createFakeConvexDb, handlerOf } from './fake-convex-db';
import {
  syncFailed,
  type PullPage,
  type PushResult,
  type SyncTransport
} from './transport';

const T0 = Date.UTC(2026, 7, 1, 14, 0, 0);
const POS_A = { lat: 47.6101, lon: -122.4021, accuracyM: 5 };
const POS_B = { lat: 47.6202, lon: -122.4122, accuracyM: 6 };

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
  const store = createFakeConvexDb();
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
  const remoteEvents: {
    readonly kind: string;
    readonly owner: string | null;
  }[] = [];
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
    },
    onRemoteEvent: (event) => {
      remoteEvents.push({ kind: event.kind, owner: controller.owner });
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
    remoteEvents,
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
    sharedProvisionalArchiveTripId(sessionA, 'crew-1', 1)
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
    sharedProvisionalArchiveTripId(sessionId, 'crew-c', 1)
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

it('preserves user writes on server not-found acks and across direct account switches on the same device', async () => {
  const host = createDevice(server, timers, 'host-gap');
  const crew = createDevice(server, timers, 'crew-gap');

  await host.controller.createSession();
  const code = host.controller.session?.inviteCode ?? '';
  await crew.controller.joinSession({ code });
  await vi.waitFor(() => {
    expect(crew.controller.status).toBe('live');
  });

  crew.net.setOffline(true);
  await host.controller.enqueueSharedOp({
    type: 'upsertRosterGear',
    gearId: 'g-host-red',
    code: 'Red',
    kind: 'pot'
  });
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(1);
  });

  await crew.controller.enqueueSharedOp({
    type: 'upsertRosterGear',
    gearId: 'g-crew-red',
    code: 'Red',
    kind: 'pot'
  });
  await crew.controller.enqueueSharedOp({
    type: 'renameRosterGear',
    gearId: 'g-crew-red',
    code: 'Red 2'
  });

  crew.net.setOffline(false);
  await vi.waitFor(() => {
    expect(crew.controller.pendingCount).toBe(0);
    expect(crew.controller.recovery).toHaveLength(1);
  });
  expect(crew.controller.recovery[0]).toEqual(
    expect.objectContaining({
      owner: 'crew-gap',
      reason: 'rejected',
      detail: 'not-found'
    })
  );

  const sharedPhone = createDevice(server, timers, 'acct-a');
  await sharedPhone.controller.createSession();
  const sessionA = sharedPhone.controller.session?.sessionId ?? '';
  await sharedPhone.controller.enqueueSharedOp(placeOp('d-acct-a', 'g-acct-a'));
  await vi.waitFor(() => {
    expect(sharedPhone.controller.session?.rev).toBe(1);
  });

  sharedPhone.net.setOffline(true);
  await sharedPhone.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd-acct-a',
    patch: { notes: 'account-a-offline-note' },
    baseFieldRevs: { notes: 0 }
  });
  await vi.waitFor(() => {
    expect(sharedPhone.controller.pendingCount).toBe(1);
  });

  sharedPhone.net.setOffline(false);
  sharedPhone.auth.setUser('acct-b', true);
  await vi.waitFor(() => {
    expect(sharedPhone.controller.owner).toBe('acct-b');
  });
  const createdB = await sharedPhone.controller.createSession();
  expect(createdB.kind).toBe('ok');
  expect(sharedPhone.controller.recovery).toEqual([]);
  expect((await run(sharedPhone.book.trips())).past).toEqual([]);

  sharedPhone.net.setOffline(true);
  sharedPhone.auth.setUser('acct-a', false);
  await vi.waitFor(() => {
    expect(sharedPhone.controller.owner).toBe('acct-a');
    expect(sharedPhone.controller.recovery).toHaveLength(1);
  });
  expect(sharedPhone.controller.recovery[0]).toEqual(
    expect.objectContaining({
      owner: 'acct-a',
      sessionId: sessionA,
      reason: 'signed-out'
    })
  );
  const tripsA = await run(sharedPhone.book.trips());
  expect(tripsA.past.map((trip) => trip.id)).toEqual([
    sharedProvisionalArchiveTripId(sessionA, 'acct-a', 1)
  ]);

  host.disconnect();
  crew.disconnect();
  sharedPhone.disconnect();
});

it('suppresses late conflict notices when the signed-in owner changes during recordOpResults', async () => {
  const host = createDevice(server, timers, 'host-notice');
  const idb = new IDBFactory();
  const book = tripBook({
    idb,
    clock: { now: timers.now, sleepUntil: () => Effect.void },
    positions: {
      latest: () => ({ ...POS_A, at: timers.now() }),
      denied: () => false,
      subscribe: () => () => undefined
    },
    stored: () => undefined
  });
  let holdNextRecord = false;
  let releaseRecord: (() => void) | null = null;
  let recordEntered: (() => void) | null = null;
  const entered = new Promise<void>((resolve) => {
    recordEntered = resolve;
  });
  const pauseGate = new Promise<void>((resolve) => {
    releaseRecord = resolve;
  });
  const pauseResult = <T>(result: T) =>
    Effect.promise(async () => {
      recordEntered?.();
      await pauseGate;
      return result;
    });
  const wrappedStore = {
    ...book.shared,
    recordOpResults: (
      args: Parameters<typeof book.shared.recordOpResults>[0]
    ) => {
      const inner = book.shared.recordOpResults(args);
      if (!holdNextRecord) return inner;
      holdNextRecord = false;
      return Effect.flatMap(inner, pauseResult);
    }
  };
  const auth = createFakeAuth('acct-a', true);
  const net = server.createTransport();
  const remoteEvents: {
    readonly kind: string;
    readonly owner: string | null;
  }[] = [];
  const controller = new SharedSessionController({
    store: wrappedStore,
    transport: net.transport,
    auth: auth.auth,
    timers: timers.timers,
    now: timers.now,
    random: () => 0.5,
    onRemoteEvent: (event) => {
      remoteEvents.push({ kind: event.kind, owner: controller.owner });
    }
  });
  const disconnect = controller.connect();

  await host.controller.createSession();
  const code = host.controller.session?.inviteCode ?? '';
  await host.controller.enqueueSharedOp(placeOp('d1', 'g1'));
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(1);
  });

  await controller.joinSession({ code });
  await vi.waitFor(() => {
    expect(controller.status).toBe('live');
  });

  net.setOffline(true);
  await host.controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'host-won' },
    baseFieldRevs: { notes: 0 }
  });
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(2);
  });

  await controller.enqueueSharedOp({
    type: 'editDrop',
    dropId: 'd1',
    patch: { notes: 'acct-a-conflict' },
    baseFieldRevs: { notes: 0 }
  });

  holdNextRecord = true;
  net.setOffline(false);
  await entered;

  auth.setUser('acct-b', true);
  await vi.waitFor(() => {
    expect(controller.owner).toBe('acct-b');
  });
  const release = releaseRecord as (() => void) | null;
  release?.();
  await vi.waitFor(() => {
    expect(controller.inFlight).toBe(false);
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(
    remoteEvents.filter(
      (entry) => entry.kind === 'conflict' && entry.owner === 'acct-b'
    )
  ).toEqual([]);

  disconnect();
  host.disconnect();
});

it('retries outbox drain without an unhandled rejection when Web Locks rejects', async () => {
  const idb = new IDBFactory();
  const book = tripBook({
    idb,
    clock: { now: timers.now, sleepUntil: () => Effect.void },
    positions: {
      latest: () => ({ ...POS_A, at: timers.now() }),
      denied: () => false,
      subscribe: () => () => undefined
    },
    stored: () => undefined
  });
  const auth = createFakeAuth('lock-host', true);
  const net = server.createTransport();
  let rejectNextLock = false;
  let rejectedLocks = 0;
  const controller = new SharedSessionController({
    store: book.shared,
    transport: net.transport,
    auth: auth.auth,
    timers: timers.timers,
    now: timers.now,
    random: () => 0.5,
    requestLock: (_name, task) => {
      if (rejectNextLock) {
        rejectNextLock = false;
        rejectedLocks += 1;
        return Promise.reject(
          new Error('The provided callback is no longer runnable.')
        );
      }
      return task();
    }
  });
  const disconnect = controller.connect();

  await controller.createSession();
  rejectNextLock = true;
  await controller.enqueueSharedOp(placeOp('d-lock', 'g-lock'));
  await vi.waitFor(() => {
    expect(rejectedLocks).toBe(1);
  });
  expect(controller.pendingCount).toBe(1);

  timers.advance(300);
  await vi.waitFor(() => {
    expect(controller.session?.rev).toBe(1);
    expect(controller.pendingCount).toBe(0);
  });

  disconnect();
});

const pastDropIds = async (
  book: TripBook,
  tripId: string
): Promise<readonly string[] | undefined> => {
  const trips = await run(book.trips());
  const found = trips.past.find((trip) => trip.id === tripId);
  return found?.drops.map((drop) => drop.id);
};

it('preserves same-owner same-session outbox entries when a delayed join snapshot installs', async () => {
  const host = createDevice(server, timers, 'host');
  await host.controller.createSession();
  const code = host.controller.session?.inviteCode ?? '';

  const crew = createDevice(server, timers, 'crew');
  const queueOfflineDropFromSecondTab = async () => {
    const tab = createDevice(server, timers, 'crew', { idb: crew.idb });
    await tab.controller.syncNow();
    await vi.waitFor(() => {
      expect(tab.controller.status).toBe('live');
    });
    tab.net.setOffline(true);
    await tab.controller.enqueueSharedOp(placeOp('d-race', 'g-race'));
    const before = await run(tab.book.shared.read());
    expect(before.outbox).toHaveLength(1);
    tab.disconnect();
  };
  crew.net.setOnSnapshotPage(queueOfflineDropFromSecondTab);

  expect((await crew.controller.joinSession({ code })).kind).toBe('ok');
  const afterInstall = await run(crew.book.trips());
  expect(afterInstall.active?.drops.map((drop) => drop.id)).toContain('d-race');

  await crew.controller.syncNow();
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(1);
    expect(crew.controller.session?.rev).toBe(1);
    expect(crew.controller.pendingCount).toBe(0);
  });
  expect(
    (await run(host.book.trips())).active?.drops.map((drop) => drop.id)
  ).toContain('d-race');

  crew.disconnect();
  host.disconnect();
});

it('resumes finalization on restart after durable ended state, both online and across transient final pull failure', async () => {
  const host = createDevice(server, timers, 'host');
  await host.controller.createSession();
  const sessionId = host.controller.session?.sessionId ?? '';
  const code = host.controller.session?.inviteCode ?? '';
  await host.controller.enqueueSharedOp(placeOp('d1', 'g1'));
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(1);
  });

  const crew = createDevice(server, timers, 'crew');
  await crew.controller.joinSession({ code });
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(1);
  });
  crew.disconnect();

  await host.controller.enqueueSharedOp(placeOp('d2', 'g2'));
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(2);
  });
  host.disconnect();

  const endAt = T0 + 3_000;
  await server.call(endSession, 'host', {
    sessionId,
    opId: 'finish-durable',
    endedAt: endAt
  });
  const hostPage = await server.call<PullOpsResponse>(pullOps, 'host', {
    sessionId,
    afterRev: 2
  });
  expect(hostPage.kind).toBe('ok');
  if (hostPage.kind === 'ok') {
    await run(
      host.book.shared.applyRemoteOps({
        owner: 'host',
        sessionId,
        ops: hostPage.ops
      })
    );
  }
  expect((await run(host.book.shared.read())).session?.endedAt).toBe(endAt);

  const restartedHost = createDevice(server, timers, 'host', { idb: host.idb });
  await restartedHost.controller.syncNow();
  const hostArchiveId = archiveTripIdFor(sessionId, 'host');
  await vi.waitFor(async () => {
    expect(await pastDropIds(restartedHost.book, hostArchiveId)).toEqual([
      'd1',
      'd2'
    ]);
  });
  expect(restartedHost.controller.session).toBeNull();
  restartedHost.disconnect();

  await run(
    crew.book.shared.updateHeadMeta({
      owner: 'crew',
      sessionId,
      patch: { endedAt: endAt }
    })
  );
  const restartedCrew = createDevice(server, timers, 'crew', { idb: crew.idb });
  restartedCrew.net.setFailPulls(true);
  await restartedCrew.controller.syncNow();
  expect((await run(restartedCrew.book.trips())).past).toEqual([]);

  restartedCrew.net.setFailPulls(false);
  timers.advance(2_000);
  const crewArchiveId = archiveTripIdFor(sessionId, 'crew');
  await vi.waitFor(async () => {
    expect(await pastDropIds(restartedCrew.book, crewArchiveId)).toEqual([
      'd1',
      'd2'
    ]);
  });
  expect(restartedCrew.controller.session).toBeNull();
  restartedCrew.disconnect();
});

it('keeps leave archives provisional so leaving, rejoining, and ending preserves all drops without duplicates', async () => {
  const host = createDevice(server, timers, 'host');
  const crew = createDevice(server, timers, 'crew');
  await host.controller.createSession();
  const sessionId = host.controller.session?.sessionId ?? '';
  const code = host.controller.session?.inviteCode ?? '';
  await host.controller.enqueueSharedOp(placeOp('d1', 'g1'));
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(1);
  });

  await crew.controller.joinSession({ code });
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(1);
  });
  await crew.controller.leaveSession();
  await vi.waitFor(() => {
    expect(crew.controller.session).toBeNull();
  });

  const provisionalId = sharedProvisionalArchiveTripId(sessionId, 'crew', 1);
  const archiveId = archiveTripIdFor(sessionId, 'crew');
  const afterLeave = await run(crew.book.trips());
  expect(afterLeave.past.map((trip) => trip.id)).toEqual([provisionalId]);
  expect(afterLeave.past[0]?.drops.map((drop) => drop.id)).toEqual(['d1']);

  await crew.controller.joinSession({ code });
  await vi.waitFor(() => {
    expect(crew.controller.status).toBe('live');
  });
  expect((await run(crew.book.trips())).past).toEqual([]);
  expect((await run(crew.book.sync.readSyncState())).missing).toBe(0);

  await host.controller.enqueueSharedOp(placeOp('d2', 'g2'));
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(2);
  });

  await host.controller.endSession();
  await vi.waitFor(() => {
    expect(crew.controller.session).toBeNull();
  });
  await vi.waitFor(async () => {
    expect(await pastDropIds(crew.book, archiveId)).toEqual(['d1', 'd2']);
  });
  expect((await run(crew.book.trips())).past.map((trip) => trip.id)).toEqual([
    archiveId
  ]);
  expect((await run(crew.book.shared.read())).archivedByOwner.crew).toContain(
    sessionId
  );

  host.disconnect();
  crew.disconnect();
});

it('routes unexpected #flushUnderLock defects through exponential backoff instead of 250ms lock retries', async () => {
  const idb = new IDBFactory();
  const book = tripBook({
    idb,
    clock: { now: timers.now, sleepUntil: () => Effect.void },
    positions: {
      latest: () => ({ ...POS_A, at: timers.now() }),
      denied: () => false,
      subscribe: () => () => undefined
    },
    stored: () => undefined
  });
  const auth = createFakeAuth('defect-host', true);
  const net = server.createTransport();
  let applyAttempts = 0;
  const wrappedTransport: SharedTransport = {
    ...net.transport,
    applyOps: (args) =>
      Effect.suspend(() => {
        applyAttempts += 1;
        if (applyAttempts === 1) return Effect.die('unexpected-flush-defect');
        return net.transport.applyOps(args);
      })
  };
  const controller = new SharedSessionController({
    store: book.shared,
    transport: wrappedTransport,
    auth: auth.auth,
    timers: timers.timers,
    now: timers.now,
    random: () => 0
  });
  const disconnect = controller.connect();

  await controller.createSession();
  await vi.waitFor(() => {
    expect(controller.status).toBe('live');
  });
  await controller.enqueueSharedOp(placeOp('d-defect', 'g-defect'));
  await vi.waitFor(() => {
    expect(applyAttempts).toBe(1);
    expect(controller.status).toBe('reconnecting');
  });

  timers.advance(300);
  await Promise.resolve();
  expect(applyAttempts).toBe(1);

  timers.advance(300);
  await vi.waitFor(() => {
    expect(applyAttempts).toBe(2);
    expect(controller.session?.rev).toBe(1);
    expect(controller.pendingCount).toBe(0);
  });

  disconnect();
});

type WireSoloChange = {
  readonly tripId: string;
  readonly serverRevision: number;
  readonly deleted: boolean;
  readonly payload: Trip | null;
};

type WireSoloPull = {
  readonly kind: 'ok';
  readonly changes: readonly WireSoloChange[];
  readonly cursor: number;
  readonly hasMore: boolean;
};

type WireSoloPushResult =
  | {
      readonly status: 'ok';
      readonly tripId: string;
      readonly serverRevision: number;
    }
  | {
      readonly status: 'conflict';
      readonly tripId: string;
      readonly serverRevision: number | null;
      readonly deleted: boolean;
      readonly serverTrip: Trip | null;
    };

type WireSoloPush = {
  readonly kind: 'ok';
  readonly results: readonly WireSoloPushResult[];
};

const toPushResult = (item: WireSoloPushResult): PushResult =>
  item.status === 'ok'
    ? item
    : {
        status: 'conflict',
        tripId: item.tripId,
        serverRevision: item.serverRevision,
        trip: item.deleted ? null : item.serverTrip
      };

const toWirePushItem = ({
  tripId,
  trip,
  expectedRevision
}: {
  readonly tripId: string;
  readonly trip: Trip | null;
  readonly expectedRevision: number | null;
}) => ({
  tripId,
  payload: trip,
  expectedRevision,
  deleted: trip === null
});

const toRemoteTrip = (change: WireSoloChange) => ({
  tripId: change.tripId,
  serverRevision: change.serverRevision,
  trip: change.deleted ? null : change.payload
});

const createSoloSyncEngine = (
  fakeServer: ReturnType<typeof createFakeServer>,
  fakeTimers: ReturnType<typeof createFakeTimers>,
  book: TripBook,
  userId: string,
  options?: { readonly failDeleteAck?: () => boolean }
) => {
  let batch = 0;
  const transport: SyncTransport = {
    push: (token, b) =>
      Effect.gen(function* () {
        const items = b.items.map(toWirePushItem);
        const reply = yield* Effect.promise(() =>
          fakeServer.call<WireSoloPush>(pushBatch, token, {
            protocol: 3,
            batchId: b.batchId,
            items
          })
        );
        if (
          options?.failDeleteAck?.() &&
          b.items.some((item) => item.trip === null)
        ) {
          return yield* Effect.fail(syncFailed('offline'));
        }
        return reply.results.map(toPushResult);
      }),
    pull: (token, sinceRevision, limit) =>
      Effect.promise(async (): Promise<PullPage> => {
        const page = await fakeServer.call<WireSoloPull>(pull, token, {
          sinceRevision,
          limit
        });
        return {
          cursor: page.cursor,
          hasMore: page.hasMore,
          changes: page.changes.map(toRemoteTrip)
        };
      })
  };
  return new SyncEngine({
    trips: book.sync,
    timers: fakeTimers.timers,
    token: () => Effect.succeed(userId),
    random: () => 0.5,
    changed: () => undefined,
    batchId: () => `batch-${String((batch += 1))}`,
    transport
  });
};

it('preserves the complete terminal archive across a lost provisional-delete ack and removes stale provisional archives on 0-drop end', async () => {
  const host = createDevice(server, timers, 'host');
  const crew = createDevice(server, timers, 'crew');
  await run(crew.book.sync.resetSyncState('crew'));

  await host.controller.createSession();
  const sessionId = host.controller.session?.sessionId ?? '';
  const code = host.controller.session?.inviteCode ?? '';
  await host.controller.enqueueSharedOp(placeOp('d1', 'g1'));
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(1);
  });

  await crew.controller.joinSession({ code });
  await crew.controller.leaveSession();
  await vi.waitFor(() => {
    expect(crew.controller.session).toBeNull();
  });
  const firstOutbox = (await run(crew.book.sync.readSyncState())).outbox;
  expect(firstOutbox).toHaveLength(1);
  const provisionalId = firstOutbox[0]?.tripId ?? '';
  expect(firstOutbox[0]?.trip?.drops.map((d) => d.id)).toEqual(['d1']);

  let dropDeleteAck = true;
  const syncEngine = createSoloSyncEngine(server, timers, crew.book, 'crew', {
    failDeleteAck: () => dropDeleteAck
  });
  await syncEngine.start('crew');
  expect((await run(crew.book.sync.readSyncState())).outbox).toEqual([]);

  await crew.controller.joinSession({ code });
  await vi.waitFor(() => {
    expect(crew.controller.status).toBe('live');
  });
  expect((await run(crew.book.trips())).past).toEqual([]);

  const deleteOutbox = (await run(crew.book.sync.readSyncState())).outbox;
  expect(deleteOutbox).toHaveLength(1);
  expect(deleteOutbox[0]?.tripId).toBe(provisionalId);
  expect(deleteOutbox[0]?.trip).toBeNull();
  expect(deleteOutbox[0]?.expectedRevision).toBe(1);

  await syncEngine.syncNow();
  expect(syncEngine.state.phase).toBe('offline');
  const serverTombstone = await server.call<WireSoloPull>(pull, 'crew', {
    sinceRevision: 1
  });
  expect(serverTombstone.changes).toEqual([
    {
      tripId: provisionalId,
      serverRevision: 2,
      deleted: true,
      payload: null
    }
  ]);
  syncEngine.stop();

  await host.controller.enqueueSharedOp(placeOp('d2', 'g2'));
  await vi.waitFor(() => {
    expect(crew.controller.session?.rev).toBe(2);
  });
  await host.controller.endSession();
  await vi.waitFor(() => {
    expect(crew.controller.session).toBeNull();
  });

  const terminalId = archiveTripIdFor(sessionId, 'crew');
  expect(terminalId).not.toBe(provisionalId);
  expect((await run(crew.book.trips())).past.map((t) => t.id)).toEqual([
    terminalId
  ]);

  dropDeleteAck = false;
  await syncEngine.start('crew');
  const reloaded = await run(crew.book.trips());
  const finalSync = await run(crew.book.sync.readSyncState());
  expect(reloaded.past.map((t) => t.id)).toEqual([terminalId]);
  expect(reloaded.past[0]?.drops.map((d) => d.id)).toEqual(['d1', 'd2']);
  expect(finalSync.outbox).toEqual([]);

  const serverAll = await server.call<WireSoloPull>(pull, 'crew', {
    sinceRevision: 0
  });
  expect(serverAll.changes).toEqual([
    {
      tripId: provisionalId,
      serverRevision: 2,
      deleted: true,
      payload: null
    },
    expect.objectContaining({
      tripId: terminalId,
      deleted: false
    })
  ]);
  expect(
    serverAll.changes
      .find((c) => c.tripId === terminalId)
      ?.payload?.drops.map((d) => d.id)
  ).toEqual(['d1', 'd2']);
  syncEngine.stop();

  const hostZero = createDevice(server, timers, 'host-zero');
  const crewZero = createDevice(server, timers, 'crew-zero');
  await run(crewZero.book.sync.resetSyncState('crew-zero'));
  await hostZero.controller.createSession();
  const zeroCode = hostZero.controller.session?.inviteCode ?? '';
  await hostZero.controller.enqueueSharedOp(placeOp('dz1', 'gz1'));
  await vi.waitFor(() => {
    expect(hostZero.controller.session?.rev).toBe(1);
  });
  await crewZero.controller.joinSession({ code: zeroCode });
  await crewZero.controller.leaveSession();
  await vi.waitFor(() => {
    expect(crewZero.controller.session).toBeNull();
  });
  const zeroProvId =
    (await run(crewZero.book.sync.readSyncState())).outbox[0]?.tripId ?? '';
  const zeroSync = createSoloSyncEngine(
    server,
    timers,
    crewZero.book,
    'crew-zero'
  );
  await zeroSync.start('crew-zero');
  expect((await run(crewZero.book.sync.readSyncState())).outbox).toEqual([]);

  await crewZero.controller.joinSession({ code: zeroCode });
  await vi.waitFor(() => {
    expect(crewZero.controller.status).toBe('live');
  });
  await hostZero.controller.enqueueSharedOp({
    type: 'deleteDrop',
    dropId: 'dz1'
  });
  await vi.waitFor(() => {
    expect(crewZero.controller.session?.rev).toBe(2);
  });
  await hostZero.controller.endSession();
  await vi.waitFor(() => {
    expect(crewZero.controller.session).toBeNull();
  });
  await zeroSync.syncNow();
  expect((await run(crewZero.book.trips())).past).toEqual([]);
  expect((await run(crewZero.book.sync.readSyncState())).outbox).toEqual([]);
  const serverZero = await server.call<WireSoloPull>(pull, 'crew-zero', {
    sinceRevision: 0
  });
  expect(serverZero.changes).toEqual([
    {
      tripId: zeroProvId,
      serverRevision: 2,
      deleted: true,
      payload: null
    }
  ]);
  zeroSync.stop();

  host.disconnect();
  crew.disconnect();
  hostZero.disconnect();
  crewZero.disconnect();
});

it('returns ended from joinSession when the session ends before the initial snapshot lands', async () => {
  const host = createDevice(server, timers, 'host-race');
  await host.controller.createSession();
  const sessionId = host.controller.session?.sessionId ?? '';
  const code = host.controller.session?.inviteCode ?? '';
  await host.controller.enqueueSharedOp(placeOp('d-race', 'g-race'));
  await vi.waitFor(() => {
    expect(host.controller.session?.rev).toBe(1);
  });

  const idb = new IDBFactory();
  const book = tripBook({
    idb,
    clock: { now: timers.now, sleepUntil: () => Effect.void },
    positions: {
      latest: () => ({ ...POS_A, at: timers.now() }),
      denied: () => false,
      subscribe: () => () => undefined
    },
    stored: () => undefined
  });
  const auth = createFakeAuth('crew-race', true);
  const net = server.createTransport();
  let endedOnJoin = false;
  const racingTransport: SharedTransport = {
    ...net.transport,
    getSnapshotPage: (args) =>
      Effect.promise(async () => {
        if (!endedOnJoin) {
          endedOnJoin = true;
          await host.controller.endSession();
        }
        return Effect.runPromise(net.transport.getSnapshotPage(args));
      })
  };
  const crew = new SharedSessionController({
    store: book.shared,
    transport: racingTransport,
    auth: auth.auth,
    timers: timers.timers,
    now: timers.now,
    random: () => 0.5
  });
  const disconnect = crew.connect();

  const outcome = await crew.joinSession({ code });
  expect(outcome).toEqual({ kind: 'ended' });
  expect(crew.session).toBeNull();
  const archiveId = archiveTripIdFor(sessionId, 'crew-race');
  expect((await run(book.trips())).past.map((t) => t.id)).toEqual([archiveId]);

  disconnect();
  host.disconnect();
});

it('adopts a newer server session after #drainLoop finishes a retried #pendingEnd', async () => {
  const host1 = createDevice(server, timers, 'host-adopt-1');
  const host2 = createDevice(server, timers, 'host-adopt-2');
  const phone1 = createDevice(server, timers, 'crew-adopt');

  await host1.controller.createSession();
  const code1 = host1.controller.session?.inviteCode ?? '';
  await host1.controller.enqueueSharedOp(placeOp('d-a1', 'g-a1'));
  await vi.waitFor(() => {
    expect(host1.controller.session?.rev).toBe(1);
  });
  await phone1.controller.joinSession({ code: code1 });
  await vi.waitFor(() => {
    expect(phone1.controller.status).toBe('live');
  });
  const phone2 = createDevice(server, timers, 'crew-adopt');
  await vi.waitFor(() => {
    expect(phone2.controller.session?.sessionId).toBe(
      host1.controller.session?.sessionId
    );
  });

  phone1.net.setFailPulls(true);
  await host1.controller.enqueueSharedOp(placeOp('d-a2', 'g-a2'));
  await host1.controller.endSession();
  await vi.waitFor(() => {
    expect(phone2.controller.session).toBeNull();
  });

  await host2.controller.createSession();
  const session2 = host2.controller.session?.sessionId ?? '';
  const code2 = host2.controller.session?.inviteCode ?? '';
  await phone2.controller.joinSession({ code: code2 });
  await vi.waitFor(() => {
    expect(phone2.controller.session?.sessionId).toBe(session2);
  });

  phone1.net.setFailPulls(false);
  timers.advance(2_000);
  await vi.waitFor(() => {
    expect(phone1.controller.session?.sessionId).toBe(session2);
    expect(phone1.controller.status).toBe('live');
  });

  host1.disconnect();
  host2.disconnect();
  phone1.disconnect();
  phone2.disconnect();
});

import { Effect } from 'effect';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pull, pushBatch } from '../../../../convex/trips';
import {
  firstPlacedAt,
  tripBook,
  type Catch,
  type Drop,
  type Placement,
  type Trip,
  type TripBook,
  type Trips
} from '#lib/features/trip/index.js';
import { accountMarker, remember } from './account';
import { AuthFailed, type Identity } from './clerk';
import { CloudSync, type CloudParts } from './controller.svelte';
import { convexTransport } from './convex';
import { SyncEngine, type EngineState } from './engine';
import { mergeTrips } from './merge';

const URL = 'https://krab-test.convex.cloud';
const T0 = Date.UTC(2026, 5, 1, 13, 0, 0);

type Value = string | number | boolean | null | object | undefined;
type Row = { _id: string; _creationTime: number } & Record<string, Value>;
type Condition = { field: string; op: 'eq' | 'gt' | 'lt'; value: Value };

const INDEXES: Record<string, readonly string[]> = {
  by_user_trip: ['userId', 'tripId'],
  by_user_revision: ['userId', 'serverRevision'],
  by_user: ['userId'],
  by_user_batch: ['userId', 'batchId'],
  by_user_created: ['userId', 'createdAt']
};

const compare = (a: Value, b: Value) => {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return typeof a === 'string' && typeof b === 'string'
    ? a.localeCompare(b)
    : 0;
};

const holds = (row: Row, { field, op, value }: Condition) => {
  const order = compare(row[field], value);
  if (op === 'eq') return row[field] === value;
  return op === 'gt' ? order > 0 : order < 0;
};

const fakeDb = () => {
  const tables = new Map<string, Row[]>();
  let created = 0;
  const rows = (table: string) => tables.get(table) ?? [];
  const sorted = (index: string) => (a: Row, b: Row) =>
    (INDEXES[index] ?? []).reduce(
      (order, field) => order || compare(a[field], b[field]),
      0
    ) || a._creationTime - b._creationTime;
  const matching = (table: string, index: string, conditions: Condition[]) =>
    rows(table)
      .filter((row) => conditions.every((condition) => holds(row, condition)))
      .sort(sorted(index));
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
        take: (count: number) => Promise.resolve(found().slice(0, count))
      };
    }
  });
  const replaceIn = (table: string, id: string, next: Row | null) => {
    tables.set(
      table,
      rows(table).flatMap((row) => {
        if (row._id !== id) return [row];
        return next ? [next] : [];
      })
    );
    return Promise.resolve();
  };
  const find = (table: string, id: string) =>
    rows(table).find((row) => row._id === id);
  return {
    rows,
    db: {
      query,
      insert: (table: string, document: Record<string, Value>) => {
        created += 1;
        const row = {
          ...document,
          _id: `${table}:${String(created)}`,
          _creationTime: created
        };
        tables.set(table, [...rows(table), row]);
        return Promise.resolve(row._id);
      },
      replace: (table: string, id: string, document: Record<string, Value>) => {
        const row = find(table, id);
        return replaceIn(
          table,
          id,
          row
            ? { ...document, _id: id, _creationTime: row._creationTime }
            : null
        );
      },
      patch: (table: string, id: string, value: Record<string, Value>) => {
        const row = find(table, id);
        return replaceIn(table, id, row ? { ...row, ...value } : null);
      },
      delete: (table: string, id: string) => replaceIn(table, id, null)
    }
  };
};

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;

const handlerOf = (registered: unknown) =>
  Reflect.get(registered as object, '_handler') as Handler;

const HANDLERS = new Map<string, Handler>([
  ['trips:pull', handlerOf(pull)],
  ['trips:pushBatch', handlerOf(pushBatch)]
]);

type Call = {
  path: string;
  userId: string | null;
  args: Record<string, Value>;
};

type Mode =
  | { kind: 'up' }
  | { kind: 'down' }
  | { kind: 'rate-limited'; retryAfterS: number }
  | { kind: 'lose-response' }
  | { kind: 'hold'; release: Promise<void> };

const fakeServer = () => {
  const store = fakeDb();
  const calls: Call[] = [];
  let mode: Mode = { kind: 'up' };
  const respond = (value: unknown) =>
    new Response(JSON.stringify({ status: 'success', value, logLines: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  const context = (userId: string | null) => ({
    auth: {
      getUserIdentity: () =>
        Promise.resolve(userId === null ? null : { subject: userId })
    },
    db: store.db
  });
  let attempts = 0;
  const fetch = async (input: string, init: RequestInit & { body: string }) => {
    attempts += 1;
    const current = mode;
    if (current.kind === 'down')
      return Promise.reject(new TypeError('offline'));
    if (current.kind === 'rate-limited') {
      return new Response('slow down', {
        status: 429,
        headers: { 'retry-after': String(current.retryAfterS) }
      });
    }
    expect(input).toContain(URL);
    const body = JSON.parse(init.body) as {
      path: string;
      args: Record<string, Value>[];
    };
    const auth = new Headers(init.headers).get('authorization');
    const userId = auth?.replace(/^Bearer /, '') ?? null;
    const args = body.args[0] ?? {};
    const pushing = body.path === 'trips:pushBatch';
    calls.push({ path: body.path, userId, args });
    if (pushing && current.kind === 'hold') await current.release;
    const handler = HANDLERS.get(body.path);
    const value = handler ? await handler(context(userId), args) : null;
    if (pushing && current.kind === 'lose-response') {
      mode = { kind: 'up' };
      return Promise.reject(new TypeError('connection lost'));
    }
    return respond(value);
  };
  return {
    fetch,
    context,
    calls,
    attempts: () => attempts,
    pushes: () => calls.filter((call) => call.path === 'trips:pushBatch'),
    pulls: () => calls.filter((call) => call.path === 'trips:pull'),
    rows: (userId: string) =>
      store.rows('trips').filter((row) => row.userId === userId),
    set: (next: Mode) => {
      mode = next;
    }
  };
};

type Server = ReturnType<typeof fakeServer>;

type Timer = { at: number; wake: () => void; id: number };

const fakeTimers = () => {
  let now = T0;
  let ids = 0;
  let timers: Timer[] = [];
  return {
    now: () => now,
    set: (wake: () => void, ms: number) => {
      ids += 1;
      timers = [...timers, { at: now + ms, wake, id: ids }];
      return ids;
    },
    clear: (handle: unknown) => {
      timers = timers.filter((timer) => timer.id !== handle);
    },
    advance: (ms: number) => {
      now += ms;
      const due = timers.filter((timer) => timer.at <= now);
      timers = timers.filter((timer) => timer.at > now);
      for (const timer of due) timer.wake();
    },
    pending: () => timers.length
  };
};

type Timers = ReturnType<typeof fakeTimers>;

let devices = 0;

const device = (
  timers: Timers,
  userId: string,
  transport = convexTransport(URL)
) => {
  devices += 1;
  const name = `phone-${String(devices)}`;
  const shown: Trips[] = [];
  const states: EngineState[] = [];
  let batches = 0;
  const relay = { wrote: (pending: number) => pending };
  const idb = new IDBFactory();
  const book: TripBook = tripBook({
    clock: { now: timers.now, sleepUntil: () => Effect.void },
    positions: {
      latest: () => ({ lat: 0, lon: -140, accuracyM: 5, at: timers.now() }),
      denied: () => false,
      subscribe: () => () => undefined
    },
    idb,
    stored: (trips) => {
      shown.push(trips);
    },
    queued: (pending) => relay.wrote(pending)
  });
  const engine = new SyncEngine({
    trips: book.sync,
    transport,
    token: () => Effect.succeed(userId),
    timers,
    random: () => 0.5,
    batchId: () => {
      batches += 1;
      return `${name}-batch-${String(batches)}`;
    },
    changed: (state) => {
      states.push(state);
    }
  });
  relay.wrote = (pending) => {
    engine.wrote(pending);
    return pending;
  };
  const trips = () => Effect.runPromise(book.trips());
  const all = async () => {
    const { active, past } = await trips();
    return active ? [active, ...past] : [...past];
  };
  return { book, engine, shown, states, trips, all, idb };
};

type Device = ReturnType<typeof device>;

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const drop = (phone: Device, kind: 'pot' | 'net') =>
  run(phone.book.placeDrop({ kind }).result);

const pending = async (phone: Device) =>
  (await run(phone.book.sync.readSyncState())).outbox.length;

const settled = (phone: Device) =>
  vi.waitFor(() => {
    expect(phone.engine.state.phase).not.toBe('syncing');
  });

const names = (trip: Trip | null | undefined) =>
  (trip?.gear ?? []).map((gear) => `${gear.kind} ${String(gear.number)}`);

const crabs = (kept: number): Catch => ({
  dungeness: { kept, released: 0 },
  rock: { kept: 0, released: 0 }
});

let server: Server;
let timers: Timers;

beforeEach(() => {
  server = fakeServer();
  timers = fakeTimers();
  vi.stubGlobal('fetch', server.fetch);
  vi.stubGlobal('BroadcastChannel', undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock('@clerk/clerk-js');
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const storage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key)
  };
};

const social = (
  verification: 'verified' | 'transferable' | 'failed' | null,
  existing?: 'active' | 'session_exists'
) => {
  vi.stubEnv('PUBLIC_CLERK_PUBLISHABLE_KEY', 'public');
  vi.stubEnv('PUBLIC_CONVEX_URL', URL);
  vi.stubEnv('PUBLIC_GOOGLE_SIGN_IN', 'true');
  vi.stubEnv('PUBLIC_FACEBOOK_SIGN_IN', 'true');
  vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('location', new globalThis.URL('https://krab.example/'));
  vi.stubGlobal('navigator', { onLine: true });
  const load = vi.fn().mockResolvedValue(undefined);
  let callback = '';
  let strategy = '';
  let lastAuthenticationStrategy: string | null = null;
  const redirect = vi.fn(
    (params: { redirectUrl: string; strategy: string }) => {
      callback = params.redirectUrl;
      strategy = params.strategy;
      return Promise.resolve();
    }
  );
  const returnToKrab = (completedWith: string | null = null) => {
    lastAuthenticationStrategy = completedWith;
    location.search = new globalThis.URL(callback).search;
  };
  const complete = { status: 'complete', createdSessionId: 'session' };
  const create = vi.fn().mockResolvedValue(complete);
  const account = {
    id: 'ana',
    primaryEmailAddress: { emailAddress: 'ana@example.com' }
  };
  const sessionExists = Object.assign(new Error('session exists'), {
    code: 'api_response_error',
    errors: [{ code: 'session_exists' }]
  });
  const active = {
    id: 'session',
    status: 'active',
    user: account,
    getToken: () => Promise.resolve('ana')
  };
  const sessions = existing === 'active' ? [active] : [];
  const reload = vi.fn().mockResolvedValue({
    lastActiveSessionId: null,
    sessions: existing ? [active] : []
  });
  const signOut = vi.fn();
  const removeSessions = vi.fn().mockResolvedValue(undefined);
  const signIn = vi.fn().mockRejectedValue(sessionExists);
  if (existing === 'session_exists') redirect.mockRejectedValue(sessionExists);
  class Clerk {
    load = load;
    status = 'ready';
    signOut = signOut;
    user = existing === 'active' ? account : null;
    client = {
      sessions,
      lastAuthenticationStrategy,
      lastActiveSessionId: null,
      reload,
      removeSessions,
      signIn: {
        create: signIn,
        ...(verification === 'verified'
          ? complete
          : { status: verification ? 'needs_identifier' : null }),
        firstFactorVerification: {
          status: verification,
          strategy: verification ? strategy : null
        },
        authenticateWithRedirect: redirect
      },
      signUp: { create, status: null }
    };
    session = existing === 'active' ? active : null;
    setActive({ session }: { session: string }) {
      expect(session).toBe('session');
      this.session = active;
      this.user = account;
      return Promise.resolve();
    }
  }
  vi.doMock('@clerk/clerk-js', () => ({
    Clerk,
    isClerkAPIResponseError: (cause: unknown) => cause === sessionExists
  }));
  const phone = device(timers, 'ana');
  const launch = () => CloudSync.fromEnv(phone.book.sync);
  return {
    phone,
    launch,
    redirect,
    create,
    load,
    returnToKrab,
    sessions,
    active,
    reload,
    signIn,
    signOut,
    removeSessions
  };
};

it.each(['check', 'google', 'email'] as const)(
  'finds the only active session on first load during %s without starting sign-in',
  async (action) => {
    const { launch, sessions, active, signIn, redirect, load } =
      social('verified');
    sessions.push(active);
    const cloud = launch();
    cloud.openAccount();
    expect(load).not.toHaveBeenCalled();
    if (action === 'check') cloud.openAccount(true);
    if (action === 'google')
      expect(await cloud.startSocial('google')).toBeNull();
    if (action === 'email')
      expect(await cloud.sendCode('ana@example.com')).toBeNull();
    await cloud.syncNow();
    expect(cloud.status).toMatchObject({
      kind: 'signed-in',
      email: 'ana@example.com'
    });
    expect(signIn).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  }
);

it.each(['google', 'email'] as const)(
  'recovers %s after session_exists with a stale last active ID',
  async (action) => {
    const { phone, launch, active, reload } = social(
      'verified',
      'session_exists'
    );
    reload.mockResolvedValueOnce({
      lastActiveSessionId: 'stale',
      sessions: [{ id: 'stale', status: 'pending' }, active]
    });
    await drop(phone, 'pot');
    const cloud = launch();
    const result =
      action === 'google'
        ? await cloud.startSocial('google')
        : await cloud.sendCode(' ANA@example.com ');
    expect(result).toBeNull();
    expect(cloud.status).toMatchObject({
      kind: 'signed-in',
      email: 'ana@example.com'
    });
    await cloud.syncNow();
    expect(server.rows('ana')).toHaveLength(1);
  }
);

it('does not trust a default selection among multiple active accounts', async () => {
  const { launch, sessions, active } = social('verified', 'active');
  sessions.push({ ...active, id: 'other' });
  const cloud = launch();
  expect(await cloud.startSocial('google')).toBe('session-conflict');
  expect(cloud.status.kind).toBe('signed-out');
  expect(server.calls).toEqual([]);
});

it.each([
  ['missing', []],
  ['pending', [{ id: 'session', status: 'pending' }]],
  [
    'ambiguous',
    [
      { id: 'session', status: 'active' },
      { id: 'other', status: 'active' }
    ]
  ]
] as const)(
  'keeps trips local and offers explicit sign-out for a %s session after session_exists',
  async (_, sessions) => {
    const { phone, launch, reload, signOut, removeSessions } = social(
      'verified',
      'session_exists'
    );
    reload.mockResolvedValueOnce({ lastActiveSessionId: null, sessions });
    await drop(phone, 'pot');
    const cloud = launch();
    expect(await cloud.startSocial('google')).toBe('session-conflict');
    expect(cloud.status.kind).toBe('signed-out');
    await cloud.syncNow();
    expect(server.calls).toEqual([]);
    expect(signOut).not.toHaveBeenCalled();
    expect(removeSessions).not.toHaveBeenCalled();
  }
);

it('preserves session_exists when Clerk cannot refresh the session', async () => {
  const { launch, reload } = social('verified', 'session_exists');
  reload.mockRejectedValueOnce(new Error('reload failed'));
  expect(await launch().sendCode('ana@example.com')).toBe('session-conflict');
  expect(server.calls).toEqual([]);
});

it('sends an explicit sign-out even with no visible session and checks the result', async () => {
  const { launch, reload, removeSessions, active } = social(
    'verified',
    'session_exists'
  );
  reload
    .mockResolvedValueOnce({ sessions: [] })
    .mockResolvedValueOnce({ signedInSessions: [active] })
    .mockResolvedValueOnce({ signedInSessions: [] });
  const cloud = launch();
  expect(await cloud.sendCode('ana@example.com')).toBe('session-conflict');
  await cloud.signOut();
  expect(removeSessions).toHaveBeenCalledOnce();
  expect(cloud.signOutFailed).toBe(true);
  await cloud.signOut();
  expect(cloud.signOutFailed).toBe(false);
  expect(server.calls).toEqual([]);
});

it.each(['active', 'session_exists'] as const)(
  'does not back up to a different email when Clerk reports %s',
  async (existing) => {
    const { phone, launch } = social('verified', existing);
    await drop(phone, 'pot');
    const cloud = launch();
    expect(await cloud.sendCode('ben@example.com')).toBe('different-account');
    expect(cloud.status.kind).toBe('signed-out');
    await cloud.syncNow();
    expect(server.calls).toEqual([]);
    cloud.openAccount(true);
    await cloud.syncNow();
    expect(cloud.status).toMatchObject({ email: 'ana@example.com' });
    await cloud.syncNow();
    expect(server.rows('ana')).toHaveLength(1);
  }
);

it.each([
  ['google', 'verified'],
  ['google', 'transferable'],
  ['facebook', 'verified'],
  ['facebook', 'transferable']
] as const)(
  'backs up a local trip after %s returns a %s sign-in',
  async (provider, verification) => {
    const { phone, launch, redirect, create, returnToKrab } =
      social(verification);
    const trip = await drop(phone, 'pot');
    const before = launch();
    expect(before.providers).toEqual(['google', 'facebook']);
    expect(await before.startSocial(provider)).toBeNull();
    expect(redirect.mock.calls[0]?.[0].redirectUrl).toMatch(
      new RegExp(
        `^https://krab[.]example/[?]${provider}=callback&attempt=[a-f0-9-]+$`
      )
    );
    expect(redirect.mock.calls[0]?.[0]).toMatchObject({
      strategy: `oauth_${provider}`,
      redirectUrlComplete: redirect.mock.calls[0]?.[0].redirectUrl
    });
    expect(server.calls).toEqual([]);
    returnToKrab();
    const after = launch();
    expect(after.returningProvider).toBe(provider);
    expect(await after.finishSocial()).toBeNull();
    if (verification === 'transferable')
      expect(create).toHaveBeenCalledWith({ transfer: true });
    else expect(create).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(server.rows('ana')[0]?.payload).toEqual(trip.trip);
    });
    expect(launch().status).toMatchObject({
      kind: 'signed-in',
      email: 'ana@example.com'
    });
  }
);

it.each(['no session', 'different provider', 'ambiguous sessions'] as const)(
  'keeps a completed Google return signed out with %s',
  async (scenario) => {
    const { launch, sessions, active, returnToKrab } = social(null);
    expect(await launch().startSocial('google')).toBeNull();
    if (scenario !== 'no session') sessions.push(active);
    if (scenario === 'ambiguous sessions')
      sessions.push({ ...active, id: 'second' });
    returnToKrab(
      scenario === 'different provider' ? 'oauth_facebook' : 'oauth_google'
    );
    const returned = launch();
    expect(await returned.finishSocial()).toBe(
      scenario === 'ambiguous sessions' ? 'session-conflict' : 'failed'
    );
    expect(launch().status).toEqual({ kind: 'signed-out' });
    expect(server.calls).toEqual([]);
  }
);

it.each(['google', 'facebook'] as const)(
  'ignores a copied %s return link and leaves a cancelled attempt signed out',
  async (provider) => {
    const { launch, load, returnToKrab, sessions, active } = social('failed');
    location.search = `?${provider}=callback`;
    const pasted = launch();
    expect(pasted.returningProvider).toBeNull();
    expect(await pasted.finishSocial()).toBe('failed');
    expect(load).not.toHaveBeenCalled();
    expect(await pasted.startSocial(provider)).toBeNull();
    returnToKrab();
    sessions.push(active);
    const cancelled = launch();
    expect(cancelled.returningProvider).toBe(provider);
    expect(await cancelled.finishSocial()).toBe('failed');
    expect(launch().status).toEqual({ kind: 'signed-out' });
    expect(launch().returningProvider).toBeNull();
    expect(server.calls).toEqual([]);
  }
);

it.each([
  ['google', 'PUBLIC_GOOGLE_SIGN_IN', 'facebook'],
  ['facebook', 'PUBLIC_FACEBOOK_SIGN_IN', 'google']
] as const)(
  'leaves %s unavailable without its build flag',
  async (provider, flag, other) => {
    const { launch, load } = social('verified');
    vi.stubEnv(flag, '');
    const cloud = launch();
    expect(cloud.providers).toEqual([other]);
    expect(await cloud.startSocial(provider)).toBe('failed');
    expect(load).not.toHaveBeenCalled();
    expect(await cloud.startSocial(other)).toBeNull();
  }
);

it('rejects a Facebook return link after starting Google and consumes the attempt', async () => {
  const { launch, load, returnToKrab } = social('verified');
  expect(await launch().startSocial('google')).toBeNull();
  load.mockClear();
  returnToKrab();
  location.search = location.search.replace('google', 'facebook');
  const mismatch = launch();
  expect(mismatch.returningProvider).toBeNull();
  expect(await mismatch.finishSocial()).toBe('failed');
  returnToKrab();
  expect(launch().returningProvider).toBeNull();
  expect(load).not.toHaveBeenCalled();
  expect(server.calls).toEqual([]);
});

it('clears an attempt when the redirect fails to start', async () => {
  const { launch, redirect } = social('verified');
  redirect.mockRejectedValueOnce(new Error('offline'));
  expect(await launch().startSocial('google')).toBe('failed');
  location.search = new globalThis.URL(
    redirect.mock.calls[0]?.[0].redirectUrl ?? ''
  ).search;
  expect(launch().returningProvider).toBeNull();
  expect(server.calls).toEqual([]);
});

it('asks for an email code before syncing when Facebook supplies no email', async () => {
  const { launch, create, returnToKrab } = social('transferable');
  const prepare = vi.fn().mockResolvedValue({
    attemptEmailAddressVerification: vi.fn().mockResolvedValue({
      status: 'complete',
      createdSessionId: 'session'
    })
  });
  const update = vi.fn().mockResolvedValue({
    prepareEmailAddressVerification: prepare
  });
  create.mockResolvedValueOnce({
    status: 'missing_requirements',
    missingFields: ['email_address'],
    unverifiedFields: [],
    update
  });
  await launch().startSocial('facebook');
  returnToKrab();
  const cloud = launch();
  expect(await cloud.finishSocial()).toBe('email-required');
  expect(cloud.status).toEqual({ kind: 'signed-out' });
  expect(await cloud.sendCode('ana@example.com')).toBeNull();
  expect(update).toHaveBeenCalledWith({ emailAddress: 'ana@example.com' });
  expect(prepare).toHaveBeenCalledWith({ strategy: 'email_code' });
  expect(server.calls).toEqual([]);
  expect(await cloud.verifyCode('123456')).toBeNull();
  expect(cloud.status).toMatchObject({
    kind: 'signed-in',
    email: 'ana@example.com'
  });
  await vi.waitFor(() => {
    expect(server.calls).toHaveLength(1);
  });
});

it('makes no Clerk or Convex call while nobody has signed in, through drops, Trip End, reconnect and resume', async () => {
  vi.stubGlobal('localStorage', storage());
  vi.stubEnv('PUBLIC_CLERK_PUBLISHABLE_KEY', '');
  vi.stubEnv('PUBLIC_CONVEX_URL', '');
  const touched: string[] = [];
  const note = (name: string) => () => {
    touched.push(name);
    return Effect.succeed(null);
  };
  const parts: CloudParts = {
    auth: {
      restoreSession: () => {
        touched.push('restoreSession');
        return Effect.succeed(null);
      },
      sendCode: note('sendCode'),
      startSocial: note('startSocial'),
      finishSocial: () => {
        touched.push('finishSocial');
        return Effect.succeed({ userId: 'u', email: 'e' });
      },
      verifyCode: () => {
        touched.push('verifyCode');
        return Effect.succeed({ userId: 'u', email: 'e' });
      },
      signOut: () => {
        touched.push('signOut');
        return Effect.void;
      },
      getToken: () => {
        touched.push('getToken');
        return Effect.succeed(null);
      }
    },
    transport: {
      pull: () => {
        touched.push('pull');
        return Effect.succeed({ changes: [], cursor: 0, hasMore: false });
      },
      push: () => {
        touched.push('push');
        return Effect.succeed([]);
      }
    }
  };
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), { visibilityState: 'visible' })
  );
  const phone = device(timers, 'nobody');
  const cloud = new CloudSync(phone.book.sync, parts);
  const disconnect = cloud.connect();
  cloud.openAccount();

  const placed = await drop(phone, 'pot');
  cloud.wrote(await pending(phone));
  await run(phone.book.endTrip(placed.trip.id));
  cloud.tripEnded();
  page.dispatchEvent(new Event('online'));
  document.dispatchEvent(new Event('visibilitychange'));
  timers.advance(10 * 60_000);
  disconnect();

  expect(cloud.status).toEqual({ kind: 'signed-out' });
  expect(touched).toEqual([]);
  expect(server.calls).toEqual([]);
  expect(CloudSync.fromEnv(phone.book.sync).status).toEqual({
    kind: 'unconfigured'
  });
});

it('binds the callback to the current attempt for at most ten minutes', async () => {
  const { launch, load, returnToKrab } = social('verified');
  const time = vi.spyOn(Date, 'now').mockReturnValue(T0);
  await launch().startSocial('google');
  returnToKrab();
  const initial = location.search;
  await launch().startSocial('google');
  load.mockClear();
  expect(location.search).toBe(initial);
  expect(launch().returningProvider).toBeNull();
  returnToKrab();
  time.mockReturnValue(T0 + 599_999);
  expect(launch().returningProvider).toBe('google');
  time.mockReturnValue(T0 + 600_000);
  const expired = launch();
  expect(expired.returningProvider).toBeNull();
  expect(await expired.finishSocial()).toBe('failed');
  expect(load).not.toHaveBeenCalled();
  expect(server.calls).toEqual([]);
});

it('accepts only one of two tabs that receive the same provider callback', async () => {
  const { launch, returnToKrab } = social('verified');
  await launch().startSocial('google');
  returnToKrab();
  const first = launch();
  const second = launch();
  expect(
    await Promise.all([first.finishSocial(), second.finishSocial()])
  ).toEqual([null, 'failed']);
  await vi.waitFor(() => {
    expect(server.pulls()).toHaveLength(1);
  });
  expect(launch().returningProvider).toBeNull();
});

const ana = { email: 'ana@example.com', userId: 'ana' };
const ben = { email: 'ben@example.com', userId: 'ben' };
const offline = new AuthFailed({ problem: 'offline' });

const accountPhone = () => {
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), { visibilityState: 'visible' })
  );
  const phone = device(timers, ana.userId);
  const restore = vi.fn<CloudParts['auth']['restoreSession']>(() =>
    Effect.succeed(ana)
  );
  const signOut = vi.fn<CloudParts['auth']['signOut']>(() => Effect.void);
  const verify = vi.fn<CloudParts['auth']['verifyCode']>(() =>
    Effect.succeed(ben)
  );
  const token = vi.fn<CloudParts['auth']['getToken']>((owner) =>
    Effect.succeed(owner)
  );
  const parts: CloudParts = {
    auth: {
      restoreSession: restore,
      sendCode: () => Effect.succeed(null),
      startSocial: () => Effect.succeed(null),
      finishSocial: () => Effect.succeed(ana),
      verifyCode: verify,
      signOut,
      getToken: token
    },
    transport: convexTransport(URL)
  };
  const launch = () => new CloudSync(phone.book.sync, parts);
  return { phone, launch, restore, signOut, verify, token };
};

const heldIdentity = () => {
  let release: (identity: Identity) => void = () => undefined;
  const response = new Promise<Identity>((resolve) => {
    release = resolve;
  });
  return { release, pending: Effect.promise(() => response) };
};

it.each(['new', 'signed-out'])(
  'preserves the account marker on a %s phone when an explicit check finds no session',
  async (state) => {
    const { launch, restore } = accountPhone();
    const cloud = launch();
    if (state === 'signed-out') await cloud.signOut();
    const marker = localStorage.getItem('krab-cloud-account');
    restore.mockReturnValueOnce(Effect.fail(offline));
    cloud.openAccount(true);
    await cloud.syncNow();
    expect(cloud.noSession).toBe(false);
    restore.mockReturnValueOnce(Effect.succeed(null));
    cloud.openAccount(true);
    await cloud.syncNow();
    expect(cloud.noSession).toBe(true);
    expect(localStorage.getItem('krab-cloud-account')).toBe(marker);
    expect(cloud.expired).toBe(false);
    expect(cloud.status.kind).toBe('signed-out');
    expect(server.calls).toEqual([]);
  }
);

it('checks a legacy email once, starts no backup offline and migrates only a verified session', async () => {
  const { phone, launch, restore } = accountPhone();
  localStorage.setItem('krab-cloud-sync', ana.email);
  await drop(phone, 'pot');
  restore.mockReturnValueOnce(Effect.fail(offline));
  const cloud = launch();
  const disconnect = cloud.connect();
  cloud.openAccount();
  expect(cloud.checking).toBe(true);
  await cloud.syncNow();
  expect(restore).toHaveBeenCalledTimes(1);
  expect(cloud.rememberedOnly).toBe(true);
  expect(cloud.status).toMatchObject({ email: ana.email, phase: 'offline' });
  expect(server.calls).toEqual([]);
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => {
    expect(server.rows('ana')).toHaveLength(1);
  });
  expect(cloud.rememberedOnly).toBe(false);
  disconnect();
  localStorage.removeItem('krab-cloud-sync');
  restore.mockReturnValueOnce(Effect.succeed(null));
  const expired = launch();
  expect(expired.checking).toBe(true);
  await expired.syncNow();
  expect(expired.expired).toBe(true);
  expect(expired.status.kind).toBe('signed-out');
  expect(server.pulls()).toHaveLength(1);
});

it('does not reconnect or upload from a late restore after switching users', async () => {
  const { phone, launch, restore } = accountPhone();
  localStorage.setItem('krab-cloud-sync', ana.email);
  const held = heldIdentity();
  restore.mockReturnValueOnce(held.pending);
  const cloud = launch();
  const old = cloud.syncNow();
  await cloud.signOut();
  await drop(phone, 'pot');
  expect(await cloud.verifyCode('123456')).toBeNull();
  held.release(ana);
  await old;
  await cloud.syncNow();
  expect(cloud.status).toMatchObject({ email: ben.email, phase: 'idle' });
  expect(server.pushes().map((call) => call.userId)).toEqual(['ben']);
  expect(server.rows('ana')).toHaveLength(0);
  expect((await run(phone.book.sync.readSyncState())).owner).toBe('ben');
});

it('keeps failed sign-out across reload and invalidates another tab before its storage event', async () => {
  const { launch, restore, signOut, verify } = accountPhone();
  const held = heldIdentity();
  verify.mockReturnValueOnce(held.pending);
  const tab = launch();
  const verification = tab.verifyCode('123456');
  const other = launch();
  signOut.mockReturnValueOnce(Effect.fail(offline));
  await other.signOut();
  held.release(ana);
  expect(await verification).toBe('failed');
  expect(other.signOutFailed).toBe(true);
  const reopened = launch();
  const disconnect = reopened.connect();
  reopened.openAccount(true);
  expect(reopened.signOutFailed).toBe(true);
  expect(restore).not.toHaveBeenCalled();
  await reopened.signOut();
  expect(reopened.signOutFailed).toBe(false);
  expect(signOut).toHaveBeenCalledTimes(2);
  launch().openAccount();
  expect(restore).not.toHaveBeenCalled();
  expect(server.calls).toEqual([]);
  disconnect();
});

it('checks a missing token again before deciding whether the session expired', async () => {
  const { launch, restore, token } = accountPhone();
  localStorage.setItem('krab-cloud-sync', ana.email);
  token.mockReturnValueOnce(Effect.succeed(null));
  const cloud = launch();
  await cloud.syncNow();
  await vi.waitFor(() => {
    expect(cloud.rememberedOnly).toBe(true);
  });
  expect(cloud.expired).toBe(false);
  restore.mockReturnValueOnce(Effect.succeed(null));
  cloud.openAccount();
  await cloud.syncNow();
  expect(cloud.expired).toBe(true);
  expect(server.calls).toEqual([]);
});

it('sends no pending trips if another tab signs out before token lookup completes', async () => {
  const { phone, launch, token } = accountPhone();
  localStorage.setItem('krab-cloud-sync', ana.email);
  const cloud = launch();
  await cloud.syncNow();
  await vi.waitFor(() => {
    expect(cloud.status).toMatchObject({ phase: 'idle' });
  });
  await drop(phone, 'net');
  const held = heldIdentity();
  token.mockReturnValueOnce(
    Effect.map(held.pending, (identity) => identity.userId)
  );
  const sync = cloud.syncNow();
  await launch().signOut();
  held.release(ana);
  await sync;
  cloud.openAccount();
  expect(cloud.status.kind).toBe('signed-out');
  expect(server.pulls()).toHaveLength(1);
  expect(server.pushes()).toHaveLength(0);
  expect(await pending(phone)).toBe(1);
});

it('stops an in-flight pull before it can apply or upload after sign-out', async () => {
  const phone = device(timers, 'ana');
  await drop(phone, 'pot');
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const transport = convexTransport(URL);
  const result = Effect.promise(async () => {
    await held;
    return { changes: [], cursor: 44, hasMore: false };
  });
  const pull = vi.fn(() => result);
  const engine = new SyncEngine({
    trips: phone.book.sync,
    transport: { ...transport, pull },
    token: () => Effect.succeed('ana'),
    timers,
    random: () => 0,
    batchId: () => 'old',
    changed: () => undefined
  });
  const started = engine.start('ana');
  await vi.waitFor(() => {
    expect(pull).toHaveBeenCalled();
  });
  engine.stop();
  release();
  await started;
  expect(server.pushes()).toEqual([]);
  expect((await run(phone.book.sync.readSyncState())).cursor).toBe(0);
});

it('backs up all 76 local trips on sign-in without another write or resume', async () => {
  const phone = device(timers, 'ana');
  for (let day = 0; day < 76; day += 1) {
    const placed = await drop(phone, 'pot');
    await run(phone.book.endTrip(placed.trip.id));
    timers.advance(86_400_000);
  }

  await phone.engine.start('ana');

  expect(server.rows('ana')).toHaveLength(76);
  expect(server.pushes()).toHaveLength(4);
  expect(server.pulls()).toHaveLength(1);
  expect(await pending(phone)).toBe(0);
  expect(phone.engine.state).toEqual({ phase: 'idle', pending: 0 });
});

it('stops after three conflicts without progress and keeps the edit for the next sync', async () => {
  const transport = convexTransport(URL);
  const phone = device(timers, 'ana', {
    ...transport,
    push: (token, batch) =>
      transport.push(token, {
        ...batch,
        items: batch.items.map((item) =>
          server.pushes().length < 4
            ? { ...item, expectedRevision: null }
            : item
        )
      })
  });
  await drop(phone, 'pot');
  await phone.engine.start('ana');
  expect(server.pushes()).toHaveLength(1);

  await drop(phone, 'net');
  await phone.engine.syncNow();
  expect(server.pushes()).toHaveLength(4);
  expect(await pending(phone)).toBe(1);
  expect(timers.pending()).toBe(0);

  await phone.engine.syncNow();
  expect(await pending(phone)).toBe(0);
  expect(server.rows('ana')[0]?.payload).toMatchObject({ drops: [{}, {}] });
});

it('coalesces rapid drops into one push 5 s after the last write, and pushes at once on Trip End', async () => {
  const phone = device(timers, 'ana');
  await phone.engine.start('ana');
  expect(server.pulls()).toHaveLength(1);

  const first = await drop(phone, 'pot');
  timers.advance(1000);
  await drop(phone, 'net');
  timers.advance(1000);
  await drop(phone, 'pot');
  timers.advance(4999);
  expect(server.pushes()).toHaveLength(0);
  timers.advance(1);
  await vi.waitFor(() => {
    expect(server.pushes()).toHaveLength(1);
  });
  await settled(phone);

  expect(server.rows('ana')).toHaveLength(1);
  expect(server.rows('ana')[0]?.payload).toMatchObject({
    id: first.trip.id,
    drops: [{}, {}, {}]
  });
  expect(await pending(phone)).toBe(0);

  await run(phone.book.endTrip(first.trip.id));
  await phone.engine.tripEnded();

  expect(server.pushes()).toHaveLength(2);
  expect(server.rows('ana')[0]?.payload).toMatchObject({ endedAt: T0 + 7000 });
  expect(timers.pending()).toBe(0);
});

it('retries a push whose answer was lost under the same batch id, so the server applies it once', async () => {
  const phone = device(timers, 'ana');
  await phone.engine.start('ana');
  await drop(phone, 'pot');
  server.set({ kind: 'lose-response' });

  await phone.engine.syncNow();
  expect(phone.engine.state.phase).toBe('offline');
  expect(await pending(phone)).toBe(1);
  timers.advance(2000);
  await vi.waitFor(() => {
    expect(server.pushes()).toHaveLength(2);
  });
  await settled(phone);

  const batchIds = server.pushes().map((call) => call.args.batchId);
  expect(batchIds).toHaveLength(2);
  expect(new Set(batchIds).size).toBe(1);
  expect(server.rows('ana').map((row) => row.serverRevision)).toEqual([1]);
  expect(phone.engine.state).toEqual({ phase: 'idle', pending: 0 });
});

it('keeps a drop made while its trip is being pushed queued, and pushes it next', async () => {
  const phone = device(timers, 'ana');
  await phone.engine.start('ana');
  await drop(phone, 'pot');
  let release: () => void = () => undefined;
  server.set({
    kind: 'hold',
    release: new Promise<void>((resolve) => {
      release = resolve;
    })
  });

  const pushing = phone.engine.syncNow();
  await vi.waitFor(() => {
    expect(server.pushes()).toHaveLength(1);
  });
  await drop(phone, 'net');
  server.set({ kind: 'up' });
  release();
  await pushing;

  expect(await pending(phone)).toBe(1);
  expect(server.rows('ana')[0]?.payload).toMatchObject({ drops: [{}] });
  timers.advance(5000);
  await vi.waitFor(() => {
    expect(server.pushes()).toHaveLength(2);
  });
  await settled(phone);
  expect(server.rows('ana')[0]?.payload).toMatchObject({ drops: [{}, {}] });
  expect(await pending(phone)).toBe(0);
});

it('pulls by cursor and applies remote changes with the cursor in one write, keeping an unsynced local edit and showing the result as the newest snapshot', async () => {
  const ana = device(timers, 'ana');
  const phone = device(timers, 'ana');
  await ana.engine.start('ana');
  const first = await drop(ana, 'pot');
  await drop(ana, 'pot');
  await ana.engine.syncNow();
  await phone.engine.start('ana');
  expect(names((await phone.trips()).active)).toEqual(['pot 1', 'pot 2']);

  await run(
    phone.book.saveDrop(
      first.drop.id,
      {
        details: { label: 'red float', bait: '', depthFt: null, notes: '' },
        catch: null
      },
      null
    )
  );
  await run(ana.book.collect(first.drop.id));
  await ana.engine.syncNow();
  const pullsBefore = server.pulls().length;
  await phone.engine.syncNow();
  const lastShown = phone.shown.at(-1);

  const merged = (await phone.trips()).active;
  expect(server.pulls().slice(pullsBefore)).toMatchObject([
    { args: { sinceRevision: 1 } }
  ]);
  expect(merged?.drops[0]).toMatchObject({
    label: 'red float',
    collectedAt: T0
  });
  expect(lastShown?.active).toEqual(merged);
  expect(await run(phone.book.sync.readSyncState())).toMatchObject({
    owner: 'ana',
    cursor: 2,
    outbox: []
  });
  await ana.engine.syncNow();
  expect((await ana.trips()).active).toEqual(merged);
});

it('merges drops that two phones added to the same active trip offline, renumbering a clashing gear number', async () => {
  const ana = device(timers, 'ana');
  const ben = device(timers, 'ana');
  await ana.engine.start('ana');
  await drop(ana, 'pot');
  await ana.engine.syncNow();
  await ben.engine.start('ana');

  timers.advance(1000);
  await drop(ana, 'pot');
  timers.advance(1000);
  await drop(ben, 'pot');
  timers.advance(1000);
  await drop(ben, 'net');
  await ana.engine.syncNow();
  await ben.engine.syncNow();
  await ana.engine.syncNow();

  const onAna = (await ana.trips()).active;
  const onBen = (await ben.trips()).active;
  expect(onAna).toEqual(onBen);
  expect(names(onAna)).toEqual(['pot 1', 'pot 2', 'pot 3', 'net 1']);
  expect(onAna?.drops).toHaveLength(4);
  expect(onAna?.next).toEqual({ pot: 4, net: 2 });
  expect(server.rows('ana')).toHaveLength(1);
});

it('merges catches that two phones recorded on different drops of the same past trip', async () => {
  const ana = device(timers, 'ana');
  const ben = device(timers, 'ana');
  await ana.engine.start('ana');
  const first = await drop(ana, 'pot');
  const second = await drop(ana, 'net');
  await run(ana.book.collect(first.drop.id));
  await run(ana.book.collect(second.drop.id));
  await run(ana.book.endTrip(first.trip.id));
  await ana.engine.tripEnded();
  await ben.engine.start('ana');

  const details = { label: '', bait: '', depthFt: null, notes: '' };
  await run(
    ana.book.saveDrop(first.drop.id, { details, catch: crabs(3) }, null)
  );
  await run(
    ben.book.saveDrop(second.drop.id, { details, catch: crabs(5) }, null)
  );
  await ana.engine.syncNow();
  await ben.engine.syncNow();
  await ana.engine.syncNow();

  const [onAna] = (await ana.trips()).past;
  expect(onAna.drops.map((item) => item.catch)).toEqual([crabs(3), crabs(5)]);
  expect((await ben.trips()).past).toEqual([onAna]);
});

it('propagates a deleted past trip as a tombstone that a stale edit on another phone never brings back', async () => {
  const ana = device(timers, 'ana');
  const ben = device(timers, 'ana');
  await ana.engine.start('ana');
  const placed = await drop(ana, 'pot');
  await run(ana.book.endTrip(placed.trip.id));
  await ana.engine.tripEnded();
  await ben.engine.start('ana');

  await run(ana.book.deleteTrip(placed.trip.id));
  await run(
    ben.book.saveDrop(
      placed.drop.id,
      {
        details: { label: 'late edit', bait: '', depthFt: null, notes: '' },
        catch: null
      },
      null
    )
  );
  await ana.engine.syncNow();
  await ben.engine.syncNow();
  await ana.engine.syncNow();

  expect(await ana.all()).toEqual([]);
  expect(await ben.all()).toEqual([]);
  expect(server.rows('ana')).toMatchObject([{ deleted: true }]);
  expect(server.rows('ana')[0]?.payload).toBeUndefined();
  expect(await pending(ben)).toBe(0);
});

it('waits out a 429 for its Retry-After, then pushes once', async () => {
  const phone = device(timers, 'ana');
  await phone.engine.start('ana');
  await drop(phone, 'pot');
  server.set({ kind: 'rate-limited', retryAfterS: 30 });

  await phone.engine.syncNow();
  expect(phone.engine.state.phase).toBe('error');
  server.set({ kind: 'up' });
  await phone.engine.syncNow();
  timers.advance(29_000);
  expect(server.pushes()).toHaveLength(0);
  timers.advance(1000);
  await vi.waitFor(() => {
    expect(server.pushes()).toHaveLength(1);
  });
  await settled(phone);

  expect(phone.engine.state).toEqual({ phase: 'idle', pending: 0 });
  expect(server.rows('ana')).toHaveLength(1);
});

it('backs off while the network is down, and recovers at once on reconnect', async () => {
  const phone = device(timers, 'ana');
  await phone.engine.start('ana');
  await drop(phone, 'pot');
  server.set({ kind: 'down' });

  await phone.engine.syncNow();
  expect(phone.engine.state.phase).toBe('offline');
  const before = server.attempts();
  for (let second = 1; second < 60; second += 1) {
    timers.advance(1000);
    await settled(phone);
  }
  const whileDown = server.attempts() - before;
  await phone.engine.resumed();
  expect(server.attempts() - before).toBe(whileDown);
  server.set({ kind: 'up' });
  timers.advance(1000);
  await phone.engine.resumed();

  expect(whileDown).toBeGreaterThan(2);
  expect(whileDown).toBeLessThan(7);
  expect(phone.engine.state).toEqual({ phase: 'idle', pending: 0 });
  expect(server.rows('ana')).toHaveLength(1);
  expect(timers.pending()).toBe(0);
});

it('merges two copies of a trip the same way in either order', () => {
  const firstDrop: Trip['drops'][number] = {
    id: 'd1',
    gearId: 'g1',
    placedAt: T0,
    position: null,
    noPosition: 'skipped',
    label: '',
    bait: '',
    depthFt: null,
    notes: '',
    collectedAt: null,
    catch: null
  };
  const base: Trip = {
    id: 'trip',
    startedAt: T0,
    endedAt: null,
    gear: [{ id: 'g1', kind: 'pot', number: 1 }],
    drops: [firstDrop],
    next: { pot: 2, net: 1 }
  };
  const withPot = (gearId: string, dropId: string, at: number): Trip => ({
    ...base,
    gear: [...base.gear, { id: gearId, kind: 'pot', number: 2 }],
    drops: [...base.drops, { ...firstDrop, id: dropId, gearId, placedAt: at }],
    next: { pot: 3, net: 1 }
  });
  const left = withPot('g2', 'd2', T0 + 1);
  const right = { ...withPot('g3', 'd3', T0 + 2), endedAt: T0 + 9 };

  expect(mergeTrips(left, right)).toEqual(mergeTrips(right, left));
  expect(mergeTrips(left, right)).toMatchObject({
    endedAt: T0 + 9,
    gear: [
      { id: 'g1', number: 1 },
      { id: 'g2', number: 2 },
      { id: 'g3', number: 3 }
    ],
    next: { pot: 4, net: 1 }
  });
});

const at = (lat: number, placedAt: number, lon = -123) => ({
  placedAt,
  position: { lat, lon, accuracyM: 5 },
  noPosition: null
});

const FIRST_FIX = at(0, T0, -140);

const otherPhone = (trip: Trip, expectedRevision: number | null) =>
  run(
    convexTransport(URL).push('ana', {
      batchId: `other-${String(expectedRevision)}`,
      items: [{ tripId: trip.id, expectedRevision, trip }]
    })
  );

const stored = (userId: string) => server.rows(userId)[0]?.payload as Trip;

it('keeps a newer move and gear code from another phone, with every earlier soak, through an unsynced label edit here', async () => {
  const ben = device(timers, 'ana');
  await ben.engine.start('ana');
  const placed = await drop(ben, 'pot');
  await ben.engine.syncNow();
  const relocated = (moves: Placement[], current: Placement): Trip => ({
    ...stored('ana'),
    drops: [{ ...stored('ana').drops[0], ...current, moves }]
  });
  await otherPhone(relocated([FIRST_FIX], at(48.1, T0 + 60_000)), 1);
  await ben.engine.syncNow();
  const moved = relocated(
    [FIRST_FIX, at(48.1, T0 + 60_000)],
    at(48.2, T0 + 120_000)
  );
  await otherPhone({ ...moved, gear: [{ ...moved.gear[0], code: 'R7' }] }, 2);

  await run(
    ben.book.saveDrop(
      placed.drop.id,
      {
        details: { label: 'red float', bait: '', depthFt: null, notes: '' },
        catch: null
      },
      null
    )
  );
  await ben.engine.syncNow();

  const active = (await ben.trips()).active;
  const [merged] = active?.drops ?? [];
  expect(active?.gear).toMatchObject([{ code: 'R7' }]);
  expect(merged).toMatchObject({
    label: 'red float',
    ...at(48.2, T0 + 120_000),
    moves: [FIRST_FIX, at(48.1, T0 + 60_000)]
  });
  expect(stored('ana').drops).toEqual([merged]);
  expect(await pending(ben)).toBe(0);
});

it.each([
  ['one gear ID', 'd1'],
  ['two gear IDs', 'd2']
])(
  'keeps earlier soaks and both offline drops when a label has %s',
  async (_, source) => {
    const gear = (id: string, number: number, code: string) => ({
      id,
      kind: 'pot' as const,
      number,
      code
    });
    const collected = (id: string, gearId: string, placedAt: number) => ({
      id,
      gearId,
      ...at(48, placedAt),
      label: '',
      bait: '',
      depthFt: null,
      notes: '',
      collectedAt: placedAt + 1,
      catch: null
    });
    await otherPhone(
      {
        id: 'trip',
        startedAt: T0,
        endedAt: null,
        gear: [gear('g1', 1, 'Johnny'), gear('g2', 2, 'johnny')],
        drops: [collected('d1', 'g1', T0), collected('d2', 'g2', T0 + 10)],
        next: { pot: 3, net: 1 }
      },
      null
    );
    const ana = device(timers, 'ana');
    const ben = device(timers, 'ana');
    await ana.engine.start('ana');
    await ben.engine.start('ana');

    timers.advance(60_000);
    const named = { kind: 'pot', code: 'Johnny' } as const;
    const earlier = await run(ana.book.placeDrop(named).result);
    timers.advance(1000);
    const later = await run(
      ben.book.placeDrop(source === 'd1' ? named : { again: source }).result
    );
    expect([earlier.drop.gearId, later.drop.gearId]).toEqual([
      'g1',
      source === 'd1' ? 'g1' : 'g2'
    ]);
    await ana.engine.syncNow();
    await ben.engine.syncNow();
    await ana.engine.syncNow();

    const trip = stored('ana');
    expect((await ana.trips()).active).toEqual(trip);
    expect((await ben.trips()).active).toEqual(trip);
    expect(trip.gear.map((item) => item.code)).toEqual([
      'Johnny',
      'johnny',
      undefined
    ]);
    expect(trip.drops).toEqual([
      ...earlier.trip.drops.slice(0, 2),
      { ...earlier.drop, gearId: trip.gear[2].id, label: 'Johnny' },
      later.drop
    ]);
    expect(mergeTrips(trip, earlier.trip)).toEqual(trip);
    const duplicate = ana.book.placeDrop({ kind: 'pot', code: ' JOHNNY ' });
    expect((await run(Effect.flip(duplicate.result)))._tag).toBe(
      'CannotDropAgain'
    );
    const again = ana.book.placeDrop({ again: source === 'd2' ? 'd1' : 'd2' });
    expect((await run(Effect.flip(again.result)))._tag).toBe('CannotDropAgain');
  }
);

it('keeps the personal label and number of a simultaneous drop that lost its gear code', () => {
  const placed = (id: string, code: string, label: string): Trip => ({
    id: 'trip',
    startedAt: T0,
    endedAt: null,
    gear: [{ id, kind: 'pot', code, number: 1 }],
    drops: [
      {
        id: `drop-${id}`,
        gearId: id,
        ...FIRST_FIX,
        label,
        bait: '',
        depthFt: null,
        notes: '',
        collectedAt: null,
        catch: null
      }
    ],
    next: { pot: 2, net: 1 }
  });
  const a = placed('a', 'Johnny', 'red float');
  const b = placed('b', 'JOHNNY', '');
  const merged = mergeTrips(a, b);
  expect(mergeTrips(b, a)).toEqual(merged);
  expect(merged.drops).toEqual([...a.drops, ...b.drops]);
  expect(merged.gear).toEqual([
    { id: 'a', kind: 'pot', number: 1 },
    { id: 'b', kind: 'pot', number: 2, code: 'JOHNNY' }
  ]);
  expect(mergeTrips(merged, a)).toEqual(merged);
});

const start = {
  id: 'd1',
  gearId: 'g1',
  ...at(48, T0),
  label: '',
  bait: '',
  depthFt: null,
  notes: '',
  collectedAt: null,
  catch: null
} satisfies Drop;

const withDrop = (item: Drop): Trip => ({
  id: 'trip',
  startedAt: T0,
  endedAt: null,
  gear: [{ id: 'g1', kind: 'pot', number: 1 }],
  drops: [item],
  next: { pot: 2, net: 1 }
});

const movedDrop = (current: Placement) => ({
  ...start,
  ...current,
  moves: [at(48, T0)]
});

const pushDocument = (payload: { id: string }, protocol?: number) =>
  handlerOf(pushBatch)(server.context('ana'), {
    batchId: 'client',
    ...(protocol === undefined ? {} : { protocol }),
    items: [
      { tripId: payload.id, expectedRevision: 1, deleted: false, payload }
    ]
  });

it.each([undefined, 2])(
  'keeps a lift through a protocol %s edit and lets a current client undo it',
  async (protocol) => {
    const moved = movedDrop(at(48.1, T0 + 1));
    const liftedAt = T0 + 2;
    const trip = withDrop({
      ...moved,
      liftId: 'lift',
      liftedAt,
      undoneLiftIds: ['earlier']
    });
    const gear = [{ ...trip.gear[0], code: 'R7' }];
    await otherPhone({ ...trip, gear }, null);
    const edited = withDrop({ ...start, label: 'old edit' });
    await pushDocument(edited, protocol);
    const legacy = protocol === undefined;
    expect(stored('ana')).toEqual({
      ...edited,
      gear: legacy ? gear : edited.gear,
      drops: [
        {
          ...(legacy ? moved : start),
          label: 'old edit',
          liftId: 'lift',
          liftedAt,
          undoneLiftIds: ['earlier']
        }
      ]
    });
    const undone = withDrop({
      ...start,
      label: 'old edit',
      undoneLiftIds: ['earlier', 'lift']
    });
    await otherPhone(undone, 2);
    expect(server.pushes().at(-1)?.args.protocol).toBe(3);
    expect(stored('ana')).toEqual(undone);
  }
);

it('keeps a legacy catch when the server has a later move and lift', async () => {
  const moved = movedDrop(at(48.1, T0 + 2));
  await otherPhone(
    withDrop({ ...moved, liftId: 'lift', liftedAt: T0 + 3 }),
    null
  );
  await pushDocument(
    withDrop({ ...start, collectedAt: T0 + 1, catch: crabs(2) })
  );
  expect(stored('ana')).toEqual(
    withDrop({ ...moved, collectedAt: T0 + 2, catch: crabs(2) })
  );
});

it.each([
  ['a collection', { collectedAt: T0 + 1 }],
  ['a catch', { catch: crabs(1) }],
  ['an empty identity', { liftId: '' }],
  ['its own cancellation', { undoneLiftIds: ['lift'] }],
  ['an end before placement', { liftedAt: T0 - 1 }],
  ['a nonfinite end', { liftedAt: Infinity }]
])(
  'rejects a lift with %s without replacing the stored trip',
  async (_, invalid) => {
    const trip = withDrop(start);
    await otherPhone(trip, null);
    const payload = {
      ...trip,
      drops: [{ ...start, liftId: 'lift', liftedAt: T0 + 2, ...invalid }]
    };
    expect(await pushDocument(payload, 3)).toMatchObject({
      results: [{ status: 'conflict', serverRevision: 1 }]
    });
    expect(stored('ana')).toEqual(trip);
  }
);

it('keeps a lift and a new soak on the same gear through a stale offline edit', async () => {
  const ana = device(timers, 'ana');
  const ben = device(timers, 'ana');
  await ana.engine.start('ana');
  const first = await drop(ana, 'pot');
  await ana.engine.syncNow();
  await ben.engine.start('ana');
  timers.advance(1000);
  const lifted = await run(ana.book.lift(first.drop.id));
  timers.advance(1000);
  const next = await run(ana.book.placeDrop({ again: first.drop.id }).result);
  await run(
    ben.book.saveDrop(
      first.drop.id,
      {
        details: { label: 'red float', bait: '', depthFt: null, notes: '' },
        catch: null
      },
      null
    )
  );
  await ana.engine.syncNow();
  await ben.engine.syncNow();
  await ana.engine.syncNow();
  const merged = stored('ana');
  expect(merged.drops).toEqual([
    {
      ...first.drop,
      label: 'red float',
      liftId: lifted.trip.drops[0].liftId,
      liftedAt: T0 + 1000
    },
    { ...next.drop, gearId: first.drop.gearId }
  ]);
  expect((await ana.trips()).active).toEqual(merged);
  expect((await ben.trips()).active).toEqual(merged);
});

it.each(['undo', 'net'])(
  'keeps a pot in the water after an offline Undo when the %s syncs first',
  async (first) => {
    const ana = device(timers, 'ana');
    const ben = device(timers, 'ana');
    await ana.engine.start('ana');
    const pot = await drop(ana, 'pot');
    timers.advance(1000);
    await run(ana.book.lift(pot.drop.id));
    await ana.engine.syncNow();
    await ben.engine.start('ana');
    const stale = stored('ana');
    await run(ana.book.undoLift(pot.drop.id));
    const net = await drop(ben, 'net');
    const [a, b] = first === 'undo' ? [ana, ben] : [ben, ana];
    await a.engine.syncNow();
    await b.engine.syncNow();
    await a.engine.syncNow();
    const merged = stored('ana');
    expect(merged.drops).toMatchObject([pot.drop, net.drop]);
    expect(merged.drops[0].liftedAt).toBeUndefined();
    for (const phone of [ana, ben]) {
      expect((await phone.trips()).active).toEqual(merged);
      expect(await pending(phone)).toBe(0);
    }
    expect(mergeTrips(stale, merged)).toEqual(merged);
    expect(mergeTrips(merged, stale)).toEqual(merged);
    await run(ana.book.lift(pot.drop.id));
    await ana.engine.syncNow();
    await ben.engine.syncNow();
    expect((await ben.trips()).active?.drops[0].liftedAt).toBe(T0 + 1000);
    expect(mergeTrips(stale, stored('ana'))).toEqual(stored('ana'));
  }
);

it('keeps a completed soak when an offline Undo conflicts with dropping the same gear again', () => {
  const undone = withDrop({ ...start, undoneLiftIds: ['lift'] });
  const repeated = {
    ...withDrop(start),
    drops: [
      { ...start, liftId: 'lift', liftedAt: T0 + 1 },
      { ...start, id: 'd2', placedAt: T0 + 2 }
    ]
  };
  expect(mergeTrips(undone, repeated)).toEqual(repeated);
  expect(mergeTrips(repeated, undone)).toEqual(repeated);
});

it('keeps the lift after a concurrent move and ends the soak no earlier than the last placement', () => {
  const lifted = withDrop({ ...start, liftId: 'lift', liftedAt: T0 + 1 });
  const moved = movedDrop(at(48.1, T0 + 2));
  const expected = withDrop({ ...moved, liftId: 'lift', liftedAt: T0 + 2 });
  expect(mergeTrips(lifted, withDrop(moved))).toEqual(expected);
  expect(mergeTrips(withDrop(moved), lifted)).toEqual(expected);
});

it('keeps the catch when another phone moved the trap and brought it aboard', () => {
  const caught = withDrop({ ...start, collectedAt: T0 + 1, catch: crabs(2) });
  const moved = movedDrop(at(48.1, T0 + 2));
  const lifted = withDrop({ ...moved, liftId: 'lift', liftedAt: T0 + 3 });
  const expected = withDrop({ ...moved, collectedAt: T0 + 2, catch: crabs(2) });
  expect(mergeTrips(caught, lifted)).toEqual(expected);
  expect(mergeTrips(lifted, caught)).toEqual(expected);
});

it('keeps both moves that two phones made concurrently, in either merge order', () => {
  const earlier = { ...at(48.1, T0 + 1), bait: 'herring', depthFt: 35 };
  const later = { ...at(48.2, T0 + 2), bait: 'squid', depthFt: 40 };
  const left = withDrop(movedDrop(earlier));
  const right = withDrop(movedDrop(later));

  expect(mergeTrips(left, right)).toEqual(mergeTrips(right, left));
  expect(mergeTrips(left, right).drops).toEqual([
    { ...start, ...later, moves: [at(48, T0), earlier] }
  ]);
});

const collectedDrop = (id: string, placedAt: number, firstAt = placedAt) => ({
  ...start,
  id,
  gearId: `g-${id}`,
  ...at(48, placedAt),
  ...(firstAt !== placedAt && { moves: [at(47, firstAt)] }),
  collectedAt: placedAt + 1,
  catch: null
});

const tripOf = (drops: Drop[]): Trip => ({
  ...withDrop(start),
  gear: drops.map((drop) => ({ id: drop.gearId, kind: 'pot', number: 1 })),
  drops
});

const insertedOrder = (local: readonly Drop[], remote: readonly Drop[]) => {
  const known = new Set(remote.map(({ id }) => id));
  let merged = remote.map(({ id }) => ({
    id,
    at: firstPlacedAt(remote.find((drop) => drop.id === id) ?? start)
  }));
  for (const drop of local) {
    if (known.has(drop.id)) continue;
    const item = { id: drop.id, at: firstPlacedAt(drop) };
    const index = merged.findIndex(
      (other) =>
        other.at > item.at || (other.at === item.at && other.id > item.id)
    );
    merged =
      index < 0
        ? [...merged, item]
        : [...merged.slice(0, index), item, ...merged.slice(index)];
  }
  return merged.map(({ id }) => id);
};

it('orders merged drops like inserting each local drop by first placement, for canonical and unsorted remote order', () => {
  let seed = 9;
  const next = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  const shapes = { canonical: 0, unsorted: 0 };
  for (let round = 0; round < 400; round += 1) {
    const pool = Array.from(
      { length: 2 + Math.floor(next() * 10) },
      (_, index) => {
        const placedAt = T0 + Math.floor(next() * 5) * 1000;
        return collectedDrop(
          `d${String(index)}`,
          placedAt,
          next() < 0.3 ? placedAt - 1000 * Math.floor(next() * 3) : placedAt
        );
      }
    );
    const remote = pool.filter(() => next() < 0.6);
    const shared = new Set(
      remote.filter(() => next() < 0.5).map(({ id }) => id)
    );
    const remoteIds = new Set(remote.map(({ id }) => id));
    const local = pool
      .filter(({ id }) => shared.has(id) || !remoteIds.has(id))
      .sort(() => next() - 0.5);
    const canonical = next() < 0.5;
    const ordered = canonical
      ? remote.toSorted(
          (a, b) =>
            firstPlacedAt(a) - firstPlacedAt(b) ||
            (a.id < b.id ? -1 : Number(a.id > b.id))
        )
      : remote.toSorted(() => next() - 0.5);
    shapes[canonical ? 'canonical' : 'unsorted'] += 1;
    expect(
      mergeTrips(tripOf(local), tripOf(ordered)).drops.map(({ id }) => id)
    ).toEqual(insertedOrder(local, ordered));
  }
  expect(shapes.canonical).toBeGreaterThan(150);
  expect(shapes.unsorted).toBeGreaterThan(150);
});

const finishTrip = async (phone: Device, notes = '') => {
  const placed = await drop(phone, 'pot');
  if (notes)
    await run(
      phone.book.saveDrop(
        placed.drop.id,
        {
          details: { label: '', bait: '', depthFt: null, notes },
          catch: null
        },
        null
      )
    );
  timers.advance(1000);
  await run(phone.book.endTrip(placed.trip.id));
  return placed.trip.id;
};

it('pushes 30 ended trips in batches of 25 and 5 and acknowledges every one', async () => {
  const phone = device(timers, 'ana');
  for (let trip = 0; trip < 30; trip += 1) await finishTrip(phone);
  expect(await pending(phone)).toBe(30);

  await phone.engine.start('ana');

  expect(
    server.pushes().map(({ args }) => (args.items as unknown[]).length)
  ).toEqual([25, 5]);
  expect(server.rows('ana')).toHaveLength(30);
  expect(await pending(phone)).toBe(0);
  expect(phone.engine.state).toEqual({ phase: 'idle', pending: 0 });
});

it('sends an oversized first trip alone, then fills later batches up to the byte limit', async () => {
  const sizes: number[] = [];
  const transport = convexTransport(URL);
  const phone = device(timers, 'ana', {
    ...transport,
    push: (token, batch) => {
      sizes.push(batch.items.length);
      return transport.push(token, batch);
    }
  });
  const huge = await finishTrip(phone, 'x'.repeat(4_100_000));
  const small = await finishTrip(phone);
  const third = await finishTrip(phone, 'y'.repeat(3_000_000));
  const fourth = await finishTrip(phone, 'z'.repeat(3_000_000));

  await phone.engine.start('ana');

  expect(sizes).toEqual([1, 2, 1]);
  expect(server.pushes().map(({ args }) => tripIdsOf(args.items))).toEqual([
    [huge],
    [small, third],
    [fourth]
  ]);
  expect(await pending(phone)).toBe(0);
});

const tripIdsOf = (items: unknown) =>
  (items as { tripId: string }[]).map(({ tripId }) => tripId);

const removeStoredTrip = (phone: Device, tripId: string) =>
  new Promise<void>((done) => {
    const opened = phone.idb.open('krab');
    opened.onsuccess = () => {
      const tx = opened.result.transaction('trips', 'readwrite');
      tx.objectStore('trips').delete(tripId);
      tx.oncomplete = () => {
        opened.result.close();
        done();
      };
    };
  });

it('reports a sync error for a pending trip whose stored body is missing, keeps it queued, and never sends it as a deletion', async () => {
  const phone = device(timers, 'ana');
  const first = await drop(phone, 'pot');
  await phone.engine.start('ana');
  expect(server.rows('ana')).toHaveLength(1);
  expect(phone.engine.state).toEqual({ phase: 'idle', pending: 0 });
  await drop(phone, 'net');
  await removeStoredTrip(phone, first.trip.id);

  await phone.engine.syncNow();

  expect(phone.engine.state).toEqual({ phase: 'error', pending: 1 });
  expect(server.pushes()).toHaveLength(1);
  expect(
    server
      .pushes()
      .flatMap(({ args }) => args.items as { trip: unknown }[])
      .filter(({ trip }) => trip === null)
  ).toEqual([]);
  expect(server.rows('ana')).toHaveLength(1);
  expect(server.rows('ana')[0]?.deleted).not.toBe(true);
  expect(await run(phone.book.sync.readSyncState())).toMatchObject({
    outbox: [],
    missing: 1
  });
  expect(await run(phone.book.sync.enqueueAllTripsForSync())).toBe(1);
});

it('writes nothing locally for a pull page that brings no change', async () => {
  const phone = device(timers, 'ana');
  let applied = 0;
  const engine = new SyncEngine({
    trips: {
      ...phone.book.sync,
      applyRemoteSync: (remote) => {
        applied += 1;
        return phone.book.sync.applyRemoteSync(remote);
      }
    },
    transport: convexTransport(URL),
    token: () => Effect.succeed('ana'),
    timers,
    random: () => 0.5,
    batchId: () => crypto.randomUUID(),
    changed: () => undefined
  });
  await engine.start('ana');
  await engine.syncNow();
  expect(applied).toBe(0);

  const other = device(timers, 'ana');
  await drop(other, 'pot');
  await other.engine.start('ana');
  await engine.syncNow();
  expect(applied).toBe(1);
  expect((await phone.trips()).active).not.toBeNull();
});

const browserStubs = () => {
  const local = storage();
  const page = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { onLine: true });
  return { local, page, doc };
};

const deferredGate = () => {
  let release: (() => void) | null = null;
  let rejectWith: ((error: Error) => void) | null = null;
  const promise = new Promise<void>((resolve, reject) => {
    release = resolve;
    rejectWith = reject;
  });
  return {
    promise,
    resolve: () => release?.(),
    reject: (message = 'fence-failed') => rejectWith?.(new Error(message))
  };
};

it('awaits CloudSync.#begin onBeforeSignIn fence before verified state, auth notify, marker, and SyncEngine.start on interactive sign-in, restore, finishSocial, and cross-tab storage, and fails closed', async () => {
  const { page } = browserStubs();
  const ana: Identity = { userId: 'ana', email: 'ana@example.com' };

  const makeParts = (opts?: {
    readonly restored?: Identity | null;
    readonly verified?: Identity | null;
  }): CloudParts => ({
    auth: {
      sendCode: () => Effect.succeed(null),
      verifyCode: () => Effect.succeed(opts?.verified ?? ana),
      startSocial: () => Effect.succeed(null),
      finishSocial: () => Effect.succeed(opts?.verified ?? ana),
      restoreSession: () => Effect.succeed(opts?.restored ?? ana),
      getToken: (userId) => Effect.succeed(userId),
      signOut: () => Effect.void
    },
    transport: convexTransport(URL)
  });

  const phone1 = device(timers, 'ana');
  const cloud1 = new CloudSync(phone1.book.sync, makeParts());
  expect(cloud1.guestEligible).toBe(true);
  const authNotifications: boolean[] = [];
  cloud1.observeAuth(() => {
    authNotifications.push(cloud1.verified);
  });
  const gate1 = deferredGate();
  const seenUsers1: string[] = [];
  cloud1.onBeforeSignIn((userId) => {
    seenUsers1.push(userId);
    return gate1.promise;
  });

  const signInPromise = cloud1.verifyCode('123456');
  await vi.waitFor(() => {
    expect(seenUsers1).toEqual(['ana']);
  });
  expect(cloud1.fencing).toBe(true);
  expect(cloud1.guestEligible).toBe(false);
  expect(cloud1.userId).toBeNull();
  expect(cloud1.verified).toBe(false);
  expect(cloud1.status).toEqual({ kind: 'signed-out' });
  expect(accountMarker()).toBe('');
  expect(authNotifications).toEqual([]);
  expect(server.calls).toEqual([]);

  gate1.resolve();
  expect(await signInPromise).toBeNull();
  expect(cloud1.fencing).toBe(false);
  expect(cloud1.verified).toBe(true);
  expect(cloud1.userId).toBe('ana');
  expect(cloud1.status.kind).toBe('signed-in');
  expect(accountMarker().startsWith('active:')).toBe(true);
  expect(authNotifications).toEqual([true]);
  await vi.waitFor(() => {
    expect(server.calls.length).toBeGreaterThan(0);
  });

  const phoneFail = device(timers, 'ana');
  remember('');
  const cloudFail = new CloudSync(phoneFail.book.sync, makeParts());
  const callsBeforeFail = server.calls.length;
  cloudFail.onBeforeSignIn(() => Promise.reject(new Error('idb-fail')));
  expect(await cloudFail.verifyCode('123456')).toBe('failed');
  expect(cloudFail.fencing).toBe(false);
  expect(cloudFail.verified).toBe(false);
  expect(cloudFail.userId).toBeNull();
  expect(cloudFail.status).toEqual({ kind: 'signed-out' });
  expect(accountMarker()).toBe('');
  expect(server.calls).toHaveLength(callsBeforeFail);

  const phoneRestore = device(timers, 'ana');
  remember('active:tok-restore:ana', ana.email);
  const cloudRestore = new CloudSync(phoneRestore.book.sync, makeParts());
  expect(cloudRestore.guestEligible).toBe(false);
  expect(cloudRestore.hasPendingAccountBoot).toBe(true);
  let failRestoreFence = true;
  const gateRestore = deferredGate();
  let restoreHookCalls = 0;
  cloudRestore.onBeforeSignIn(() => {
    restoreHookCalls += 1;
    if (failRestoreFence) return gateRestore.promise;
    return Promise.resolve();
  });
  const callsBeforeRestore = server.calls.length;
  const disconnectRestore = cloudRestore.connect();
  await vi.waitFor(() => {
    expect(restoreHookCalls).toBe(1);
  });
  expect(cloudRestore.fencing).toBe(true);
  expect(cloudRestore.guestEligible).toBe(false);
  expect(cloudRestore.verified).toBe(false);
  expect(cloudRestore.userId).toBeNull();
  expect(server.calls).toHaveLength(callsBeforeRestore);

  gateRestore.reject('restore-fence-failed');
  await vi.waitFor(() => {
    expect(cloudRestore.fencing).toBe(false);
    expect(cloudRestore.rememberedOnly).toBe(true);
  });
  expect(cloudRestore.verified).toBe(false);
  expect(cloudRestore.status).toMatchObject({
    kind: 'signed-in',
    phase: 'error'
  });
  expect(server.calls).toHaveLength(callsBeforeRestore);

  failRestoreFence = false;
  cloudRestore.openAccount();
  await vi.waitFor(() => {
    expect(cloudRestore.verified).toBe(true);
    expect(cloudRestore.userId).toBe('ana');
  });
  await vi.waitFor(() => {
    expect(server.calls.length).toBeGreaterThan(callsBeforeRestore);
  });
  disconnectRestore();

  const phoneTab = device(timers, 'ana');
  remember('');
  const cloudTab = new CloudSync(phoneTab.book.sync, makeParts());
  const gateTab = deferredGate();
  const seenTab: string[] = [];
  cloudTab.onBeforeSignIn((userId) => {
    seenTab.push(userId);
    return gateTab.promise;
  });
  const disconnectTab = cloudTab.connect();
  const callsBeforeTab = server.calls.length;
  remember('active:other-tab:ana', ana.email);
  const storageEvent = Object.assign(new Event('storage'), {
    key: 'krab-cloud-account'
  });
  page.dispatchEvent(storageEvent);
  await vi.waitFor(() => {
    expect(seenTab).toEqual(['ana']);
  });
  expect(cloudTab.fencing).toBe(true);
  expect(cloudTab.guestEligible).toBe(false);
  expect(cloudTab.verified).toBe(false);
  expect(server.calls).toHaveLength(callsBeforeTab);
  gateTab.resolve();
  await vi.waitFor(() => {
    expect(cloudTab.verified).toBe(true);
    expect(cloudTab.userId).toBe('ana');
  });
  disconnectTab();

  const oauth = social('verified');
  const first = oauth.launch();
  expect(await first.startSocial('google')).toBeNull();
  oauth.returnToKrab();
  const returned = oauth.launch();
  expect(returned.returningProvider).toBe('google');
  expect(returned.hasPendingAccountBoot).toBe(true);
  expect(returned.guestEligible).toBe(false);
  const gateSocial = deferredGate();
  const seenSocial: string[] = [];
  returned.onBeforeSignIn((userId) => {
    seenSocial.push(userId);
    return gateSocial.promise;
  });
  const callsBeforeSocial = server.calls.length;
  const finishPromise = returned.finishSocial();
  await vi.waitFor(() => {
    expect(seenSocial).toEqual(['ana']);
  });
  expect(returned.fencing).toBe(true);
  expect(returned.guestEligible).toBe(false);
  expect(returned.verified).toBe(false);
  expect(server.calls).toHaveLength(callsBeforeSocial);
  gateSocial.resolve();
  expect(await finishPromise).toBeNull();
  expect(returned.verified).toBe(true);
  expect(returned.userId).toBe('ana');
});

it('splits sharedConfigured from accountConfigured and evaluates guestEligible across Convex-only, unconfigured, and blocked account marker states', () => {
  browserStubs();
  const phone = device(timers, 'ana');

  vi.stubEnv('PUBLIC_CLERK_PUBLISHABLE_KEY', '');
  vi.stubEnv('PUBLIC_CONVEX_URL', URL);
  const convexOnly = CloudSync.fromEnv(phone.book.sync);
  expect(convexOnly.configured).toBe(false);
  expect(convexOnly.accountConfigured).toBe(false);
  expect(convexOnly.sharedConfigured).toBe(true);
  expect(convexOnly.canShare).toBe(false);
  expect(convexOnly.canJoin).toBe(true);
  expect(convexOnly.status).toEqual({ kind: 'unconfigured' });
  expect(convexOnly.guestEligible).toBe(true);

  vi.stubEnv('PUBLIC_CONVEX_URL', '');
  const unconfigured = CloudSync.fromEnv(phone.book.sync);
  expect(unconfigured.sharedConfigured).toBe(false);
  expect(unconfigured.canJoin).toBe(false);
  expect(unconfigured.guestEligible).toBe(false);

  const parts: CloudParts = {
    auth: {
      sendCode: () => Effect.succeed(null),
      verifyCode: () =>
        Effect.succeed({ userId: 'ana', email: 'ana@example.com' }),
      startSocial: () => Effect.succeed(null),
      finishSocial: () =>
        Effect.succeed({ userId: 'ana', email: 'ana@example.com' }),
      restoreSession: () => Effect.succeed(null),
      getToken: () => Effect.succeed(null),
      signOut: () => Effect.void
    },
    transport: convexTransport(URL)
  };
  remember('');
  const signedOut = new CloudSync(phone.book.sync, parts, {
    sharedConvexUrl: URL
  });
  expect(signedOut.guestEligible).toBe(true);

  for (const blocked of [
    'active:tok:ana',
    'legacy',
    'expired',
    'leaving:tok'
  ]) {
    remember(blocked);
    expect(signedOut.guestEligible).toBe(false);
  }
  remember('out:tok');
  expect(signedOut.guestEligible).toBe(true);
});

it('merges a corrected pin and a crew response without inventing another soak', async () => {
  const original = { position: start.position, noPosition: start.noPosition };
  const alarm = { minutes: 30, id: 'a', at: T0 };
  const corrected = withDrop({
    ...start,
    position: { lat: 1, lon: -140, accuracyM: 0 },
    correction: { original, id: 'c', at: T0 + 1, reason: 'Missed mark' },
    alarm: { ...alarm, snoozedUntil: T0 + 1000 }
  });
  const answered = withDrop({
    ...start,
    alarm: { ...alarm, acknowledged: true }
  });
  const merged = mergeTrips(corrected, answered);
  expect(mergeTrips(answered, corrected)).toEqual(merged);
  expect(merged.drops).toEqual([
    {
      ...corrected.drops[0],
      alarm: { ...alarm, snoozedUntil: T0 + 1000, acknowledged: true }
    }
  ]);
  await otherPhone(merged, null);
  await pushDocument(withDrop({ ...start, notes: 'old client' }), 3);
  expect(stored('ana').drops[0]).toEqual({
    ...merged.drops[0],
    notes: 'old client'
  });
});

it('keeps separate soaks when two moves revisit the same pin at the same time', () => {
  const place = at(48, T0 + 1);
  const original = at(48, T0);
  const a = {
    ...place,
    placementId: 'z',
    alarm: { id: 'alarm-a', at: T0 + 2, minutes: 15 }
  };
  const b = {
    ...place,
    placementId: 'b',
    alarm: { id: 'alarm-b', at: T0 + 3, minutes: 60 }
  };
  const earlier = withDrop({ ...start, ...a, moves: [original] });
  const later = withDrop({ ...start, ...b, moves: [original, a] });
  for (const merged of [
    mergeTrips(earlier, later),
    mergeTrips(later, earlier),
    mergeTrips(later, later)
  ]) {
    expect(merged.drops[0].alarm).toEqual(b.alarm);
    expect(merged.drops[0].moves).toHaveLength(2);
    expect(merged.drops[0].moves?.[1]).toMatchObject(a);
  }
});

it.each([undefined, 2, 3])(
  'keeps both soak targets through a protocol %s edit at the same pin and clock time',
  async (protocol) => {
    const pin = at(48, T0);
    const first = { ...pin, alarm: { id: 'alarm1', at: T0, minutes: 20 } };
    const current = {
      ...start,
      placementId: 'current',
      alarm: { id: 'alarm2', at: T0, minutes: 90 },
      moves: [first]
    };
    await otherPhone(withDrop(current), null);
    await pushDocument(
      withDrop({
        ...start,
        notes: 'legacy',
        ...(protocol !== undefined && { moves: [pin] })
      }),
      protocol
    );
    expect(stored('ana').drops).toEqual([{ ...current, notes: 'legacy' }]);
  }
);

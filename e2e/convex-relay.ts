import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Page,
  Route
} from '@playwright/test';
import { devices } from '@playwright/test';
import { convexToJson, jsonToConvex, type JSONValue } from 'convex/values';
import { Result } from 'effect';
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
} from '../convex/shared';
import { MADE_UP_SEA } from '../playwright.config';
import { stationaryFixes } from './held-geolocation';

export const CLERK_HOST = 'fictional-crew-42.clerk.accounts.dev';
export const CONVEX_ORIGIN = 'https://fictional-crew-42.convex.cloud';
export const OAUTH_PROVIDER = 'https://provider.example/authorize';

const CONVEX_WS_PATTERN = /fictional-crew-42\.convex\.cloud\/api\/[^/]+\/sync/;
const OPEN_FREE_MAP = 'https://tiles.openfreemap.org/**';
const DEFAULT_ORIGIN = 'http://127.0.0.1:4173';
const CLEAR_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64'
);
const STREET_STYLE = {
  version: 8,
  sources: {
    street: {
      type: 'raster',
      tiles: ['https://tiles.openfreemap.org/krab-e2e/{z}/{x}/{y}.png'],
      tileSize: 256
    }
  },
  layers: [{ id: 'street', type: 'raster', source: 'street' }]
};

type DbValue = string | number | boolean | null | object | undefined;
type DbRow = { _id: string; _creationTime: number } & Record<string, DbValue>;
type Condition = { field: string; op: 'eq' | 'gt' | 'lt'; value: DbValue };
type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;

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
  by_prefix: ['codePrefix'],
  by_hash: ['tokenHash'],
  by_join_op: ['joinOpId'],
  by_guest_session: ['guestId', 'sessionId'],
  by_key: ['key']
};

const handlerOf = (fn: unknown): Handler =>
  Reflect.get(fn as object, '_handler') as Handler;

const QUERIES = new Map<string, Handler>([
  ['shared:listActiveSession', handlerOf(listActiveSession)],
  ['shared:getSnapshot', handlerOf(getSnapshot)],
  ['shared:pullOps', handlerOf(pullOps)],
  ['shared:watchHead', handlerOf(watchHead)],
  ['shared:watchMembers', handlerOf(watchMembers)]
]);

const MUTATIONS = new Map<string, Handler>([
  ['shared:createSession', handlerOf(createSession)],
  ['shared:previewInvite', handlerOf(previewInvite)],
  ['shared:joinSession', handlerOf(joinSession)],
  ['shared:applyOps', handlerOf(applyOps)],
  ['shared:endSession', handlerOf(endSession)],
  ['shared:leaveSession', handlerOf(leaveSession)],
  ['shared:removeMember', handlerOf(removeMember)],
  ['shared:rotateInvite', handlerOf(rotateInvite)],
  ['shared:updateDisplayName', handlerOf(updateDisplayName)]
]);

const stripUndefined = (
  doc: Record<string, DbValue>
): Record<string, DbValue> => {
  const cleaned: Record<string, DbValue> = {};
  for (const [key, val] of Object.entries(doc)) {
    if (val !== undefined) cleaned[key] = val;
  }
  return cleaned;
};

const compareVal = (a: DbValue, b: DbValue): number => {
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

const holds = (row: DbRow, { field, op, value }: Condition): boolean => {
  if (op === 'eq') return row[field] === value;
  const order = compareVal(row[field], value);
  return op === 'gt' ? order > 0 : order < 0;
};

const createFakeDb = () => {
  const tables = new Map<string, DbRow[]>();
  let seq = 0;
  const rowsOf = (table: string) => tables.get(table) ?? [];
  const sorter = (index: string) => (a: DbRow, b: DbRow) => {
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
        eq: (field: string, value: DbValue) => {
          conditions.push({ field, op: 'eq', value });
          return range;
        },
        gt: (field: string, value: DbValue) => {
          conditions.push({ field, op: 'gt', value });
          return range;
        },
        lt: (field: string, value: DbValue) => {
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
  const replaceRow = (table: string, id: string, next: DbRow | null) => {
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
      insert: (table: string, document: Record<string, DbValue>) => {
        seq += 1;
        const row: DbRow = {
          ...stripUndefined(document),
          _id: `${table}:${String(seq)}`,
          _creationTime: seq
        };
        tables.set(table, [...rowsOf(table), row]);
        return Promise.resolve(row._id);
      },
      replace: (
        table: string,
        id: string,
        document: Record<string, DbValue>
      ) => {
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
      patch: (table: string, id: string, value: Record<string, DbValue>) => {
        const row = find(table, id);
        if (!row) return Promise.resolve();
        const merged: Record<string, DbValue> = { ...row };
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

const encodeBase64Url = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

const encodeTs = (ts: number): string => {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(BigInt(ts), 0);
  return buf.toString('base64');
};

const canonicalPath = (udfPath: string): string =>
  udfPath.replace(/\.js:/, ':');

const decodeJwtSub = (token: string): string | null => {
  const segment = token.split('.')[1];
  if (!segment) return null;
  const parsed = Result.try(
    () =>
      JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as {
        sub?: unknown;
      }
  );
  if (Result.isFailure(parsed)) return null;
  return typeof parsed.success.sub === 'string' ? parsed.success.sub : null;
};

type StateVersion = { querySet: number; ts: number; identity: number };

const encodeVersion = (version: StateVersion) => ({
  querySet: version.querySet,
  ts: encodeTs(version.ts),
  identity: version.identity
});

type QueryEntry = {
  readonly queryId: number;
  readonly udfPath: string;
  readonly args: Record<string, unknown>;
  lastJson: string;
};

type WsConn = {
  readonly ws: RelaySocket;
  readonly slot: ContextSlot;
  userId: string | null;
  version: StateVersion;
  readonly queries: Map<number, QueryEntry>;
  closed: boolean;
};

type ContextSlot = {
  offline: boolean;
  readonly conns: Set<WsConn>;
  activeUser: RelayUser | null;
};

type QueryMod =
  | {
      type: 'QueryUpdated';
      queryId: number;
      value: JSONValue;
      logLines: string[];
      journal: null;
    }
  | {
      type: 'QueryFailed';
      queryId: number;
      errorMessage: string;
      logLines: string[];
      errorData: JSONValue;
      journal: null;
    }
  | {
      type: 'QueryRemoved';
      queryId: number;
    };

type WireAddQuery = {
  type: 'Add';
  queryId: number;
  udfPath: string;
  args: JSONValue[];
};

type WireRemoveQuery = {
  type: 'Remove';
  queryId: number;
};

type WireClientMessage =
  | { type: 'Connect' }
  | { type: 'Event' }
  | {
      type: 'Authenticate';
      tokenType: 'User' | 'None' | 'Admin';
      value?: string;
      baseVersion: number;
    }
  | {
      type: 'ModifyQuerySet';
      baseVersion: number;
      newVersion: number;
      modifications: (WireAddQuery | WireRemoveQuery)[];
    }
  | {
      type: 'Mutation';
      requestId: number;
      udfPath: string;
      args: JSONValue[];
    };

export type RelayUser = {
  readonly userId: string;
  readonly email: string;
  readonly code?: string;
};

export type RelaySocket = {
  readonly send: (data: string) => void;
  readonly close: (options?: {
    code?: number;
    reason?: string;
  }) => Promise<void> | void;
  readonly onMessage: (handler: (data: string | Buffer) => void) => void;
  readonly onClose: (handler: () => void) => void;
};

export type RelayContextHandle = {
  readonly setOffline: (offline: boolean) => void;
  readonly setOAuthUser: (email: string) => void;
  readonly activeUserId: () => string | null;
  readonly bindSocket: (ws: RelaySocket) => void;
  readonly clerkRequests: () => readonly string[];
};

export type AttachOptions = {
  readonly initialSignedIn?: string;
  readonly routeTiles?: boolean;
  readonly routeWebSocket?: boolean;
  readonly blockClerk?: boolean;
};

export type SoloUploadItem = {
  readonly tripId: string;
  readonly expectedRevision: number | null;
  readonly deleted: boolean;
  readonly payload: unknown;
};

export type SoloUploadRecord = {
  readonly actorUserId: string;
  readonly batchId: string | null;
  readonly tripIds: readonly string[];
  readonly items: readonly SoloUploadItem[];
};

export type HeldMutation = {
  readonly waitReached: Promise<{ readonly args: Record<string, unknown> }>;
  readonly release: () => void;
  readonly waitSettled: Promise<void>;
};

const makeClerkSession = (user: RelayUser) => {
  const iat = Math.floor(Date.now() / 1000);
  const id = `sess_${user.userId}`;
  const header = encodeBase64Url({ alg: 'RS256', typ: 'JWT' });
  const claims = encodeBase64Url({
    iat,
    exp: iat + 600,
    sid: id,
    sub: user.userId,
    iss: `https://${CLERK_HOST}`
  });
  return {
    object: 'session',
    id,
    status: 'active',
    last_active_token: {
      object: 'token',
      jwt: `${header}.${claims}.fictional`
    },
    user: {
      id: user.userId,
      object: 'user',
      primary_email_address_id: `idn_${user.userId}`,
      email_addresses: [
        {
          id: `idn_${user.userId}`,
          object: 'email_address',
          email_address: user.email
        }
      ]
    }
  };
};

const decodeFirstArg = (args: JSONValue[]): Record<string, unknown> => {
  const first = args.at(0);
  if (first === undefined) return {};
  const decoded = jsonToConvex(first);
  return decoded && typeof decoded === 'object' && !Array.isArray(decoded)
    ? (decoded as Record<string, unknown>)
    : {};
};

const sendWire = (conn: WsConn, message: object) => {
  if (conn.closed) return;
  Result.try(() => {
    conn.ws.send(JSON.stringify(message));
  });
};

const serveTileRoute = (route: Route) =>
  new URL(route.request().url()).pathname.endsWith('.png')
    ? route.fulfill({
        contentType: 'image/png',
        headers: { 'access-control-allow-origin': '*' },
        body: CLEAR_PNG
      })
    : route.fulfill({
        json: STREET_STYLE,
        headers: { 'access-control-allow-origin': '*' }
      });

export const createRelayContext = async (
  browser: Browser,
  options: BrowserContextOptions = {}
): Promise<BrowserContext> => {
  const context = await browser.newContext({
    ...devices['iPhone 17'],
    geolocation: { ...MADE_UP_SEA, accuracy: 8 },
    permissions: ['geolocation'],
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    ...options
  });
  await stationaryFixes(context);
  return context;
};

export const openPage = async (
  context: BrowserContext,
  path = '/'
): Promise<Page> => {
  const page = await context.newPage();
  await page.addInitScript(() => {
    localStorage.setItem('krab.location-explained', 'yes');
  });
  await page.goto(path);
  return page;
};

const decodeBearerSub = (header: string | undefined): string | null => {
  if (!header || !header.startsWith('Bearer ')) return null;
  return decodeJwtSub(header.slice('Bearer '.length).trim());
};

const parseSoloPushBody = (
  raw: unknown
): {
  readonly batchId: string | null;
  readonly items: readonly SoloUploadItem[];
} => {
  if (raw === null || typeof raw !== 'object') {
    return { batchId: null, items: [] };
  }
  const body = raw as { readonly args?: unknown };
  const first: unknown = Array.isArray(body.args)
    ? (body.args as readonly unknown[])[0]
    : body.args;
  if (first === null || typeof first !== 'object') {
    return { batchId: null, items: [] };
  }
  const arg = first as {
    readonly batchId?: unknown;
    readonly items?: unknown;
  };
  const batchId = typeof arg.batchId === 'string' ? arg.batchId : null;
  if (!Array.isArray(arg.items)) return { batchId, items: [] };
  const items: SoloUploadItem[] = [];
  for (const item of arg.items) {
    if (item === null || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.tripId !== 'string') continue;
    items.push({
      tripId: rec.tripId,
      expectedRevision:
        typeof rec.expectedRevision === 'number' ? rec.expectedRevision : null,
      deleted: rec.deleted === true,
      payload: rec.payload ?? null
    });
  }
  return { batchId, items };
};

export const createConvexRelay = () => {
  const store = createFakeDb();
  const emails = new Map<string, string>();
  const conns = new Set<WsConn>();
  const capturedSoloUploads: SoloUploadRecord[] = [];
  const blockedCatchUpSessions = new Set<string>();
  const heldMutations = new Map<
    string,
    {
      readonly reached: (info: {
        readonly args: Record<string, unknown>;
      }) => void;
      readonly gate: Promise<undefined>;
      readonly settled: () => void;
    }[]
  >();
  const heldQueries = new Map<
    string,
    {
      readonly reached: (info: {
        readonly args: Record<string, unknown>;
      }) => void;
      readonly gate: Promise<undefined>;
      readonly settled: () => void;
    }[]
  >();
  let globalTs = 1;
  let soloRevision = 0;
  let wsAuthCount = 0;
  let chain: Promise<void> = Promise.resolve();

  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work, work);
    chain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };

  const ctxFor = (userId: string | null) => ({
    auth: {
      getUserIdentity: () =>
        Promise.resolve(
          userId === null
            ? null
            : {
                subject: userId,
                email: emails.get(userId) ?? `${userId}@example.com`
              }
        )
    },
    db: store.db
  });

  const evaluateQuery = async (
    userId: string | null,
    entry: QueryEntry
  ): Promise<
    { ok: true; value: JSONValue; json: string } | { ok: false; error: string }
  > => {
    const sessionId =
      typeof entry.args.sessionId === 'string' ? entry.args.sessionId : null;
    if (
      entry.udfPath === 'shared:pullOps' &&
      sessionId !== null &&
      blockedCatchUpSessions.has(sessionId)
    ) {
      return { ok: false, error: 'Catch-up blocked by relay' };
    }
    const fn = QUERIES.get(entry.udfPath);
    if (!fn) {
      return { ok: false, error: `Unknown query ${entry.udfPath}` };
    }
    return fn(ctxFor(userId), entry.args).then(
      (result) => {
        const value = convexToJson(result as never);
        return { ok: true as const, value, json: JSON.stringify(value) };
      },
      (err: unknown) => ({ ok: false as const, error: String(err) })
    );
  };

  const buildQueryMods = async (
    conn: WsConn,
    forceAll: boolean
  ): Promise<QueryMod[]> => {
    const mods: QueryMod[] = [];
    for (const entry of conn.queries.values()) {
      const sessionId =
        typeof entry.args.sessionId === 'string' ? entry.args.sessionId : null;
      if (
        !forceAll &&
        entry.udfPath === 'shared:watchHead' &&
        sessionId !== null &&
        blockedCatchUpSessions.has(sessionId)
      ) {
        continue;
      }
      const evaluated = await evaluateQuery(conn.userId, entry);
      if (!evaluated.ok) {
        mods.push({
          type: 'QueryFailed',
          queryId: entry.queryId,
          errorMessage: evaluated.error,
          logLines: [],
          errorData: null,
          journal: null
        });
        continue;
      }
      if (!forceAll && evaluated.json === entry.lastJson) continue;
      entry.lastJson = evaluated.json;
      mods.push({
        type: 'QueryUpdated',
        queryId: entry.queryId,
        value: evaluated.value,
        logLines: [],
        journal: null
      });
    }
    return mods;
  };

  const broadcastTransition = async (commitTs: number, mustNotify?: WsConn) => {
    for (const conn of [...conns]) {
      if (conn.closed) continue;
      const mods = await buildQueryMods(conn, false);
      if (mods.length === 0 && conn !== mustNotify) continue;
      const startVersion = encodeVersion(conn.version);
      const nextVersion: StateVersion = {
        querySet: conn.version.querySet,
        ts: commitTs,
        identity: conn.version.identity
      };
      conn.version = nextVersion;
      sendWire(conn, {
        type: 'Transition',
        startVersion,
        endVersion: encodeVersion(nextVersion),
        modifications: mods
      });
    }
  };

  const handleAuthenticate = async (
    conn: WsConn,
    msg: Extract<WireClientMessage, { type: 'Authenticate' }>
  ) => {
    wsAuthCount += 1;
    conn.userId =
      msg.tokenType === 'User' && msg.value ? decodeJwtSub(msg.value) : null;
    globalTs += 1;
    const mods = await buildQueryMods(conn, true);
    const startVersion = encodeVersion(conn.version);
    const nextVersion: StateVersion = {
      querySet: conn.version.querySet,
      ts: globalTs,
      identity: msg.baseVersion + 1
    };
    conn.version = nextVersion;
    sendWire(conn, {
      type: 'Transition',
      startVersion,
      endVersion: encodeVersion(nextVersion),
      modifications: mods
    });
  };

  const handleModifyQuerySet = async (
    conn: WsConn,
    msg: Extract<WireClientMessage, { type: 'ModifyQuerySet' }>
  ) => {
    const mods: QueryMod[] = [];
    for (const mod of msg.modifications) {
      if (mod.type === 'Remove') {
        conn.queries.delete(mod.queryId);
        mods.push({ type: 'QueryRemoved', queryId: mod.queryId });
        continue;
      }
      const entry: QueryEntry = {
        queryId: mod.queryId,
        udfPath: canonicalPath(mod.udfPath),
        args: decodeFirstArg(mod.args),
        lastJson: ''
      };
      conn.queries.set(mod.queryId, entry);
      const evaluated = await evaluateQuery(conn.userId, entry);
      if (!evaluated.ok) {
        mods.push({
          type: 'QueryFailed',
          queryId: entry.queryId,
          errorMessage: evaluated.error,
          logLines: [],
          errorData: null,
          journal: null
        });
        continue;
      }
      entry.lastJson = evaluated.json;
      mods.push({
        type: 'QueryUpdated',
        queryId: entry.queryId,
        value: evaluated.value,
        logLines: [],
        journal: null
      });
    }
    globalTs += 1;
    const startVersion = encodeVersion(conn.version);
    const nextVersion: StateVersion = {
      querySet: msg.newVersion,
      ts: globalTs,
      identity: conn.version.identity
    };
    conn.version = nextVersion;
    sendWire(conn, {
      type: 'Transition',
      startVersion,
      endVersion: encodeVersion(nextVersion),
      modifications: mods
    });
  };

  const handleMutation = async (
    conn: WsConn,
    msg: Extract<WireClientMessage, { type: 'Mutation' }>
  ) => {
    const path = canonicalPath(msg.udfPath);
    const fn = MUTATIONS.get(path);
    if (!fn) {
      sendWire(conn, {
        type: 'MutationResponse',
        requestId: msg.requestId,
        success: false,
        result: `Unknown mutation ${path}`,
        logLines: []
      });
      return;
    }
    const args = decodeFirstArg(msg.args);
    const outcome = await fn(ctxFor(conn.userId), args).then(
      (value) => ({ ok: true as const, value }),
      (err: unknown) => ({ ok: false as const, error: String(err) })
    );
    if (!outcome.ok) {
      sendWire(conn, {
        type: 'MutationResponse',
        requestId: msg.requestId,
        success: false,
        result: outcome.error,
        logLines: []
      });
      return;
    }
    globalTs += 1;
    const commitTs = globalTs;
    sendWire(conn, {
      type: 'MutationResponse',
      requestId: msg.requestId,
      success: true,
      result: convexToJson(outcome.value as never),
      ts: encodeTs(commitTs),
      logLines: []
    });
    await broadcastTransition(commitTs, conn);
  };

  const processMessage = async (conn: WsConn, msg: WireClientMessage) => {
    if (conn.closed || conn.slot.offline) return;
    if (msg.type === 'Connect' || msg.type === 'Event') return;
    if (msg.type === 'Authenticate') {
      await handleAuthenticate(conn, msg);
      return;
    }
    if (msg.type === 'ModifyQuerySet') {
      await handleModifyQuerySet(conn, msg);
      return;
    }
    await handleMutation(conn, msg);
  };

  const dispatchMessage = async (conn: WsConn, raw: string | Buffer) => {
    if (conn.closed || conn.slot.offline) return;
    const text = typeof raw === 'string' ? raw : raw.toString('utf8');
    const parsed = Result.try(() => JSON.parse(text) as WireClientMessage);
    if (Result.isFailure(parsed)) return;
    const msg = parsed.success;
    let settleWaiter: (() => void) | null = null;
    if (msg.type === 'Mutation') {
      const path = canonicalPath(msg.udfPath);
      const queue = heldMutations.get(path);
      const waiter = queue?.shift();
      if (waiter) {
        waiter.reached({ args: decodeFirstArg(msg.args) });
        settleWaiter = waiter.settled;
        await waiter.gate;
      }
    } else if (msg.type === 'ModifyQuerySet') {
      for (const mod of msg.modifications) {
        if (mod.type !== 'Add') continue;
        const path = canonicalPath(mod.udfPath);
        const queue = heldQueries.get(path);
        const waiter = queue?.shift();
        if (waiter) {
          waiter.reached({ args: decodeFirstArg(mod.args) });
          settleWaiter = waiter.settled;
          await waiter.gate;
          break;
        }
      }
    }
    await enqueue(() => processMessage(conn, msg));
    settleWaiter?.();
  };

  const bindSocket = (slot: ContextSlot, ws: RelaySocket) => {
    if (slot.offline) {
      void ws.close({ code: 1006, reason: 'offline' });
      return;
    }
    const conn: WsConn = {
      ws,
      slot,
      userId: null,
      version: { querySet: 0, ts: 0, identity: 0 },
      queries: new Map(),
      closed: false
    };
    conns.add(conn);
    slot.conns.add(conn);
    ws.onMessage((raw) => {
      void dispatchMessage(conn, raw);
    });
    ws.onClose(() => {
      conn.closed = true;
      conns.delete(conn);
      slot.conns.delete(conn);
    });
  };

  const attachContext = async (
    context: BrowserContext,
    users: readonly RelayUser[],
    options: AttachOptions = {}
  ): Promise<RelayContextHandle> => {
    for (const user of users) {
      emails.set(user.userId, user.email);
    }
    const firstUser = users.at(0) ?? null;
    const initialUser =
      (options.initialSignedIn
        ? users.find(
            (u) =>
              u.userId === options.initialSignedIn ||
              u.email === options.initialSignedIn
          )
        : null) ?? null;
    const slot: ContextSlot = {
      offline: false,
      conns: new Set(),
      activeUser: initialUser
    };
    let signInUser: RelayUser | null = initialUser ?? firstUser;
    let oauthUser: RelayUser = firstUser ?? {
      userId: 'user_default',
      email: 'crew@example.com'
    };
    let activeSession = initialUser ? makeClerkSession(initialUser) : null;
    let callback = '';
    let prepared = false;
    const browserId = `db_${firstUser?.userId ?? 'crew'}`;
    const seenClerkRequests: string[] = [];

    if (options.routeTiles !== false) {
      await context.route(OPEN_FREE_MAP, serveTileRoute);
    }

    if (initialUser) {
      await context.addInitScript(
        ({ email, marker }) => {
          if (localStorage.getItem('krab-e2e-seeded')) return;
          localStorage.setItem('krab-e2e-seeded', '1');
          localStorage.setItem('krab-cloud-account', marker);
          localStorage.setItem('krab-cloud-sync', email);
        },
        {
          email: initialUser.email,
          marker: `active:sess_${initialUser.userId}:${initialUser.userId}`
        }
      );
    }

    if (options.routeWebSocket !== false) {
      await context.routeWebSocket(CONVEX_WS_PATTERN, (ws) => {
        bindSocket(slot, ws);
      });
    }

    const answerHttp = (route: Route) => {
      if (slot.offline) return route.abort('internetdisconnected');
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const origin = request.headers()['origin'] ?? DEFAULT_ORIGIN;
      const json = (body: object, status = 200) =>
        route.fulfill({
          json: body,
          status,
          headers: {
            'access-control-allow-origin': origin,
            'access-control-allow-credentials': 'true'
          }
        });

      if (url.href === OAUTH_PROVIDER && callback) {
        signInUser = oauthUser;
        slot.activeUser = oauthUser;
        activeSession = makeClerkSession(oauthUser);
        return route.fulfill({
          contentType: 'text/html',
          body: `<a href="${callback}">Return to Krab</a>`
        });
      }

      if (url.origin === CONVEX_ORIGIN && path === '/api/query') {
        const actorUserId = decodeBearerSub(request.headers()['authorization']);
        if (!activeSession || actorUserId === null) {
          return json({ status: 'error' }, 401);
        }
        return json({
          status: 'success',
          value: { kind: 'ok', changes: [], cursor: 0, hasMore: false }
        });
      }

      if (url.origin === CONVEX_ORIGIN && path === '/api/mutation') {
        const actorUserId = decodeBearerSub(request.headers()['authorization']);
        if (!activeSession || actorUserId === null) {
          return json({ status: 'error' }, 401);
        }
        const parsed = parseSoloPushBody(request.postDataJSON());
        capturedSoloUploads.push({
          actorUserId,
          batchId: parsed.batchId,
          tripIds: parsed.items.map((item) => item.tripId),
          items: parsed.items
        });
        return json({
          status: 'success',
          value: {
            kind: 'ok',
            results: parsed.items.map(({ tripId }) => ({
              status: 'ok',
              tripId,
              serverRevision: (soloRevision += 1)
            }))
          }
        });
      }

      if (url.hostname !== CLERK_HOST) return route.abort();
      seenClerkRequests.push(request.url());
      if (options.blockClerk === true) return route.abort('blockedbyclient');
      if (path === '/v1/dev_browser') return json({ id: browserId });
      if (url.searchParams.get('__clerk_db_jwt') !== browserId) {
        return route.abort();
      }
      if (path === '/v1/environment') {
        return json({
          object: 'environment',
          auth_config: { single_session_mode: true },
          display_config: { instance_environment_type: 'development' }
        });
      }

      const fields = new URLSearchParams(request.postData() ?? '');
      if (path === '/v1/client/sign_ins') {
        if (fields.get('strategy') === 'oauth_google') {
          callback = fields.get('redirect_url') ?? '';
          signInUser = oauthUser;
        } else {
          const email = fields.get('identifier') ?? '';
          const matched = users.find((u) => u.email === email);
          if (!matched) return route.abort();
          signInUser = matched;
        }
      }

      if (path.endsWith('/prepare_first_factor') && signInUser) {
        prepared =
          fields.get('email_address_id') === `idn_${signInUser.userId}`;
      }

      if (path.endsWith('/attempt_first_factor') && signInUser) {
        const expectedCode = signInUser.code ?? '123456';
        if (prepared && fields.get('code') === expectedCode) {
          slot.activeUser = signInUser;
          activeSession = makeClerkSession(signInUser);
        }
      }

      if (path === '/v1/client/sessions') {
        const method = request.method();
        if (
          method !== 'DELETE' &&
          !(method === 'POST' && url.searchParams.get('_method') === 'DELETE')
        ) {
          return route.abort();
        }
        slot.activeUser = null;
        activeSession = null;
        callback = '';
        prepared = false;
      }

      const target = signInUser ?? firstUser;
      const signIn = target
        ? {
            object: 'sign_in',
            id: `sia_${target.userId}`,
            status: activeSession ? 'complete' : 'needs_first_factor',
            created_session_id: activeSession ? activeSession.id : null,
            supported_first_factors: [
              {
                strategy: 'email_code',
                email_address_id: `idn_${target.userId}`,
                safe_identifier: target.email
              }
            ],
            first_factor_verification: {
              status: activeSession ? 'verified' : 'unverified',
              strategy: callback ? 'oauth_google' : 'email_code',
              external_verification_redirect_url:
                callback && !activeSession ? OAUTH_PROVIDER : null
            }
          }
        : null;
      const client = {
        object: 'client',
        id: `client_${browserId}`,
        sessions: activeSession ? [activeSession] : [],
        sign_in:
          callback || activeSession || path.includes('/sign_ins')
            ? signIn
            : null,
        last_active_session_id: activeSession ? activeSession.id : null
      };

      if (path === '/v1/client' || path === '/v1/client/sessions') {
        return json({ response: client });
      }
      if (path.includes('/sign_ins')) return json({ response: signIn, client });
      if (activeSession && path.endsWith('/touch')) {
        return json({ response: activeSession, client });
      }
      if (activeSession && path.endsWith('/tokens')) {
        return json({ response: activeSession.last_active_token, client });
      }
      return route.abort();
    };

    await context.route(
      (url) =>
        url.protocol === 'https:' && url.hostname !== 'tiles.openfreemap.org',
      answerHttp
    );

    return {
      setOffline: (offline: boolean) => {
        slot.offline = offline;
        if (offline) {
          for (const conn of [...slot.conns]) {
            conn.closed = true;
            conns.delete(conn);
            slot.conns.delete(conn);
            void conn.ws.close({ code: 1006, reason: 'offline' });
          }
        }
      },
      setOAuthUser: (email: string) => {
        const matched = users.find((u) => u.email === email);
        if (matched) oauthUser = matched;
      },
      activeUserId: () => slot.activeUser?.userId ?? null,
      bindSocket: (ws: RelaySocket) => {
        bindSocket(slot, ws);
      },
      clerkRequests: () => [...seenClerkRequests]
    };
  };

  const holdNextMutation = (udfPath: string): HeldMutation => {
    const reached = Promise.withResolvers<{
      readonly args: Record<string, unknown>;
    }>();
    const gate = Promise.withResolvers<undefined>();
    const settled = Promise.withResolvers<undefined>();
    const list = heldMutations.get(udfPath) ?? [];
    list.push({
      reached: reached.resolve,
      gate: gate.promise,
      settled: () => {
        settled.resolve(undefined);
      }
    });
    heldMutations.set(udfPath, list);
    return {
      waitReached: reached.promise,
      release: () => {
        gate.resolve(undefined);
      },
      waitSettled: settled.promise
    };
  };

  const holdNextQuery = (udfPath: string): HeldMutation => {
    const reached = Promise.withResolvers<{
      readonly args: Record<string, unknown>;
    }>();
    const gate = Promise.withResolvers<undefined>();
    const settled = Promise.withResolvers<undefined>();
    const list = heldQueries.get(udfPath) ?? [];
    list.push({
      reached: reached.resolve,
      gate: gate.promise,
      settled: () => {
        settled.resolve(undefined);
      }
    });
    heldQueries.set(udfPath, list);
    return {
      waitReached: reached.promise,
      release: () => {
        gate.resolve(undefined);
      },
      waitSettled: settled.promise
    };
  };

  const setCatchUpBlocked = (sessionId: string, blocked: boolean) => {
    if (blocked) {
      blockedCatchUpSessions.add(sessionId);
    } else if (blockedCatchUpSessions.delete(sessionId)) {
      void enqueue(async () => {
        globalTs += 1;
        await broadcastTransition(globalTs);
      });
    }
  };

  const runMutation = <T = unknown>(
    userId: string | null,
    name: string,
    args: Record<string, unknown>
  ): Promise<T> =>
    enqueue(async () => {
      const fn = MUTATIONS.get(name);
      if (!fn) return undefined as T;
      const value = await fn(ctxFor(userId), args);
      globalTs += 1;
      await broadcastTransition(globalTs);
      return value as T;
    });

  const runQuery = <T = unknown>(
    userId: string | null,
    name: string,
    args: Record<string, unknown>
  ): Promise<T> =>
    enqueue(async () => {
      const fn = QUERIES.get(name);
      if (!fn) return undefined as T;
      return (await fn(ctxFor(userId), args)) as T;
    });

  return {
    attachContext,
    runMutation,
    runQuery,
    holdNextMutation,
    holdNextQuery,
    setCatchUpBlocked,
    soloUploads: (): readonly SoloUploadRecord[] => [...capturedSoloUploads],
    wsAuthenticateCount: () => wsAuthCount,
    connectionCount: () => conns.size,
    rowsOf: (table: string) => store.rowsOf(table)
  };
};

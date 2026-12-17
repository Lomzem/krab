import { Effect, Result } from 'effect';
import type { ConvexClient } from 'convex/browser';
import type { makeFunctionReference } from 'convex/server';
import {
  loadSharedRuntime,
  type SharedMember,
  type SharedRemoteOp,
  type SharedRole,
  type SharedTripRuntime
} from '#lib/features/trip/index.js';
import {
  fetchFullSnapshot,
  type CreateSessionResponse,
  type EndSessionResponse,
  type FullSnapshotResult,
  type InitialRosterEntry,
  type InviteUpdateResponse,
  type JoinSessionResponse,
  type LeaveSessionResponse,
  type ListActiveSessionResponse,
  type PreviewInviteResponse,
  type PullOpsResponse,
  type SharedConnectionState,
  type SharedTransport,
  type UpdateDisplayNameResponse,
  type WatchMembersResponse
} from './shared-transport';
import { syncFailed, type SyncFailed } from './transport';

export {
  fetchFullSnapshot,
  type CreateSessionResponse,
  type EndSessionResponse,
  type FullSnapshotResult,
  type InitialRosterEntry,
  type InviteUpdateResponse,
  type JoinSessionResponse,
  type LeaveSessionResponse,
  type ListActiveSessionResponse,
  type PreviewInviteResponse,
  type PullOpsResponse,
  type SharedConnectionState,
  type SharedMember,
  type SharedRemoteOp,
  type SharedRole,
  type SharedTransport,
  type UpdateDisplayNameResponse,
  type WatchMembersResponse
};

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isRole = (v: unknown): v is SharedRole => v === 'host' || v === 'member';
const ok = <T>(v: T): Result.Result<T, string> => Result.succeed(v);
const bad = (): Result.Result<never, string> => Result.fail('invalid-wire');

const kindOf = (raw: unknown): Rec | null =>
  isRec(raw) && isStr(raw.kind) ? raw : null;

const decodeCreateSession = (
  raw: unknown,
  runtime: SharedTripRuntime
): Result.Result<CreateSessionResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (r.kind === 'ok' && runtime.isSharedSnapshotOk(r.snapshot))
    return ok(r as CreateSessionResponse);
  if (r.kind === 'already-in-session' && isStr(r.sessionId))
    return ok(r as CreateSessionResponse);
  if (r.kind === 'invalid' && isStr(r.reason))
    return ok(r as CreateSessionResponse);
  if (r.kind === 'not-found' || r.kind === 'unauthenticated')
    return ok(r as CreateSessionResponse);
  return bad();
};

const decodePreviewInvite = (
  raw: unknown
): Result.Result<PreviewInviteResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (
    r.kind === 'ok' &&
    isStr(r.sessionId) &&
    isNum(r.memberCount) &&
    isNum(r.dropCount) &&
    isBool(r.alreadyMember)
  )
    return ok(r as PreviewInviteResponse);
  if (r.kind === 'rate-limited' && isNum(r.retryAfterMs))
    return ok(r as PreviewInviteResponse);
  if (
    r.kind === 'not-found' ||
    r.kind === 'removed' ||
    r.kind === 'ended' ||
    r.kind === 'expired' ||
    r.kind === 'full' ||
    r.kind === 'unauthenticated'
  )
    return ok(r as PreviewInviteResponse);
  return bad();
};

const decodeJoinSession = (
  raw: unknown
): Result.Result<JoinSessionResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (
    r.kind === 'ok' &&
    isStr(r.sessionId) &&
    isNum(r.membershipGen) &&
    isRole(r.role) &&
    isNum(r.rev) &&
    isBool(r.alreadyMember)
  )
    return ok(r as JoinSessionResponse);
  if (r.kind === 'already-in-session' && isStr(r.sessionId) && isRole(r.role))
    return ok(r as JoinSessionResponse);
  if (r.kind === 'host-must-end' && isStr(r.sessionId))
    return ok(r as JoinSessionResponse);
  if (r.kind === 'rate-limited' && isNum(r.retryAfterMs))
    return ok(r as JoinSessionResponse);
  if (r.kind === 'invalid' && isStr(r.reason))
    return ok(r as JoinSessionResponse);
  if (
    r.kind === 'not-found' ||
    r.kind === 'removed' ||
    r.kind === 'ended' ||
    r.kind === 'expired' ||
    r.kind === 'full' ||
    r.kind === 'unauthenticated'
  )
    return ok(r as JoinSessionResponse);
  return bad();
};

const decodeListActive = (
  raw: unknown
): Result.Result<ListActiveSessionResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (r.kind === 'unauthenticated') return ok(r as ListActiveSessionResponse);
  if (r.kind === 'ok' && r.sessionId === null)
    return ok(r as ListActiveSessionResponse);
  if (
    r.kind === 'ok' &&
    isStr(r.sessionId) &&
    isRole(r.role) &&
    isNum(r.membershipGen) &&
    isNum(r.rev)
  )
    return ok(r as ListActiveSessionResponse);
  return bad();
};

const decodeWatchMembers = (
  raw: unknown,
  runtime: SharedTripRuntime
): Result.Result<WatchMembersResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (
    r.kind === 'ok' &&
    Array.isArray(r.members) &&
    r.members.every(runtime.isSharedMember)
  )
    return ok(r as WatchMembersResponse);
  if (
    r.kind === 'removed' ||
    r.kind === 'left' ||
    r.kind === 'not-found' ||
    r.kind === 'unauthenticated'
  )
    return ok(r as WatchMembersResponse);
  return bad();
};

const decodePullOps = (
  raw: unknown,
  runtime: SharedTripRuntime
): Result.Result<PullOpsResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (
    r.kind === 'ok' &&
    isNum(r.rev) &&
    Array.isArray(r.ops) &&
    r.ops.every(runtime.isSharedRemoteOp) &&
    isBool(r.hasMore)
  )
    return ok(r as PullOpsResponse);
  if (
    r.kind === 'expired' ||
    r.kind === 'removed' ||
    r.kind === 'left' ||
    r.kind === 'not-found' ||
    r.kind === 'unauthenticated'
  )
    return ok(r as PullOpsResponse);
  return bad();
};

const decodeEndSession = (
  raw: unknown
): Result.Result<EndSessionResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (
    r.kind === 'ok' &&
    isNum(r.rev) &&
    isNum(r.endedAt) &&
    (r.noop === undefined || isBool(r.noop))
  )
    return ok(r as EndSessionResponse);
  if (r.kind === 'invalid' && isStr(r.reason))
    return ok(r as EndSessionResponse);
  if (
    r.kind === 'forbidden' ||
    r.kind === 'removed' ||
    r.kind === 'left' ||
    r.kind === 'not-found' ||
    r.kind === 'unauthenticated'
  )
    return ok(r as EndSessionResponse);
  return bad();
};

const decodeLeaveSession = (
  raw: unknown
): Result.Result<LeaveSessionResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (
    r.kind === 'ok' ||
    r.kind === 'forbidden' ||
    r.kind === 'removed' ||
    r.kind === 'not-found' ||
    r.kind === 'unauthenticated'
  )
    return ok(r as LeaveSessionResponse);
  return bad();
};

const decodeInviteUpdate = (
  raw: unknown
): Result.Result<InviteUpdateResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (r.kind === 'ok' && isStr(r.inviteCode) && isNum(r.inviteExpiresAt))
    return ok(r as InviteUpdateResponse);
  if (r.kind === 'invalid' && isStr(r.reason))
    return ok(r as InviteUpdateResponse);
  if (
    r.kind === 'forbidden' ||
    r.kind === 'removed' ||
    r.kind === 'left' ||
    r.kind === 'ended' ||
    r.kind === 'not-found' ||
    r.kind === 'unauthenticated'
  )
    return ok(r as InviteUpdateResponse);
  return bad();
};

const decodeDisplayName = (
  raw: unknown
): Result.Result<UpdateDisplayNameResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (r.kind === 'ok' && isStr(r.displayName))
    return ok(r as UpdateDisplayNameResponse);
  if (r.kind === 'invalid' && isStr(r.reason))
    return ok(r as UpdateDisplayNameResponse);
  if (
    r.kind === 'removed' ||
    r.kind === 'left' ||
    r.kind === 'ended' ||
    r.kind === 'not-found' ||
    r.kind === 'unauthenticated'
  )
    return ok(r as UpdateDisplayNameResponse);
  return bad();
};

const errorReason = (cause: unknown): SyncFailed => {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return syncFailed('offline');
  }
  const message = cause instanceof Error ? cause.message.toLowerCase() : '';
  if (message.includes('429') || message.includes('rate')) {
    return syncFailed('rate-limited');
  }
  if (
    message.includes('401') ||
    message.includes('403') ||
    message.includes('unauth')
  ) {
    return syncFailed('unauthorized');
  }
  if (
    message.includes('network') ||
    message.includes('fetch') ||
    message.includes('offline') ||
    message.includes('socket') ||
    message.includes('closed')
  ) {
    return syncFailed('offline');
  }
  return syncFailed('failed');
};

type LiveModules = {
  readonly client: ConvexClient;
  readonly reference: typeof makeFunctionReference;
  readonly runtime: SharedTripRuntime;
};

const decodeResult = <A>(
  decoded: Result.Result<A, unknown>
): Effect.Effect<A, SyncFailed> =>
  Effect.fromResult(Result.mapError(decoded, () => syncFailed('failed')));

const openLiveModules = async (
  url: string,
  authSpec: {
    fetchToken: () => Promise<string | null>;
    onChange?: (isAuthenticated: boolean) => void;
  } | null,
  onClient: (client: ConvexClient) => void
): Promise<LiveModules> => {
  const [browser, server, runtime] = await Promise.all([
    import('convex/browser'),
    import('convex/server'),
    loadSharedRuntime()
  ]);
  const client = new browser.ConvexClient(url, {
    logger: false,
    unsavedChangesWarning: false,
    expectAuth: true,
    initialAuthTokenReuse: true
  });
  onClient(client);
  if (authSpec) {
    client.setAuth(authSpec.fetchToken, authSpec.onChange);
  }
  return { client, reference: server.makeFunctionReference, runtime };
};

const bindQueryUpdate = <A>(
  modules: LiveModules,
  name: string,
  args: Record<string, unknown>,
  decode: (
    raw: unknown,
    runtime: SharedTripRuntime
  ) => Result.Result<A, unknown>,
  onUpdate: (value: A) => void,
  onError?: (error: SyncFailed) => void
): Effect.Effect<() => void, SyncFailed> =>
  Effect.try({
    try: () => {
      const unsub = modules.client.onUpdate(
        modules.reference<'query'>(name),
        args,
        (raw: unknown) => {
          const parsed = decode(raw, modules.runtime);
          if (Result.isSuccess(parsed)) onUpdate(parsed.success);
          else onError?.(syncFailed('failed'));
        },
        (cause: Error) => {
          onError?.(errorReason(cause));
        }
      );
      return () => {
        unsub();
      };
    },
    catch: errorReason
  });

const bindConnectionState = (
  client: ConvexClient,
  cb: (state: SharedConnectionState) => void
): Effect.Effect<() => void, SyncFailed> =>
  Effect.try({
    try: () =>
      client.subscribeToConnectionState((state) => {
        cb({
          isWebSocketConnected: state.isWebSocketConnected,
          hasInflightRequests: state.hasInflightRequests
        });
      }),
    catch: errorReason
  });

export const liveConvexTransport = (url: string): SharedTransport => {
  let loaded: Promise<LiveModules> | null = null;
  let activeClient: ConvexClient | null = null;
  let authSpec: {
    fetchToken: () => Promise<string | null>;
    onChange?: (isAuthenticated: boolean) => void;
  } | null = null;

  const ensureClient = (): Effect.Effect<LiveModules, SyncFailed> =>
    Effect.tryPromise({
      try: () => {
        loaded ??= openLiveModules(url, authSpec, (client) => {
          activeClient = client;
        });
        return loaded;
      },
      catch: errorReason
    });

  const runMutation = <A>(
    name: string,
    args: Record<string, unknown>,
    decode: (
      raw: unknown,
      runtime: SharedTripRuntime
    ) => Result.Result<A, unknown>
  ): Effect.Effect<A, SyncFailed> =>
    Effect.flatMap(ensureClient(), ({ client, reference, runtime }) =>
      Effect.flatMap(
        Effect.tryPromise({
          try: () =>
            client.mutation(
              reference<'mutation'>(name),
              args
            ) as Promise<unknown>,
          catch: errorReason
        }),
        (raw) => decodeResult(decode(raw, runtime))
      )
    );

  const runQuery = <A>(
    name: string,
    args: Record<string, unknown>,
    decode: (
      raw: unknown,
      runtime: SharedTripRuntime
    ) => Result.Result<A, unknown>
  ): Effect.Effect<A, SyncFailed> =>
    Effect.flatMap(ensureClient(), ({ client, reference, runtime }) =>
      Effect.flatMap(
        Effect.tryPromise({
          try: () =>
            client.query(reference<'query'>(name), args) as Promise<unknown>,
          catch: errorReason
        }),
        (raw) => decodeResult(decode(raw, runtime))
      )
    );

  const subscribeQuery = <A>(
    name: string,
    args: Record<string, unknown>,
    decode: (
      raw: unknown,
      runtime: SharedTripRuntime
    ) => Result.Result<A, unknown>,
    onUpdate: (value: A) => void,
    onError?: (error: SyncFailed) => void
  ): Effect.Effect<() => void, SyncFailed> =>
    Effect.flatMap(ensureClient(), (modules) =>
      bindQueryUpdate(modules, name, args, decode, onUpdate, onError)
    );

  return {
    setAuth: (fetchToken, onChange) => {
      authSpec = { fetchToken, onChange };
      if (!activeClient) return Effect.void;
      const client = activeClient;
      return Effect.try({
        try: () => {
          client.setAuth(fetchToken, onChange);
        },
        catch: errorReason
      });
    },
    subscribeConnectionState: (cb) =>
      Effect.flatMap(ensureClient(), ({ client }) =>
        bindConnectionState(client, cb)
      ),
    watchHead: (sessionId, onUpdate, onError) =>
      subscribeQuery(
        'shared:watchHead',
        { sessionId },
        (raw, runtime) => runtime.decodeSharedHead(raw),
        onUpdate,
        onError
      ),
    watchMembers: (sessionId, onUpdate, onError) =>
      subscribeQuery(
        'shared:watchMembers',
        { sessionId },
        decodeWatchMembers,
        onUpdate,
        onError
      ),
    createSession: (args) =>
      runMutation(
        'shared:createSession',
        {
          opId: args.opId,
          sessionId: args.sessionId,
          ...(args.initialTrip !== undefined
            ? { initialTrip: args.initialTrip }
            : {}),
          ...(args.initialRoster !== undefined
            ? { initialRoster: args.initialRoster }
            : {}),
          ...(args.displayName !== undefined
            ? { displayName: args.displayName }
            : {})
        },
        decodeCreateSession
      ),
    previewInvite: (code) =>
      runMutation('shared:previewInvite', { code }, decodePreviewInvite),
    joinSession: (args) =>
      runMutation(
        'shared:joinSession',
        {
          code: args.code,
          ...(args.displayName !== undefined
            ? { displayName: args.displayName }
            : {}),
          ...(args.replaceSessionId !== undefined
            ? { replaceSessionId: args.replaceSessionId }
            : {})
        },
        decodeJoinSession
      ),
    listActiveSession: () =>
      runQuery('shared:listActiveSession', {}, decodeListActive),
    getSnapshotPage: (args) =>
      runQuery(
        'shared:getSnapshot',
        {
          sessionId: args.sessionId,
          ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
          ...(args.expectedRev !== undefined
            ? { expectedRev: args.expectedRev }
            : {})
        },
        (raw, runtime) => runtime.decodeSharedSnapshotPage(raw)
      ),
    pullOps: (args) =>
      runQuery(
        'shared:pullOps',
        {
          sessionId: args.sessionId,
          afterRev: args.afterRev,
          ...(args.limit !== undefined ? { limit: args.limit } : {})
        },
        decodePullOps
      ),
    applyOps: (args) =>
      runMutation(
        'shared:applyOps',
        {
          sessionId: args.sessionId,
          membershipGen: args.membershipGen,
          ops: args.ops
        },
        (raw, runtime) => runtime.decodeSharedApplyResult(raw)
      ),
    endSession: (args) =>
      runMutation('shared:endSession', args, decodeEndSession),
    leaveSession: (sessionId) =>
      runMutation('shared:leaveSession', { sessionId }, decodeLeaveSession),
    removeMember: (args) =>
      runMutation('shared:removeMember', args, decodeInviteUpdate),
    rotateInvite: (sessionId) =>
      runMutation('shared:rotateInvite', { sessionId }, decodeInviteUpdate),
    updateDisplayName: (args) =>
      runMutation('shared:updateDisplayName', args, decodeDisplayName),
    close: () =>
      Effect.promise(async () => {
        const pending = loaded;
        loaded = null;
        activeClient = null;
        if (!pending) return;
        const resolved = await pending.catch(() => null);
        if (resolved) {
          await Promise.race([
            resolved.client.close().catch(() => undefined),
            new Promise<void>((resolve) => {
              setTimeout(resolve, 250);
            })
          ]);
        }
      })
  };
};

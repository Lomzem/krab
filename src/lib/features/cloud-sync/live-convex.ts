import { Effect, Result } from 'effect';
import type { ConvexClient } from 'convex/browser';
import type { makeFunctionReference } from 'convex/server';
import {
  loadSharedRuntime,
  type GuestAuthArg,
  type PendingGuestRevocation,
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
  type SharedTransportMode,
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
  type SharedTransportMode,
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

export const decodeJoinSession = (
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
    r.kind === 'left' ||
    r.kind === 'ended' ||
    r.kind === 'source-ended' ||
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

export const decodeLeaveSession = (
  raw: unknown
): Result.Result<LeaveSessionResponse, string> => {
  const r = kindOf(raw);
  if (!r) return bad();
  if (r.kind === 'rate-limited' && isNum(r.retryAfterMs))
    return ok(r as LeaveSessionResponse);
  if (
    r.kind === 'ok' ||
    r.kind === 'left' ||
    r.kind === 'forbidden' ||
    r.kind === 'removed' ||
    r.kind === 'ended' ||
    r.kind === 'expired' ||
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

const closeConvexClient = (client: ConvexClient): Promise<void> =>
  Promise.race([
    client.close().catch(() => undefined),
    new Promise<void>((resolve) => {
      setTimeout(resolve, 250);
    })
  ]);

const openLiveModules = async (
  url: string,
  mode: SharedTransportMode,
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
  const client =
    mode === 'guest'
      ? new browser.ConvexClient(url, {
          logger: false,
          unsavedChangesWarning: false,
          expectAuth: false
        })
      : new browser.ConvexClient(url, {
          logger: false,
          unsavedChangesWarning: false,
          expectAuth: true,
          initialAuthTokenReuse: true
        });
  onClient(client);
  if (mode === 'account' && authSpec) {
    client.setAuth(authSpec.fetchToken, authSpec.onChange);
  }
  return { client, reference: server.makeFunctionReference, runtime };
};

export const revokeGuestOnSeparateTransport = (
  url: string,
  entry: PendingGuestRevocation
): Effect.Effect<LeaveSessionResponse, SyncFailed> =>
  Effect.flatMap(
    Effect.tryPromise({
      try: async () => {
        const [browser, server] = await Promise.all([
          import('convex/browser'),
          import('convex/server')
        ]);
        const client = new browser.ConvexClient(url, {
          logger: false,
          unsavedChangesWarning: false,
          expectAuth: false
        });
        const guest: GuestAuthArg = {
          memberId: entry.guestId,
          sessionId: entry.sessionId,
          membershipGen: entry.membershipGen,
          token: entry.token
        };
        const args: Record<string, unknown> = {
          sessionId: entry.sessionId,
          guest,
          ...(!entry.admitted && entry.joinOpId !== undefined
            ? { cancelJoinOpId: entry.joinOpId }
            : {})
        };
        const ref = server.makeFunctionReference<'mutation'>(
          'shared:leaveSession'
        );
        const outcome = await Promise.resolve()
          .then(() => client.mutation(ref, args) as Promise<unknown>)
          .then(
            (value) => ({ ok: true as const, value }),
            (err: unknown) => ({ ok: false as const, err })
          );
        await closeConvexClient(client);
        if (!outcome.ok) {
          return Promise.reject(
            outcome.err instanceof Error
              ? outcome.err
              : new Error('revoke-guest-failed')
          );
        }
        return outcome.value;
      },
      catch: errorReason
    }),
    (raw) => decodeResult(decodeLeaveSession(raw))
  );

const bindQueryUpdate = <A>(
  modules: LiveModules,
  name: string,
  args: Record<string, unknown>,
  decode: (
    raw: unknown,
    runtime: SharedTripRuntime
  ) => Result.Result<A, unknown>,
  onUpdate: (value: A) => void,
  onError?: (error: SyncFailed) => void,
  isCurrent: () => boolean = () => true
): Effect.Effect<() => void, SyncFailed> =>
  Effect.try({
    try: () => {
      let active = true;
      const unsub = modules.client.onUpdate(
        modules.reference<'query'>(name),
        args,
        (raw: unknown) => {
          if (!active || !isCurrent()) return;
          const parsed = decode(raw, modules.runtime);
          if (Result.isSuccess(parsed)) onUpdate(parsed.success);
          else onError?.(syncFailed('failed'));
        },
        (cause: Error) => {
          if (!active || !isCurrent()) return;
          onError?.(errorReason(cause));
        }
      );
      return () => {
        active = false;
        unsub();
      };
    },
    catch: errorReason
  });

const bindConnectionState = (
  client: ConvexClient,
  cb: (state: SharedConnectionState) => void,
  isCurrent: () => boolean = () => true
): Effect.Effect<() => void, SyncFailed> =>
  Effect.try({
    try: () => {
      let active = true;
      const unsub = client.subscribeToConnectionState((state) => {
        if (!active || !isCurrent()) return;
        cb({
          isWebSocketConnected: state.isWebSocketConnected,
          hasInflightRequests: state.hasInflightRequests
        });
      });
      return () => {
        active = false;
        unsub();
      };
    },
    catch: errorReason
  });

export const liveConvexTransport = (
  url: string,
  initialMode: SharedTransportMode = 'account'
): SharedTransport => {
  let mode: SharedTransportMode = initialMode;
  let clientEpoch = 0;
  let loaded: Promise<LiveModules> | null = null;
  let activeClient: ConvexClient | null = null;
  let authSpec: {
    fetchToken: () => Promise<string | null>;
    onChange?: (isAuthenticated: boolean) => void;
  } | null = null;

  const closeCurrent = (): Effect.Effect<void> =>
    Effect.promise(async () => {
      clientEpoch += 1;
      const pending = loaded;
      const client = activeClient;
      loaded = null;
      activeClient = null;
      if (!pending) {
        if (client) await closeConvexClient(client);
        return;
      }
      const resolved = await pending.catch(() => null);
      if (resolved) await closeConvexClient(resolved.client);
      else if (client) await closeConvexClient(client);
    });

  const verifyClientEpoch = (
    epoch: number,
    modules: LiveModules
  ): Effect.Effect<LiveModules, SyncFailed> => {
    if (epoch === clientEpoch) return Effect.succeed(modules);
    return Effect.flatMap(
      Effect.promise(() => closeConvexClient(modules.client)),
      () => Effect.fail(syncFailed('failed'))
    );
  };

  const startClientLoad = () => {
    const epoch = clientEpoch;
    const openMode = mode;
    loaded ??= openLiveModules(
      url,
      openMode,
      openMode === 'account' ? authSpec : null,
      (client) => {
        if (epoch === clientEpoch) activeClient = client;
      }
    );
    return { epoch, pending: loaded };
  };

  const ensureClient = (): Effect.Effect<LiveModules, SyncFailed> =>
    Effect.flatMap(Effect.sync(startClientLoad), ({ epoch, pending }) =>
      Effect.flatMap(
        Effect.tryPromise({
          try: () => pending,
          catch: errorReason
        }),
        (modules) => verifyClientEpoch(epoch, modules)
      )
    );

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
    Effect.flatMap(ensureClient(), (modules) => {
      const epoch = clientEpoch;
      return bindQueryUpdate(
        modules,
        name,
        args,
        decode,
        onUpdate,
        onError,
        () => epoch === clientEpoch
      );
    });

  return {
    setMode: (nextMode) =>
      Effect.suspend(() => {
        if (nextMode === mode) return Effect.void;
        mode = nextMode;
        if (nextMode === 'guest') authSpec = null;
        return closeCurrent();
      }),
    setAuth: (fetchToken, onChange) =>
      Effect.suspend(() => {
        if (mode === 'guest') return Effect.void;
        authSpec = { fetchToken, onChange };
        if (!activeClient) return Effect.void;
        const client = activeClient;
        return Effect.try({
          try: () => {
            client.setAuth(fetchToken, onChange);
          },
          catch: errorReason
        });
      }),
    subscribeConnectionState: (cb) =>
      Effect.flatMap(ensureClient(), ({ client }) => {
        const epoch = clientEpoch;
        return bindConnectionState(client, cb, () => epoch === clientEpoch);
      }),
    watchHead: (sessionId, onUpdate, onError, guest) =>
      subscribeQuery(
        'shared:watchHead',
        {
          sessionId,
          supportsSoak: true,
          ...(guest !== undefined ? { guest } : {})
        },
        (raw, runtime) => runtime.decodeSharedHead(raw),
        onUpdate,
        onError
      ),
    watchMembers: (sessionId, onUpdate, onError, guest) =>
      subscribeQuery(
        'shared:watchMembers',
        { sessionId, ...(guest !== undefined ? { guest } : {}) },
        decodeWatchMembers,
        onUpdate,
        onError
      ),
    createSession: (args) =>
      Effect.suspend(() =>
        mode === 'guest'
          ? Effect.succeed<CreateSessionResponse>({ kind: 'unauthenticated' })
          : runMutation(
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
            )
      ),
    previewInvite: (code, guest) =>
      runMutation(
        'shared:previewInvite',
        { code, ...(guest !== undefined ? { guest } : {}) },
        decodePreviewInvite
      ),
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
            : {}),
          ...(args.guestJoin !== undefined ? { guestJoin: args.guestJoin } : {})
        },
        decodeJoinSession
      ),
    listActiveSession: () =>
      Effect.suspend(() =>
        mode === 'guest'
          ? Effect.succeed<ListActiveSessionResponse>({
              kind: 'unauthenticated'
            })
          : runQuery('shared:listActiveSession', {}, decodeListActive)
      ),
    getSnapshotPage: (args) =>
      runQuery(
        'shared:getSnapshot',
        {
          sessionId: args.sessionId,
          ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
          ...(args.expectedRev !== undefined
            ? { expectedRev: args.expectedRev }
            : {}),
          ...(args.guest !== undefined ? { guest: args.guest } : {})
        },
        (raw, runtime) => runtime.decodeSharedSnapshotPage(raw)
      ),
    pullOps: (args) =>
      runQuery(
        'shared:pullOps',
        {
          supportsSoak: true,
          sessionId: args.sessionId,
          afterRev: args.afterRev,
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
          ...(args.guest !== undefined ? { guest: args.guest } : {})
        },
        decodePullOps
      ),
    applyOps: (args) =>
      runMutation(
        'shared:applyOps',
        {
          sessionId: args.sessionId,
          membershipGen: args.membershipGen,
          ops: args.ops,
          ...(args.guest !== undefined ? { guest: args.guest } : {})
        },
        (raw, runtime) => runtime.decodeSharedApplyResult(raw)
      ),
    endSession: (args) =>
      Effect.suspend(() =>
        mode === 'guest'
          ? Effect.succeed<EndSessionResponse>({ kind: 'unauthenticated' })
          : runMutation('shared:endSession', args, decodeEndSession)
      ),
    leaveSession: (sessionId, options) =>
      runMutation(
        'shared:leaveSession',
        {
          sessionId,
          ...(options?.guest !== undefined ? { guest: options.guest } : {}),
          ...(options?.cancelJoinOpId !== undefined
            ? { cancelJoinOpId: options.cancelJoinOpId }
            : {})
        },
        decodeLeaveSession
      ),
    revokeGuest: (entry) => revokeGuestOnSeparateTransport(url, entry),
    removeMember: (args) =>
      Effect.suspend(() =>
        mode === 'guest'
          ? Effect.succeed<InviteUpdateResponse>({ kind: 'unauthenticated' })
          : runMutation('shared:removeMember', args, decodeInviteUpdate)
      ),
    rotateInvite: (sessionId) =>
      Effect.suspend(() =>
        mode === 'guest'
          ? Effect.succeed<InviteUpdateResponse>({ kind: 'unauthenticated' })
          : runMutation(
              'shared:rotateInvite',
              { sessionId },
              decodeInviteUpdate
            )
      ),
    updateDisplayName: (args) =>
      runMutation(
        'shared:updateDisplayName',
        {
          sessionId: args.sessionId,
          displayName: args.displayName,
          ...(args.guest !== undefined ? { guest: args.guest } : {})
        },
        decodeDisplayName
      ),
    close: closeCurrent
  };
};

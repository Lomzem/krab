import { Effect, Result, Schema } from 'effect';
import type { ConvexClient } from 'convex/browser';
import type { makeFunctionReference } from 'convex/server';
import {
  buildConfirmedState,
  SHARED_LIMITS,
  SharedApplyResultSchema,
  SharedHeadSchema,
  SharedMemberSchema,
  SharedRemoteOpSchema,
  SharedSnapshotOkSchema,
  SharedSnapshotPageSchema,
  type Kind,
  type SharedApplyResult,
  type SharedConfirmedState,
  type SharedDropRecord,
  type SharedHead,
  type SharedMember,
  type SharedOp,
  type SharedRemoteOp,
  type SharedRole,
  type SharedSnapshotPage,
  type SharedSnapshotSession,
  type Trip
} from '#lib/features/trip/index.js';
import { syncFailed, type SyncFailed } from './transport';

const RoleSchema = Schema.Literals(['host', 'member']);
const UnauthenticatedSchema = Schema.Struct({
  kind: Schema.Literal('unauthenticated')
});

const CreateSessionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    snapshot: SharedSnapshotOkSchema
  }),
  Schema.Struct({
    kind: Schema.Literal('already-in-session'),
    sessionId: Schema.String
  }),
  Schema.Struct({
    kind: Schema.Literal('invalid'),
    reason: Schema.String
  }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  UnauthenticatedSchema
]);

const PreviewInviteSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    sessionId: Schema.String,
    memberCount: Schema.Finite,
    dropCount: Schema.Finite,
    alreadyMember: Schema.Boolean
  }),
  Schema.Struct({
    kind: Schema.Literal('rate-limited'),
    retryAfterMs: Schema.Finite
  }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('ended') }),
  Schema.Struct({ kind: Schema.Literal('expired') }),
  Schema.Struct({ kind: Schema.Literal('full') }),
  UnauthenticatedSchema
]);

const JoinSessionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    sessionId: Schema.String,
    membershipGen: Schema.Finite,
    role: RoleSchema,
    rev: Schema.Finite,
    alreadyMember: Schema.Boolean
  }),
  Schema.Struct({
    kind: Schema.Literal('already-in-session'),
    sessionId: Schema.String,
    role: RoleSchema
  }),
  Schema.Struct({
    kind: Schema.Literal('host-must-end'),
    sessionId: Schema.String
  }),
  Schema.Struct({
    kind: Schema.Literal('rate-limited'),
    retryAfterMs: Schema.Finite
  }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('ended') }),
  Schema.Struct({ kind: Schema.Literal('expired') }),
  Schema.Struct({ kind: Schema.Literal('full') }),
  Schema.Struct({ kind: Schema.Literal('invalid'), reason: Schema.String }),
  UnauthenticatedSchema
]);

const ListActiveSessionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    sessionId: Schema.String,
    role: RoleSchema,
    membershipGen: Schema.Finite,
    rev: Schema.Finite
  }),
  Schema.Struct({
    kind: Schema.Literal('ok'),
    sessionId: Schema.Null
  }),
  UnauthenticatedSchema
]);

const WatchMembersSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    members: Schema.Array(SharedMemberSchema)
  }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('left') }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  UnauthenticatedSchema
]);

const PullOpsSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    rev: Schema.Finite,
    ops: Schema.Array(SharedRemoteOpSchema),
    hasMore: Schema.Boolean
  }),
  Schema.Struct({ kind: Schema.Literal('expired') }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('left') }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  UnauthenticatedSchema
]);

const EndSessionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    rev: Schema.Finite,
    endedAt: Schema.Finite,
    noop: Schema.optionalKey(Schema.Boolean)
  }),
  Schema.Struct({ kind: Schema.Literal('forbidden') }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('left') }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  Schema.Struct({ kind: Schema.Literal('invalid'), reason: Schema.String }),
  UnauthenticatedSchema
]);

const LeaveSessionSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('ok') }),
  Schema.Struct({ kind: Schema.Literal('forbidden') }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  UnauthenticatedSchema
]);

const InviteUpdateSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    inviteCode: Schema.String,
    inviteExpiresAt: Schema.Finite
  }),
  Schema.Struct({ kind: Schema.Literal('forbidden') }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('left') }),
  Schema.Struct({ kind: Schema.Literal('ended') }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  Schema.Struct({ kind: Schema.Literal('invalid'), reason: Schema.String }),
  UnauthenticatedSchema
]);

const UpdateDisplayNameSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    displayName: Schema.String
  }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('left') }),
  Schema.Struct({ kind: Schema.Literal('ended') }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  Schema.Struct({ kind: Schema.Literal('invalid'), reason: Schema.String }),
  UnauthenticatedSchema
]);

const decodeCreateSession = Schema.decodeUnknownResult(CreateSessionSchema);
const decodePreviewInvite = Schema.decodeUnknownResult(PreviewInviteSchema);
const decodeJoinSession = Schema.decodeUnknownResult(JoinSessionSchema);
const decodeListActive = Schema.decodeUnknownResult(ListActiveSessionSchema);
const decodeSnapshotPage = Schema.decodeUnknownResult(SharedSnapshotPageSchema);
const decodeHead = Schema.decodeUnknownResult(SharedHeadSchema);
const decodeWatchMembers = Schema.decodeUnknownResult(WatchMembersSchema);
const decodePullOps = Schema.decodeUnknownResult(PullOpsSchema);
const decodeApplyOps = Schema.decodeUnknownResult(SharedApplyResultSchema);
const decodeEndSession = Schema.decodeUnknownResult(EndSessionSchema);
const decodeLeaveSession = Schema.decodeUnknownResult(LeaveSessionSchema);
const decodeInviteUpdate = Schema.decodeUnknownResult(InviteUpdateSchema);
const decodeDisplayName = Schema.decodeUnknownResult(UpdateDisplayNameSchema);

export type SharedConnectionState = {
  readonly isWebSocketConnected: boolean;
  readonly hasInflightRequests: boolean;
};

export type InitialRosterEntry = {
  readonly gearId: string;
  readonly code: string;
  readonly kind: Kind;
};

export type CreateSessionResponse = typeof CreateSessionSchema.Type;
export type PreviewInviteResponse = typeof PreviewInviteSchema.Type;
export type JoinSessionResponse = typeof JoinSessionSchema.Type;
export type ListActiveSessionResponse = typeof ListActiveSessionSchema.Type;
export type WatchMembersResponse = typeof WatchMembersSchema.Type;
export type PullOpsResponse = typeof PullOpsSchema.Type;
export type EndSessionResponse = typeof EndSessionSchema.Type;
export type LeaveSessionResponse = typeof LeaveSessionSchema.Type;
export type InviteUpdateResponse = typeof InviteUpdateSchema.Type;
export type UpdateDisplayNameResponse = typeof UpdateDisplayNameSchema.Type;

export type SharedTransport = {
  setAuth: (
    fetchToken: () => Promise<string | null>,
    onChange?: (isAuthenticated: boolean) => void
  ) => Effect.Effect<void, SyncFailed>;
  subscribeConnectionState: (
    cb: (state: SharedConnectionState) => void
  ) => Effect.Effect<() => void, SyncFailed>;
  watchHead: (
    sessionId: string,
    onUpdate: (head: SharedHead) => void,
    onError?: (error: SyncFailed) => void
  ) => Effect.Effect<() => void, SyncFailed>;
  watchMembers: (
    sessionId: string,
    onUpdate: (members: WatchMembersResponse) => void,
    onError?: (error: SyncFailed) => void
  ) => Effect.Effect<() => void, SyncFailed>;
  createSession: (args: {
    readonly opId: string;
    readonly sessionId: string;
    readonly initialTrip?: Trip;
    readonly initialRoster?: readonly InitialRosterEntry[];
    readonly displayName?: string;
  }) => Effect.Effect<CreateSessionResponse, SyncFailed>;
  previewInvite: (
    code: string
  ) => Effect.Effect<PreviewInviteResponse, SyncFailed>;
  joinSession: (args: {
    readonly code: string;
    readonly displayName?: string;
    readonly replaceSessionId?: string;
  }) => Effect.Effect<JoinSessionResponse, SyncFailed>;
  listActiveSession: () => Effect.Effect<ListActiveSessionResponse, SyncFailed>;
  getSnapshotPage: (args: {
    readonly sessionId: string;
    readonly cursor?: string;
    readonly limit?: number;
    readonly expectedRev?: number;
  }) => Effect.Effect<SharedSnapshotPage, SyncFailed>;
  pullOps: (args: {
    readonly sessionId: string;
    readonly afterRev: number;
    readonly limit?: number;
  }) => Effect.Effect<PullOpsResponse, SyncFailed>;
  applyOps: (args: {
    readonly sessionId: string;
    readonly membershipGen: number;
    readonly ops: readonly { readonly opId: string; readonly op: SharedOp }[];
  }) => Effect.Effect<SharedApplyResult, SyncFailed>;
  endSession: (args: {
    readonly sessionId: string;
    readonly opId: string;
    readonly endedAt: number;
  }) => Effect.Effect<EndSessionResponse, SyncFailed>;
  leaveSession: (
    sessionId: string
  ) => Effect.Effect<LeaveSessionResponse, SyncFailed>;
  removeMember: (args: {
    readonly sessionId: string;
    readonly targetUserId: string;
  }) => Effect.Effect<InviteUpdateResponse, SyncFailed>;
  rotateInvite: (
    sessionId: string
  ) => Effect.Effect<InviteUpdateResponse, SyncFailed>;
  updateDisplayName: (args: {
    readonly sessionId: string;
    readonly displayName: string;
  }) => Effect.Effect<UpdateDisplayNameResponse, SyncFailed>;
  close: () => Effect.Effect<void>;
};

export type FullSnapshotResult =
  | {
      readonly kind: 'ok';
      readonly session: SharedSnapshotSession;
      readonly confirmed: SharedConfirmedState;
    }
  | { readonly kind: 'expired' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'unauthenticated' };

const MAX_SNAPSHOT_RESTARTS = 4;

const mergeUniqueDrops = (
  existing: readonly SharedDropRecord[],
  incoming: readonly SharedDropRecord[]
): SharedDropRecord[] => {
  const byId = new Map<string, SharedDropRecord>();
  for (const item of existing) byId.set(item.dropId, item);
  for (const item of incoming) byId.set(item.dropId, item);
  return [...byId.values()];
};

export const fetchFullSnapshot = (
  transport: SharedTransport,
  sessionId: string,
  options?: { readonly limit?: number; readonly maxRestarts?: number }
): Effect.Effect<FullSnapshotResult, SyncFailed> =>
  Effect.gen(function* () {
    const limit = options?.limit ?? SHARED_LIMITS.maxSnapshotLimit;
    const maxRestarts = options?.maxRestarts ?? MAX_SNAPSHOT_RESTARTS;

    for (let attempt = 0; attempt <= maxRestarts; attempt += 1) {
      const first = yield* transport.getSnapshotPage({ sessionId, limit });
      if (first.kind === 'stale') continue;
      if (first.kind !== 'ok') return first;

      const expectedRev = first.session.rev;
      let drops = [...first.drops];
      let cursor = first.nextCursor;
      let hasMore = first.hasMore;
      let stale = false;

      while (hasMore && cursor !== null) {
        const page = yield* transport.getSnapshotPage({
          sessionId,
          cursor,
          limit,
          expectedRev
        });
        if (page.kind === 'stale') {
          stale = true;
          break;
        }
        if (page.kind !== 'ok') return page;
        drops = mergeUniqueDrops(drops, page.drops);
        cursor = page.nextCursor;
        hasMore = page.hasMore;
      }

      if (!stale) {
        return {
          kind: 'ok' as const,
          session: first.session,
          confirmed: buildConfirmedState(first.session, first.gear, drops)
        };
      }
    }
    return yield* Effect.fail(syncFailed('failed'));
  });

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
  const [browser, server] = await Promise.all([
    import('convex/browser'),
    import('convex/server')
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
  return { client, reference: server.makeFunctionReference };
};

const bindQueryUpdate = <A>(
  modules: LiveModules,
  name: string,
  args: Record<string, unknown>,
  decode: (raw: unknown) => Result.Result<A, unknown>,
  onUpdate: (value: A) => void,
  onError?: (error: SyncFailed) => void
): Effect.Effect<() => void, SyncFailed> =>
  Effect.try({
    try: () => {
      const unsub = modules.client.onUpdate(
        modules.reference<'query'>(name),
        args,
        (raw: unknown) => {
          const parsed = decode(raw);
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
    decode: (raw: unknown) => Result.Result<A, unknown>
  ): Effect.Effect<A, SyncFailed> =>
    Effect.flatMap(ensureClient(), ({ client, reference }) =>
      Effect.flatMap(
        Effect.tryPromise({
          try: () =>
            client.mutation(
              reference<'mutation'>(name),
              args
            ) as Promise<unknown>,
          catch: errorReason
        }),
        (raw) => decodeResult(decode(raw))
      )
    );

  const runQuery = <A>(
    name: string,
    args: Record<string, unknown>,
    decode: (raw: unknown) => Result.Result<A, unknown>
  ): Effect.Effect<A, SyncFailed> =>
    Effect.flatMap(ensureClient(), ({ client, reference }) =>
      Effect.flatMap(
        Effect.tryPromise({
          try: () =>
            client.query(reference<'query'>(name), args) as Promise<unknown>,
          catch: errorReason
        }),
        (raw) => decodeResult(decode(raw))
      )
    );

  const subscribeQuery = <A>(
    name: string,
    args: Record<string, unknown>,
    decode: (raw: unknown) => Result.Result<A, unknown>,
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
        decodeHead,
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
        decodeSnapshotPage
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
        decodeApplyOps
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

export type { SharedMember, SharedRemoteOp, SharedRole };

import { Effect } from 'effect';
import {
  loadSharedRuntime,
  SHARED_LIMITS,
  type GuestAuthArg,
  type GuestJoinArg,
  type Kind,
  type PendingGuestRevocation,
  type SharedApplyResult,
  type SharedConfirmedState,
  type SharedDropRecord,
  type SharedHead,
  type SharedMember,
  type SharedOp,
  type SharedRemoteOp,
  type SharedRole,
  type SharedSnapshotOk,
  type SharedSnapshotPage,
  type SharedSnapshotSession,
  type Trip
} from '#lib/features/trip/index.js';
import { syncFailed, type SyncFailed } from './transport';

export type SharedTransportMode = 'account' | 'guest';

export type SharedConnectionState = {
  readonly isWebSocketConnected: boolean;
  readonly hasInflightRequests: boolean;
};

export type InitialRosterEntry = {
  readonly gearId: string;
  readonly code: string;
  readonly kind: Kind;
};

export type CreateSessionResponse =
  | { readonly kind: 'ok'; readonly snapshot: SharedSnapshotOk }
  | { readonly kind: 'already-in-session'; readonly sessionId: string }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'unauthenticated' };

export type PreviewInviteResponse =
  | {
      readonly kind: 'ok';
      readonly sessionId: string;
      readonly memberCount: number;
      readonly dropCount: number;
      readonly alreadyMember: boolean;
    }
  | { readonly kind: 'rate-limited'; readonly retryAfterMs: number }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'ended' }
  | { readonly kind: 'expired' }
  | { readonly kind: 'full' }
  | { readonly kind: 'unauthenticated' };

export type JoinSessionResponse =
  | {
      readonly kind: 'ok';
      readonly sessionId: string;
      readonly membershipGen: number;
      readonly role: SharedRole;
      readonly rev: number;
      readonly alreadyMember: boolean;
    }
  | {
      readonly kind: 'already-in-session';
      readonly sessionId: string;
      readonly role: SharedRole;
    }
  | { readonly kind: 'host-must-end'; readonly sessionId: string }
  | { readonly kind: 'rate-limited'; readonly retryAfterMs: number }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'ended' }
  | { readonly kind: 'source-ended' }
  | { readonly kind: 'expired' }
  | { readonly kind: 'full' }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'unauthenticated' };

export type ListActiveSessionResponse =
  | {
      readonly kind: 'ok';
      readonly sessionId: string;
      readonly role: SharedRole;
      readonly membershipGen: number;
      readonly rev: number;
    }
  | { readonly kind: 'ok'; readonly sessionId: null }
  | { readonly kind: 'unauthenticated' };

export type WatchMembersResponse =
  | { readonly kind: 'ok'; readonly members: readonly SharedMember[] }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'unauthenticated' };

export type PullOpsResponse =
  | {
      readonly kind: 'ok';
      readonly rev: number;
      readonly ops: readonly SharedRemoteOp[];
      readonly hasMore: boolean;
    }
  | { readonly kind: 'expired' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'unauthenticated' };

export type EndSessionResponse =
  | {
      readonly kind: 'ok';
      readonly rev: number;
      readonly endedAt: number;
      readonly noop?: boolean;
    }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'unauthenticated' };

export type LeaveSessionResponse =
  | { readonly kind: 'ok' }
  | { readonly kind: 'left' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'ended' }
  | { readonly kind: 'expired' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'rate-limited'; readonly retryAfterMs: number }
  | { readonly kind: 'unauthenticated' };

export type InviteUpdateResponse =
  | {
      readonly kind: 'ok';
      readonly inviteCode: string;
      readonly inviteExpiresAt: number;
    }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'ended' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'unauthenticated' };

export type UpdateDisplayNameResponse =
  | { readonly kind: 'ok'; readonly displayName: string }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'ended' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'unauthenticated' };

export type SharedTransport = {
  setMode: (mode: SharedTransportMode) => Effect.Effect<void, SyncFailed>;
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
    onError?: (error: SyncFailed) => void,
    guest?: GuestAuthArg
  ) => Effect.Effect<() => void, SyncFailed>;
  watchMembers: (
    sessionId: string,
    onUpdate: (members: WatchMembersResponse) => void,
    onError?: (error: SyncFailed) => void,
    guest?: GuestAuthArg
  ) => Effect.Effect<() => void, SyncFailed>;
  createSession: (args: {
    readonly opId: string;
    readonly sessionId: string;
    readonly initialTrip?: Trip;
    readonly initialRoster?: readonly InitialRosterEntry[];
    readonly displayName?: string;
  }) => Effect.Effect<CreateSessionResponse, SyncFailed>;
  previewInvite: (
    code: string,
    guest?: GuestAuthArg
  ) => Effect.Effect<PreviewInviteResponse, SyncFailed>;
  joinSession: (args: {
    readonly code: string;
    readonly displayName?: string;
    readonly replaceSessionId?: string;
    readonly guestJoin?: GuestJoinArg;
  }) => Effect.Effect<JoinSessionResponse, SyncFailed>;
  listActiveSession: () => Effect.Effect<ListActiveSessionResponse, SyncFailed>;
  getSnapshotPage: (args: {
    readonly sessionId: string;
    readonly cursor?: string;
    readonly limit?: number;
    readonly expectedRev?: number;
    readonly guest?: GuestAuthArg;
  }) => Effect.Effect<SharedSnapshotPage, SyncFailed>;
  pullOps: (args: {
    readonly sessionId: string;
    readonly afterRev: number;
    readonly limit?: number;
    readonly guest?: GuestAuthArg;
  }) => Effect.Effect<PullOpsResponse, SyncFailed>;
  applyOps: (args: {
    readonly sessionId: string;
    readonly membershipGen: number;
    readonly ops: readonly { readonly opId: string; readonly op: SharedOp }[];
    readonly guest?: GuestAuthArg;
  }) => Effect.Effect<SharedApplyResult, SyncFailed>;
  endSession: (args: {
    readonly sessionId: string;
    readonly opId: string;
    readonly endedAt: number;
  }) => Effect.Effect<EndSessionResponse, SyncFailed>;
  leaveSession: (
    sessionId: string,
    options?: {
      readonly guest?: GuestAuthArg;
      readonly cancelJoinOpId?: string;
    }
  ) => Effect.Effect<LeaveSessionResponse, SyncFailed>;
  revokeGuest: (
    entry: PendingGuestRevocation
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
    readonly guest?: GuestAuthArg;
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
  options?: {
    readonly limit?: number;
    readonly maxRestarts?: number;
    readonly guest?: GuestAuthArg;
  }
): Effect.Effect<FullSnapshotResult, SyncFailed> =>
  Effect.gen(function* () {
    const limit = options?.limit ?? SHARED_LIMITS.maxSnapshotLimit;
    const maxRestarts = options?.maxRestarts ?? MAX_SNAPSHOT_RESTARTS;
    const guest = options?.guest;

    for (let attempt = 0; attempt <= maxRestarts; attempt += 1) {
      const first = yield* transport.getSnapshotPage({
        sessionId,
        limit,
        ...(guest !== undefined ? { guest } : {})
      });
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
          expectedRev,
          ...(guest !== undefined ? { guest } : {})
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
        const runtime = yield* Effect.tryPromise({
          try: loadSharedRuntime,
          catch: () => syncFailed('failed')
        });
        return {
          kind: 'ok' as const,
          session: first.session,
          confirmed: runtime.buildConfirmedState(
            first.session,
            first.gear,
            drops
          )
        };
      }
    }
    return yield* Effect.fail(syncFailed('failed'));
  });

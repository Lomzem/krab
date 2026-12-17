import { Effect, Result } from 'effect';
import {
  EDITABLE_FIELDS,
  getSharedRuntime,
  loadSharedRuntime,
  SHARED_LIMITS,
  type EditDropOp,
  type SharedConflict,
  type SharedConfirmedState,
  type SharedHead,
  type SharedLocalState,
  type SharedMember,
  type SharedOp,
  type SharedOutboxOp,
  type SharedRecoveryItem,
  type SharedRemoteOp,
  type SharedSessionMeta,
  type SharedSnapshotSession,
  type SharedTripStore,
  type Trip
} from '#lib/features/trip/index.js';
import { cloudConfig, type CloudSync } from './controller.svelte';
import type { SyncTimers } from './engine';
import {
  fetchFullSnapshot,
  type CreateSessionResponse,
  type InitialRosterEntry,
  type InviteUpdateResponse,
  type JoinSessionResponse,
  type PreviewInviteResponse,
  type SharedTransport,
  type UpdateDisplayNameResponse
} from './shared-transport';
import {
  capturePendingJoin,
  clearPendingJoin,
  extractInviteCode,
  readPendingJoin,
  savePendingJoin,
  type PendingJoin
} from './pending-join';
import { syncFailed, type SyncFailed } from './transport';

export type SharedStatus =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'offline'
  | 'error';

export type SharedAuthSource = {
  readonly userId: string | null;
  readonly rememberedUserId: string | null;
  readonly verified: boolean;
  readonly getToken: (
    userId: string
  ) => Effect.Effect<string | null, SyncFailed>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly onBeforeSignOut?: (hook: () => Promise<void> | void) => () => void;
};

export type SharedLockRequest = <A>(
  name: string,
  task: () => Promise<A>
) => Promise<A>;

export type SharedRemoteEvent =
  | {
      readonly kind: 'ops';
      readonly ops: readonly SharedRemoteOp[];
      readonly confirmed: SharedConfirmedState;
    }
  | { readonly kind: 'conflict'; readonly count: number }
  | {
      readonly kind: 'finalized';
      readonly sessionId: string;
      readonly reason: 'ended' | 'left' | 'removed' | 'expired';
      readonly remote: boolean;
      readonly archivedTripId: string | null;
      readonly unsentCount: number;
    };

export type SharedControllerDeps = {
  readonly store: SharedTripStore;
  readonly transport: SharedTransport;
  readonly auth: SharedAuthSource;
  readonly timers?: SyncTimers;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly uuid?: () => string;
  readonly requestLock?: SharedLockRequest;
  readonly onSoloSyncNeeded?: () => void;
  readonly onUndoChanged?: (opId: string) => void;
  readonly onRenumbered?: (info: {
    readonly opId: string;
    readonly dropId: string;
    readonly number: number;
  }) => void;
  readonly onRemoteEvent?: (event: SharedRemoteEvent) => void;
};

export type CreateSharedOutcome =
  | { readonly kind: 'ok'; readonly sessionId: string }
  | { readonly kind: 'already-in-session'; readonly sessionId: string }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'error' };

export type PreviewSharedOutcome =
  | PreviewInviteResponse
  | { readonly kind: 'offline' }
  | { readonly kind: 'error' };

export type JoinSharedOutcome =
  | {
      readonly kind: 'ok';
      readonly sessionId: string;
      readonly alreadyMember: boolean;
    }
  | Exclude<JoinSessionResponse, { readonly kind: 'ok' }>
  | { readonly kind: 'offline' }
  | { readonly kind: 'error' };

export type EndSharedOutcome =
  | { readonly kind: 'ok'; readonly archivedTripId: string | null }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'not-active' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'error' };

export type LeaveSharedOutcome =
  | { readonly kind: 'ok'; readonly archivedTripId: string | null }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'not-active' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'error' };

export type SignOutSharedOutcome =
  | { readonly kind: 'ok' }
  | { readonly kind: 'unsent-edits'; readonly pendingCount: number };

export type ReapplyConflictOutcome =
  | { readonly kind: 'ok'; readonly opId: string }
  | { readonly kind: 'deleted' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'error' };

type CatchUpOutcome =
  | { readonly kind: 'ok'; readonly advanced: boolean }
  | { readonly kind: 'failed'; readonly failure: SyncFailed }
  | { readonly kind: 'stopped' };

type PendingEnd = {
  readonly userId: string;
  readonly sessionId: string;
  readonly endedAt: number;
  readonly targetRev: number | null;
  readonly remote: boolean;
};

type EndingOutcome =
  | { readonly kind: 'finalized'; readonly archivedTripId: string | null }
  | { readonly kind: 'pending'; readonly failure: SyncFailed }
  | { readonly kind: 'stopped' };

const CAUGHT_UP: CatchUpOutcome = { kind: 'ok', advanced: false };
const STOPPED: CatchUpOutcome = { kind: 'stopped' };

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;

const browserTimers: SyncTimers = {
  now: () => Date.now(),
  set: (wake, ms) => setTimeout(wake, ms),
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  }
};

const defaultRequestLock: SharedLockRequest = (name, task) => {
  if (
    typeof navigator !== 'undefined' &&
    'locks' in navigator &&
    typeof navigator.locks.request === 'function'
  ) {
    return navigator.locks.request(name, () => task());
  }
  return task();
};

const resultOf = <A, E>(
  effect: Effect.Effect<A, E>
): Promise<Result.Result<A, E>> => Effect.runPromise(Effect.result(effect));

const metaFromSnapshot = (
  snapshot: SharedSnapshotSession,
  memberCount = 1
): SharedSessionMeta => ({
  sessionId: snapshot.sessionId,
  hostUserId: snapshot.hostUserId,
  startedAt: snapshot.startedAt,
  endedAt: snapshot.endedAt,
  rev: snapshot.rev,
  memberRev: snapshot.memberRev,
  rosterRev: snapshot.rosterRev,
  inviteCode: snapshot.inviteCode,
  inviteExpiresAt: snapshot.inviteExpiresAt,
  role: snapshot.role,
  membershipGen: snapshot.membershipGen,
  displayName: snapshot.displayName,
  memberCount
});

const editFieldKeysOf = (op: SharedOp): readonly string[] => {
  if (op.type !== 'editDrop') return [];
  const keys: string[] = [];
  for (const field of EDITABLE_FIELDS) {
    if (op.patch[field] !== undefined) keys.push(`${op.dropId}:${field}`);
  }
  return keys;
};

const selectSendBatch = (
  outbox: readonly SharedOutboxOp[],
  owner: string,
  sessionId: string
): {
  readonly batch: readonly SharedOutboxOp[];
  readonly blockedByAcked: boolean;
} => {
  const ackedEditFields: string[] = [];
  const ackedKindDrops: string[] = [];
  const unsent: SharedOutboxOp[] = [];

  for (const entry of outbox) {
    if (entry.owner !== owner || entry.sessionId !== sessionId) continue;
    if (entry.supersededAtRev !== undefined) continue;
    if (entry.ackedRev !== undefined) {
      for (const key of editFieldKeysOf(entry.op)) ackedEditFields.push(key);
      if (entry.op.type === 'changeKind') ackedKindDrops.push(entry.op.dropId);
      continue;
    }
    unsent.push(entry);
  }

  const batch: SharedOutboxOp[] = [];
  const batchEditFields: string[] = [];
  const batchKindDrops: string[] = [];
  let blockedByAcked = false;

  for (const entry of unsent) {
    if (batch.length >= SHARED_LIMITS.maxBatchOps) break;
    if (batch.length > 0 && entry.membershipGen !== batch[0]?.membershipGen) {
      break;
    }
    const fields = editFieldKeysOf(entry.op);
    if (fields.some((key) => ackedEditFields.includes(key))) {
      blockedByAcked = true;
      break;
    }
    if (
      entry.op.type === 'changeKind' &&
      ackedKindDrops.includes(entry.op.dropId)
    ) {
      blockedByAcked = true;
      break;
    }
    if (fields.some((key) => batchEditFields.includes(key))) break;
    if (
      entry.op.type === 'changeKind' &&
      batchKindDrops.includes(entry.op.dropId)
    ) {
      break;
    }
    batch.push(entry);
    for (const key of fields) batchEditFields.push(key);
    if (entry.op.type === 'changeKind') batchKindDrops.push(entry.op.dropId);
  }

  return { batch, blockedByAcked };
};

const hasUnsentForSession = (
  state: SharedLocalState,
  owner: string,
  sessionId: string
): boolean =>
  state.outbox.some(
    (entry) =>
      entry.owner === owner &&
      entry.sessionId === sessionId &&
      entry.ackedRev === undefined &&
      entry.supersededAtRev === undefined
  );

const lazyLiveConvexTransport = (url: string): SharedTransport => {
  let loaded: Promise<SharedTransport> | null = null;
  let resolved: SharedTransport | null = null;
  let pendingAuth: {
    fetchToken: () => Promise<string | null>;
    onChange?: (isAuthenticated: boolean) => void;
  } | null = null;

  const ensure = (): Effect.Effect<SharedTransport, SyncFailed> => {
    if (resolved !== null) return Effect.succeed(resolved);
    return Effect.tryPromise({
      try: async () => {
        loaded ??= import('./live-convex').then(async (mod) => {
          const transport = mod.liveConvexTransport(url);
          if (pendingAuth) {
            await Effect.runPromise(
              Effect.ignore(
                transport.setAuth(pendingAuth.fetchToken, pendingAuth.onChange)
              )
            );
          }
          resolved = transport;
          return transport;
        });
        return loaded;
      },
      catch: () =>
        syncFailed(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? 'offline'
            : 'failed'
        )
    });
  };

  const call = <A>(
    run: (transport: SharedTransport) => Effect.Effect<A, SyncFailed>
  ) => Effect.flatMap(ensure(), run);

  return {
    setAuth: (fetchToken, onChange) => {
      pendingAuth = { fetchToken, onChange };
      return resolved ? resolved.setAuth(fetchToken, onChange) : Effect.void;
    },
    subscribeConnectionState: (cb) =>
      call((t) => t.subscribeConnectionState(cb)),
    watchHead: (sessionId, onUpdate, onError) =>
      call((t) => t.watchHead(sessionId, onUpdate, onError)),
    watchMembers: (sessionId, onUpdate, onError) =>
      call((t) => t.watchMembers(sessionId, onUpdate, onError)),
    createSession: (args) => call((t) => t.createSession(args)),
    previewInvite: (code) => call((t) => t.previewInvite(code)),
    joinSession: (args) => call((t) => t.joinSession(args)),
    listActiveSession: () => call((t) => t.listActiveSession()),
    getSnapshotPage: (args) => call((t) => t.getSnapshotPage(args)),
    pullOps: (args) => call((t) => t.pullOps(args)),
    applyOps: (args) => call((t) => t.applyOps(args)),
    endSession: (args) => call((t) => t.endSession(args)),
    leaveSession: (sessionId) => call((t) => t.leaveSession(sessionId)),
    removeMember: (args) => call((t) => t.removeMember(args)),
    rotateInvite: (sessionId) => call((t) => t.rotateInvite(sessionId)),
    updateDisplayName: (args) => call((t) => t.updateDisplayName(args)),
    close: () => {
      if (!resolved && !loaded) return Effect.void;
      return Effect.promise(async () => {
        const target = resolved ?? (await loaded?.catch(() => null)) ?? null;
        if (target) await Effect.runPromise(target.close());
      });
    }
  };
};

const cloudAuthSource = (cloud: CloudSync): SharedAuthSource => ({
  get userId() {
    return cloud.userId;
  },
  get rememberedUserId() {
    return cloud.rememberedUserId;
  },
  get verified() {
    return cloud.verified;
  },
  getToken: (userId) => cloud.getToken(userId),
  subscribe: (listener) => cloud.observeAuth(listener),
  onBeforeSignOut: (hook) => cloud.onBeforeSignOut(hook)
});

const ownedArchiveCount = (state: SharedLocalState, userId: string): number =>
  Object.hasOwn(state.ownedArchives, userId)
    ? state.ownedArchives[userId].length
    : 0;

export class SharedSessionController {
  status = $state<SharedStatus>('idle');
  session = $state.raw<SharedSessionMeta | null>(null);
  confirmed = $state.raw<SharedConfirmedState | null>(null);
  replayed = $state.raw<SharedConfirmedState | null>(null);
  members = $state.raw<readonly SharedMember[]>([]);
  conflicts = $state.raw<readonly SharedConflict[]>([]);
  recovery = $state.raw<readonly SharedRecoveryItem[]>([]);
  pendingJoin = $state.raw<PendingJoin | null>(null);
  pendingCount = $state(0);
  inFlight = $state(false);
  remoteTick = $state(0);

  readonly #deps: SharedControllerDeps;
  readonly #timers: SyncTimers;
  readonly #now: () => number;
  readonly #random: () => number;
  readonly #uuid: () => string;
  readonly #requestLock: SharedLockRequest;

  #connected = false;
  #lastOwner: string | null = null;
  #lastVerifiedUserId: string | null = null;
  #attachedSessionId: string | null = null;
  #authGen = 0;
  #sessionGen = 0;
  #authQueue: Promise<void> = Promise.resolve();
  #unsubStore: (() => void) | null = null;
  #unsubAuth: (() => void) | null = null;
  #unsubSignOut: (() => void) | null = null;
  #unsubConn: (() => void) | null = null;
  #unsubHead: (() => void) | null = null;
  #unsubMembers: (() => void) | null = null;
  #crewWatchers = 0;
  #draining: Promise<void> | null = null;
  #drainAgain = false;
  #pulling: Promise<CatchUpOutcome> | null = null;
  #pullAgain = false;
  #headQueue: Promise<void> = Promise.resolve();
  #retryTimer: unknown = null;
  #failures = 0;
  #notBefore = 0;
  #wasWsConnected = false;
  #pendingEnd: PendingEnd | null = null;
  #promoting = false;

  constructor(deps: SharedControllerDeps) {
    this.#deps = deps;
    this.#timers = deps.timers ?? browserTimers;
    this.#now = deps.now ?? (() => this.#timers.now());
    this.#random = deps.random ?? Math.random;
    this.#uuid = deps.uuid ?? (() => crypto.randomUUID());
    this.#requestLock = deps.requestLock ?? defaultRequestLock;
    this.pendingJoin = readPendingJoin(this.#now());
  }

  static fromCloud(
    store: SharedTripStore,
    cloud: CloudSync,
    options?: {
      readonly convexUrl?: string | null;
      readonly onUndoChanged?: (opId: string) => void;
      readonly onRenumbered?: (info: {
        readonly opId: string;
        readonly dropId: string;
        readonly number: number;
      }) => void;
      readonly onRemoteEvent?: (event: SharedRemoteEvent) => void;
    }
  ): SharedSessionController | null {
    const url = options?.convexUrl ?? cloudConfig()?.convexUrl ?? null;
    if (!url || !cloud.configured) return null;
    return new SharedSessionController({
      store,
      transport: lazyLiveConvexTransport(url),
      auth: cloudAuthSource(cloud),
      onSoloSyncNeeded: () => {
        void cloud.syncNow();
      },
      onUndoChanged: options?.onUndoChanged,
      onRenumbered: options?.onRenumbered,
      onRemoteEvent: options?.onRemoteEvent
    });
  }

  get owner(): string | null {
    return this.#deps.auth.userId ?? this.#deps.auth.rememberedUserId;
  }

  get active(): boolean {
    return this.session !== null && this.session.endedAt === null;
  }

  connect(): () => void {
    if (this.#connected) return () => undefined;
    this.#connected = true;
    this.pendingJoin = readPendingJoin(this.#now());
    this.#unsubStore = this.#deps.store.subscribe((state) => {
      this.#syncFromStore(state);
      const userId = this.#deps.auth.userId;
      if (
        userId !== null &&
        this.#deps.auth.verified &&
        state.owner === userId &&
        state.session !== null &&
        state.session.endedAt === null &&
        hasUnsentForSession(state, userId, state.session.sessionId)
      ) {
        void this.#requestDrain();
      }
    });
    this.#unsubAuth = this.#deps.auth.subscribe(() => {
      void this.#scheduleAuthSync();
    });
    if (this.#deps.auth.onBeforeSignOut) {
      this.#unsubSignOut = this.#deps.auth.onBeforeSignOut(async () => {
        const currentOwner = this.#lastOwner ?? this.owner;
        await this.#teardownConnection();
        if (currentOwner !== null) {
          await resultOf(
            this.#deps.store.clearActiveForSignOut({
              owner: currentOwner,
              now: this.#now(),
              preserveRecovery: true
            })
          );
        }
        await resultOf(this.#deps.store.setOwner(null));
      });
    }
    const onOnline = () => {
      this.#clearBackoff();
      void this.#scheduleAuthSync();
      void this.#requestDrain();
    };
    const onOffline = () => {
      if (this.active) this.status = 'offline';
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      this.#clearBackoff();
      void this.#requestDrain();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisible);
    }
    void this.#scheduleAuthSync();
    return () => {
      this.#connected = false;
      this.#unsubStore?.();
      this.#unsubStore = null;
      this.#unsubAuth?.();
      this.#unsubAuth = null;
      this.#unsubSignOut?.();
      this.#unsubSignOut = null;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible);
      }
      void this.#teardownConnection();
    };
  }

  captureInviteFromLocation(): PendingJoin | null {
    this.pendingJoin = capturePendingJoin({ now: this.#now });
    return this.pendingJoin;
  }

  setPendingJoin(rawCode: string): PendingJoin | null {
    const saved = savePendingJoin(rawCode, { now: this.#now });
    if (saved) this.pendingJoin = saved;
    return saved;
  }

  clearPendingJoin(): void {
    clearPendingJoin();
    this.pendingJoin = null;
  }

  watchCrew(): () => void {
    this.#crewWatchers += 1;
    if (this.#crewWatchers === 1) {
      void this.#syncCrewSubscription();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#crewWatchers = Math.max(0, this.#crewWatchers - 1);
      if (this.#crewWatchers === 0) {
        this.#unsubMembers?.();
        this.#unsubMembers = null;
      }
    };
  }

  async syncNow(): Promise<void> {
    this.#clearBackoff();
    await this.#scheduleAuthSync();
    await this.#requestDrain();
  }

  async enqueueSharedOp(
    op: SharedOp,
    opId = this.#uuid()
  ): Promise<Result.Result<string, 'not-active' | 'storage'>> {
    const owner = this.owner;
    const current = this.session;
    if (owner === null || current === null || current.endedAt !== null) {
      return Result.fail('not-active');
    }
    const saved = await resultOf(
      this.#deps.store.enqueueOp({
        owner,
        sessionId: current.sessionId,
        membershipGen: current.membershipGen,
        opId,
        op,
        createdAt: this.#now()
      })
    );
    if (Result.isFailure(saved)) {
      return Result.fail(
        saved.failure._tag === 'SharedSessionEnded' ? 'not-active' : 'storage'
      );
    }
    this.#syncFromStore(saved.success);
    if (this.#deps.auth.verified && this.#deps.auth.userId === owner) {
      void this.#requestDrain();
    }
    return Result.succeed(opId);
  }

  async createSession(options?: {
    readonly initialTrip?: Trip;
    readonly initialRoster?: readonly InitialRosterEntry[];
    readonly displayName?: string;
  }): Promise<CreateSharedOutcome> {
    await this.#authQueue;
    const userId = this.#deps.auth.userId;
    if (!this.#deps.auth.verified || userId === null) {
      return { kind: 'unauthenticated' };
    }
    await this.#configureAuth(userId);
    const opId = this.#uuid();
    const sessionId = this.#uuid();
    const sourceSoloTripId = options?.initialTrip?.id ?? null;
    const sourceDropIds =
      options?.initialTrip?.drops.map((drop) => drop.id) ?? [];
    const intent = {
      kind: 'promote',
      owner: userId,
      opId,
      sessionId,
      sourceSoloTripId,
      sourceDropIds,
      createdAt: this.#now()
    } as const;
    this.#promoting = true;
    await resultOf(
      this.#deps.store.setPendingTransition({ ...intent, sending: true })
    );

    const created = await resultOf(
      this.#deps.transport.createSession({
        opId,
        sessionId,
        initialTrip: options?.initialTrip,
        initialRoster: options?.initialRoster,
        displayName: options?.displayName
      })
    );
    this.#promoting = false;
    if (Result.isFailure(created)) {
      await resultOf(
        this.#deps.store.setPendingTransition({ ...intent, sending: false })
      );
      return created.failure.reason === 'offline'
        ? { kind: 'offline' }
        : { kind: 'error' };
    }
    const res = created.success;
    if (res.kind !== 'ok') {
      await resultOf(this.#deps.store.setPendingTransition(null));
      if (res.kind === 'already-in-session') {
        return { kind: 'already-in-session', sessionId: res.sessionId };
      }
      if (res.kind === 'invalid') {
        return { kind: 'invalid', reason: res.reason };
      }
      if (res.kind === 'unauthenticated') return { kind: 'unauthenticated' };
      return { kind: 'error' };
    }

    const installed = await this.#installFromCreateSnapshot(
      userId,
      res.snapshot,
      sourceSoloTripId,
      sourceDropIds
    );
    if (!installed) return { kind: 'error' };
    if (sourceSoloTripId !== null) this.#deps.onSoloSyncNeeded?.();
    await this.#attachLiveSession(userId, sessionId);
    return { kind: 'ok', sessionId };
  }

  async previewInvite(rawCode: string): Promise<PreviewSharedOutcome> {
    await this.#authQueue;
    const userId = this.#deps.auth.userId;
    if (!this.#deps.auth.verified || userId === null) {
      return { kind: 'unauthenticated' };
    }
    const code = extractInviteCode(rawCode);
    if (code === null) return { kind: 'not-found' };
    await this.#configureAuth(userId);
    const preview = await resultOf(this.#deps.transport.previewInvite(code));
    if (Result.isFailure(preview)) {
      return preview.failure.reason === 'offline'
        ? { kind: 'offline' }
        : { kind: 'error' };
    }
    if (preview.success.kind === 'ok' && preview.success.alreadyMember) {
      this.clearPendingJoin();
      if (this.session?.sessionId !== preview.success.sessionId) {
        await this.#restoreSessionFromServer(userId, preview.success.sessionId);
      }
    }
    return preview.success;
  }

  async joinSession(args: {
    readonly code: string;
    readonly displayName?: string;
    readonly endSoloTripId?: string | null;
    readonly replaceSessionId?: string | null;
  }): Promise<JoinSharedOutcome> {
    await this.#authQueue;
    const userId = this.#deps.auth.userId;
    if (!this.#deps.auth.verified || userId === null) {
      return { kind: 'unauthenticated' };
    }
    const code = extractInviteCode(args.code);
    if (code === null) return { kind: 'not-found' };
    await this.#configureAuth(userId);

    const joined = await resultOf(
      this.#deps.transport.joinSession({
        code,
        displayName: args.displayName,
        ...(args.replaceSessionId
          ? { replaceSessionId: args.replaceSessionId }
          : {})
      })
    );
    if (Result.isFailure(joined)) {
      return joined.failure.reason === 'offline'
        ? { kind: 'offline' }
        : { kind: 'error' };
    }
    const res = joined.success;
    if (res.kind !== 'ok') {
      if (
        (res.kind === 'removed' ||
          res.kind === 'ended' ||
          res.kind === 'expired' ||
          res.kind === 'full' ||
          res.kind === 'not-found') &&
        this.pendingJoin?.code === code
      ) {
        this.clearPendingJoin();
      }
      return res;
    }

    if (args.replaceSessionId && args.replaceSessionId !== res.sessionId) {
      await this.#detachSession();
      const replaced = await resultOf(
        this.#deps.store.finalizeSession({
          owner: userId,
          sessionId: args.replaceSessionId,
          reason: 'left',
          endedAt: this.#now()
        })
      );
      this.#deps.onSoloSyncNeeded?.();
      if (Result.isSuccess(replaced)) {
        const unsentCount = replaced.success.state.recovery.filter(
          (entry) =>
            entry.owner === userId && entry.sessionId === args.replaceSessionId
        ).length;
        this.#deps.onRemoteEvent?.({
          kind: 'finalized',
          sessionId: args.replaceSessionId,
          reason: 'left',
          archivedTripId: replaced.success.archivedTripId,
          unsentCount,
          remote: false
        });
      }
    }

    const pendingState = await resultOf(
      this.#deps.store.setPendingTransition({
        kind: 'join',
        owner: userId,
        sessionId: res.sessionId,
        endSoloTripId: args.endSoloTripId ?? null,
        replaceSessionId: args.replaceSessionId ?? null,
        createdAt: this.#now()
      })
    );

    const snap = await resultOf(
      fetchFullSnapshot(this.#deps.transport, res.sessionId)
    );
    if (Result.isFailure(snap)) {
      return snap.failure.reason === 'offline'
        ? { kind: 'offline' }
        : { kind: 'error' };
    }
    if (snap.success.kind !== 'ok') {
      await resultOf(this.#deps.store.setPendingTransition(null));
      return { kind: 'error' };
    }

    const installed = await resultOf(
      this.#deps.store.installSnapshot({
        owner: userId,
        session: metaFromSnapshot(snap.success.session, 1),
        confirmed: snap.success.confirmed,
        endSoloTripId: args.endSoloTripId ?? null,
        endSoloAt: this.#now(),
        clearPendingTransition: true,
        now: this.#now()
      })
    );
    if (Result.isFailure(installed)) return { kind: 'error' };
    this.#syncFromStore(installed.success);
    this.clearPendingJoin();
    const beforeArchives = Result.isSuccess(pendingState)
      ? ownedArchiveCount(pendingState.success, userId)
      : 0;
    const afterArchives = ownedArchiveCount(installed.success, userId);
    if (args.endSoloTripId || afterArchives < beforeArchives) {
      this.#deps.onSoloSyncNeeded?.();
    }
    const installedEndedAt =
      installed.success.confirmed?.endedAt ??
      installed.success.session?.endedAt ??
      null;
    if (installedEndedAt !== null) {
      await this.#finalizeAndDetach(
        userId,
        res.sessionId,
        'ended',
        installedEndedAt,
        true
      );
      return { kind: 'ended' };
    }
    await this.#attachLiveSession(userId, res.sessionId);
    return {
      kind: 'ok',
      sessionId: res.sessionId,
      alreadyMember: res.alreadyMember
    };
  }

  async endSession(): Promise<EndSharedOutcome> {
    const userId = this.#deps.auth.userId;
    const current = this.session;
    if (!this.#deps.auth.verified || userId === null || current === null) {
      return { kind: 'not-active' };
    }
    if (current.role !== 'host') return { kind: 'forbidden' };
    const opId = this.#uuid();
    const endedAt = this.#now();
    const res = await resultOf(
      this.#deps.transport.endSession({
        sessionId: current.sessionId,
        opId,
        endedAt
      })
    );
    if (Result.isFailure(res)) {
      return res.failure.reason === 'offline'
        ? { kind: 'offline' }
        : { kind: 'error' };
    }
    if (res.success.kind === 'forbidden') return { kind: 'forbidden' };
    if (res.success.kind !== 'ok') return { kind: 'error' };

    const ending = await this.#finishEnded({
      userId,
      sessionId: current.sessionId,
      endedAt: res.success.endedAt,
      targetRev: res.success.rev,
      remote: false
    });
    if (ending.kind === 'finalized') {
      return { kind: 'ok', archivedTripId: ending.archivedTripId };
    }
    if (ending.kind === 'stopped') return { kind: 'ok', archivedTripId: null };
    return ending.failure.reason === 'offline'
      ? { kind: 'offline' }
      : { kind: 'error' };
  }

  async leaveSession(): Promise<LeaveSharedOutcome> {
    const userId = this.#deps.auth.userId;
    const current = this.session;
    if (!this.#deps.auth.verified || userId === null || current === null) {
      return { kind: 'not-active' };
    }
    if (current.role === 'host') return { kind: 'forbidden' };
    const res = await resultOf(
      this.#deps.transport.leaveSession(current.sessionId)
    );
    if (Result.isFailure(res)) {
      return res.failure.reason === 'offline'
        ? { kind: 'offline' }
        : { kind: 'error' };
    }
    if (res.success.kind === 'forbidden') return { kind: 'forbidden' };
    if (res.success.kind !== 'ok' && res.success.kind !== 'removed') {
      return { kind: 'error' };
    }
    const reason = res.success.kind === 'removed' ? 'removed' : 'left';
    const archivedTripId = await this.#finalizeAndDetach(
      userId,
      current.sessionId,
      reason,
      this.#now(),
      false
    );
    return { kind: 'ok', archivedTripId };
  }

  async removeMember(
    targetUserId: string
  ): Promise<InviteUpdateResponse | { readonly kind: 'offline' | 'error' }> {
    const userId = this.#deps.auth.userId;
    const current = this.session;
    if (!this.#deps.auth.verified || userId === null || current === null) {
      return { kind: 'not-found' };
    }
    const res = await resultOf(
      this.#deps.transport.removeMember({
        sessionId: current.sessionId,
        targetUserId
      })
    );
    if (Result.isFailure(res)) {
      return res.failure.reason === 'offline'
        ? { kind: 'offline' }
        : { kind: 'error' };
    }
    if (res.success.kind === 'ok') {
      await resultOf(
        this.#deps.store.updateHeadMeta({
          owner: userId,
          sessionId: current.sessionId,
          patch: {
            inviteCode: res.success.inviteCode,
            inviteExpiresAt: res.success.inviteExpiresAt
          }
        })
      );
    }
    return res.success;
  }

  async rotateInvite(): Promise<
    InviteUpdateResponse | { readonly kind: 'offline' | 'error' }
  > {
    const userId = this.#deps.auth.userId;
    const current = this.session;
    if (!this.#deps.auth.verified || userId === null || current === null) {
      return { kind: 'not-found' };
    }
    const res = await resultOf(
      this.#deps.transport.rotateInvite(current.sessionId)
    );
    if (Result.isFailure(res)) {
      return res.failure.reason === 'offline'
        ? { kind: 'offline' }
        : { kind: 'error' };
    }
    if (res.success.kind === 'ok') {
      await resultOf(
        this.#deps.store.updateHeadMeta({
          owner: userId,
          sessionId: current.sessionId,
          patch: {
            inviteCode: res.success.inviteCode,
            inviteExpiresAt: res.success.inviteExpiresAt
          }
        })
      );
    }
    return res.success;
  }

  async updateDisplayName(
    displayName: string
  ): Promise<
    UpdateDisplayNameResponse | { readonly kind: 'offline' | 'error' }
  > {
    const userId = this.#deps.auth.userId;
    const current = this.session;
    if (!this.#deps.auth.verified || userId === null || current === null) {
      return { kind: 'not-found' };
    }
    const res = await resultOf(
      this.#deps.transport.updateDisplayName({
        sessionId: current.sessionId,
        displayName
      })
    );
    if (Result.isFailure(res)) {
      return res.failure.reason === 'offline'
        ? { kind: 'offline' }
        : { kind: 'error' };
    }
    if (res.success.kind === 'ok') {
      await resultOf(
        this.#deps.store.updateHeadMeta({
          owner: userId,
          sessionId: current.sessionId,
          patch: { displayName: res.success.displayName }
        })
      );
    }
    return res.success;
  }

  async resolveConflictKeepLatest(conflictId: string): Promise<void> {
    const owner = this.owner;
    if (owner === null) return;
    const updated = await resultOf(
      this.#deps.store.dismissConflict(owner, conflictId)
    );
    if (Result.isSuccess(updated)) this.#syncFromStore(updated.success);
  }

  async resolveConflictReapply(
    conflictId: string
  ): Promise<ReapplyConflictOutcome> {
    const owner = this.owner;
    if (owner === null) return { kind: 'not-found' };
    const loaded = await resultOf(this.#deps.store.read());
    if (Result.isFailure(loaded)) return { kind: 'error' };
    const state = loaded.success;
    const conflict = state.conflicts.find(
      (item) => item.owner === owner && item.id === conflictId
    );
    if (!conflict) return { kind: 'not-found' };
    if (
      state.session === null ||
      state.session.sessionId !== conflict.sessionId ||
      state.session.endedAt !== null ||
      state.confirmed === null
    ) {
      return { kind: 'error' };
    }

    const neededRev = Math.max(
      conflict.serverDrop?.rev ?? 0,
      conflict.serverGear?.rev ?? 0
    );
    if (
      state.confirmed.rev < neededRev &&
      this.#deps.auth.verified &&
      this.#deps.auth.userId === owner
    ) {
      await this.#catchUpOps(owner, conflict.sessionId);
    }

    const refreshed = await resultOf(this.#deps.store.read());
    if (Result.isFailure(refreshed)) return { kind: 'error' };
    const confirmed = refreshed.success.confirmed;
    if (confirmed === null) return { kind: 'error' };
    const nextOp = this.#buildReapplyOp(conflict, confirmed);
    if (nextOp === 'deleted') {
      await this.resolveConflictKeepLatest(conflictId);
      return { kind: 'deleted' };
    }
    if (nextOp === null) return { kind: 'error' };

    const opId = this.#uuid();
    const enqueued = await this.enqueueSharedOp(nextOp, opId);
    if (Result.isFailure(enqueued)) return { kind: 'error' };
    await this.resolveConflictKeepLatest(conflictId);
    return { kind: 'ok', opId };
  }

  async dismissRecovery(recoveryId?: string): Promise<void> {
    const owner = this.owner;
    if (owner === null) return;
    const updated = await resultOf(
      this.#deps.store.dismissRecovery(owner, recoveryId)
    );
    if (Result.isSuccess(updated)) this.#syncFromStore(updated.success);
  }

  async signOut(options?: {
    readonly force?: boolean;
  }): Promise<SignOutSharedOutcome> {
    if (!options?.force && this.pendingCount > 0) {
      return { kind: 'unsent-edits', pendingCount: this.pendingCount };
    }
    const currentOwner = this.owner ?? this.#lastOwner;
    await this.#teardownConnection();
    if (currentOwner !== null) {
      await resultOf(
        this.#deps.store.clearActiveForSignOut({
          owner: currentOwner,
          now: this.#now(),
          preserveRecovery: true
        })
      );
    }
    await resultOf(this.#deps.store.setOwner(null));
    this.#lastOwner = null;
    this.#lastVerifiedUserId = null;
    this.session = null;
    this.confirmed = null;
    this.replayed = null;
    this.members = [];
    this.conflicts = [];
    this.recovery = [];
    this.pendingCount = 0;
    this.status = 'idle';
    return { kind: 'ok' };
  }

  #buildReapplyOp(
    conflict: SharedConflict,
    confirmed: SharedConfirmedState
  ): SharedOp | 'deleted' | null {
    if (conflict.op.type === 'editDrop' && conflict.localPatch) {
      const serverDrop =
        confirmed.drops[conflict.op.dropId] ?? conflict.serverDrop;
      if (!serverDrop) return null;
      if (serverDrop.deleted) return 'deleted';
      const baseFieldRevs: Record<string, number> = {};
      for (const field of EDITABLE_FIELDS) {
        if (conflict.localPatch[field] !== undefined) {
          baseFieldRevs[field] = serverDrop.fieldRevs[field];
        }
      }
      const editOp: EditDropOp = {
        type: 'editDrop',
        dropId: conflict.op.dropId,
        patch: conflict.localPatch,
        baseFieldRevs
      };
      return editOp;
    }
    if (conflict.op.type === 'changeKind') {
      const drop = confirmed.drops[conflict.op.dropId] ?? conflict.serverDrop;
      if (!drop) return null;
      if (drop.deleted) return 'deleted';
      const gear = confirmed.gear[drop.gearId] ?? conflict.serverGear;
      if (!gear || gear.deleted) return 'deleted';
      return {
        type: 'changeKind',
        dropId: conflict.op.dropId,
        kind: conflict.op.kind,
        expectedKindRev: gear.kindRev
      };
    }
    return null;
  }

  #syncFromStore(state: SharedLocalState): void {
    const owner = this.owner;
    if (owner === null) {
      this.session = null;
      this.confirmed = null;
      this.replayed = null;
      this.conflicts = [];
      this.recovery = [];
      this.pendingCount = 0;
      return;
    }
    const ownActive =
      state.owner === owner &&
      state.session !== null &&
      state.session.endedAt === null;
    const activeSession = ownActive ? state.session : null;
    const activeConfirmed = ownActive ? state.confirmed : null;
    this.session = activeSession;
    this.confirmed = activeConfirmed;
    if (activeSession !== null && activeConfirmed !== null) {
      const activeOutbox = state.outbox.filter(
        (entry) =>
          entry.owner === owner && entry.sessionId === activeSession.sessionId
      );
      const runtime = getSharedRuntime();
      this.replayed = runtime
        ? runtime.replaySharedState(activeConfirmed, activeOutbox)
        : activeConfirmed;
      this.pendingCount = activeOutbox.filter(
        (entry) => entry.supersededAtRev === undefined
      ).length;
    } else {
      this.replayed = null;
      this.pendingCount = 0;
    }
    this.conflicts = state.conflicts.filter((item) => item.owner === owner);
    this.recovery = state.recovery.filter((item) => item.owner === owner);
  }

  #scheduleAuthSync(): Promise<void> {
    this.#authQueue = this.#authQueue
      .then(() => this.#handleAuthChange())
      .catch(() => undefined);
    return this.#authQueue;
  }

  async #handleAuthChange(): Promise<void> {
    const nextOwner = this.owner;
    const verifiedUserId = this.#deps.auth.verified
      ? this.#deps.auth.userId
      : null;

    if (this.#lastOwner !== nextOwner) {
      const hadOwner = this.#lastOwner !== null;
      this.#lastOwner = nextOwner;
      this.#lastVerifiedUserId = null;
      if (hadOwner) await this.#teardownConnection();
      await resultOf(this.#deps.store.setOwner(nextOwner));
    }

    const loaded = await resultOf(this.#deps.store.read());
    if (Result.isSuccess(loaded)) {
      this.#syncFromStore(loaded.success);
      await this.#releaseStalePromotion(loaded.success, nextOwner);
    }

    if (nextOwner === null) {
      this.status = 'idle';
      this.members = [];
      return;
    }

    if (verifiedUserId === null) {
      this.status = this.active ? 'offline' : 'idle';
      return;
    }

    if (this.#lastVerifiedUserId !== verifiedUserId) {
      this.#lastVerifiedUserId = verifiedUserId;
      await this.#configureAuth(verifiedUserId);
      await this.#reconcileOnOnline(verifiedUserId);
    }
  }

  async #releaseStalePromotion(
    state: SharedLocalState,
    owner: string | null
  ): Promise<void> {
    const intent = state.pendingTransition;
    if (
      this.#promoting ||
      owner === null ||
      intent?.kind !== 'promote' ||
      intent.owner !== owner ||
      intent.sending !== true
    ) {
      return;
    }
    await resultOf(
      this.#deps.store.setPendingTransition({ ...intent, sending: false })
    );
  }

  async #configureAuth(userId: string): Promise<void> {
    const authGen = this.#authGen;
    await resultOf(
      this.#deps.transport.setAuth(async () => {
        if (
          this.#authGen !== authGen ||
          !this.#deps.auth.verified ||
          this.#deps.auth.userId !== userId
        ) {
          return null;
        }
        const tok = await resultOf(this.#deps.auth.getToken(userId));
        return Result.isSuccess(tok) ? tok.success : null;
      })
    );
    if (!this.#unsubConn) {
      const sub = await resultOf(
        this.#deps.transport.subscribeConnectionState((conn) => {
          const reconnected =
            !this.#wasWsConnected && conn.isWebSocketConnected;
          this.#wasWsConnected = conn.isWebSocketConnected;
          if (reconnected) {
            this.#clearBackoff();
            void this.#requestDrain();
          } else if (!conn.isWebSocketConnected && this.active) {
            this.status =
              typeof navigator !== 'undefined' && !navigator.onLine
                ? 'offline'
                : 'reconnecting';
          }
        })
      );
      if (Result.isSuccess(sub)) this.#unsubConn = sub.success;
    }
  }

  async #reconcileOnOnline(userId: string): Promise<void> {
    const loaded = await resultOf(this.#deps.store.read());
    if (Result.isFailure(loaded)) return;
    let state = loaded.success;

    if (state.pendingTransition?.owner === userId) {
      state = await this.#recoverPendingTransition(userId, state);
    }

    if (state.owner === userId && state.session !== null) {
      const endedAt = state.confirmed?.endedAt ?? state.session.endedAt;
      if (endedAt !== null) {
        const ended = await this.#finishEnded({
          userId,
          sessionId: state.session.sessionId,
          endedAt,
          targetRev: null,
          remote: true
        });
        if (ended.kind !== 'pending') {
          await this.#adoptServerSession(userId, state.session.sessionId);
        }
        return;
      }
      await this.#attachLiveSession(userId, state.session.sessionId);
      void this.#requestDrain();
      return;
    }

    await this.#adoptServerSession(userId);
  }

  async #adoptServerSession(
    userId: string,
    excludeSessionId?: string
  ): Promise<void> {
    if (!this.#deps.auth.verified || this.#deps.auth.userId !== userId) return;
    const activeRes = await resultOf(this.#deps.transport.listActiveSession());
    if (Result.isFailure(activeRes)) {
      if (activeRes.failure.reason === 'offline') this.status = 'offline';
      return;
    }
    if (
      activeRes.success.kind === 'ok' &&
      activeRes.success.sessionId !== null &&
      activeRes.success.sessionId !== excludeSessionId
    ) {
      await this.#restoreSessionFromServer(userId, activeRes.success.sessionId);
    }
  }

  async #exitRemoteSession(
    userId: string,
    sessionId: string,
    reason: 'expired' | 'removed' | 'left'
  ): Promise<void> {
    await this.#finalizeAndDetach(userId, sessionId, reason, this.#now());
    if (reason === 'left') {
      await this.#adoptServerSession(userId, sessionId);
    }
  }

  async #recoverPendingTransition(
    userId: string,
    state: SharedLocalState
  ): Promise<SharedLocalState> {
    const intent = state.pendingTransition;
    if (!intent || intent.owner !== userId) return state;
    const activeRes = await resultOf(this.#deps.transport.listActiveSession());
    if (Result.isFailure(activeRes)) return state;

    if (
      activeRes.success.kind === 'ok' &&
      activeRes.success.sessionId === intent.sessionId
    ) {
      const snap = await resultOf(
        fetchFullSnapshot(this.#deps.transport, intent.sessionId)
      );
      if (Result.isSuccess(snap) && snap.success.kind === 'ok') {
        const installed = await resultOf(
          this.#deps.store.installSnapshot({
            owner: userId,
            session: metaFromSnapshot(snap.success.session, 1),
            confirmed: snap.success.confirmed,
            deleteSoloTripId:
              intent.kind === 'promote' ? intent.sourceSoloTripId : null,
            ...(intent.kind === 'promote' && intent.sourceDropIds
              ? { sourceDropIds: intent.sourceDropIds }
              : {}),
            endSoloTripId: intent.kind === 'join' ? intent.endSoloTripId : null,
            endSoloAt: intent.createdAt,
            clearPendingTransition: true,
            now: this.#now()
          })
        );
        if (Result.isSuccess(installed)) {
          this.#syncFromStore(installed.success);
          this.#deps.onSoloSyncNeeded?.();
          return installed.success;
        }
      }
      return state;
    }

    const cleared = await resultOf(this.#deps.store.setPendingTransition(null));
    return Result.isSuccess(cleared) ? cleared.success : state;
  }

  async #installFromCreateSnapshot(
    userId: string,
    firstPage: Extract<
      CreateSessionResponse,
      { readonly kind: 'ok' }
    >['snapshot'],
    deleteSoloTripId: string | null,
    sourceDropIds: readonly string[]
  ): Promise<boolean> {
    let confirmed: SharedConfirmedState;
    let session = firstPage.session;
    if (firstPage.hasMore) {
      const full = await resultOf(
        fetchFullSnapshot(this.#deps.transport, firstPage.session.sessionId)
      );
      if (Result.isFailure(full) || full.success.kind !== 'ok') return false;
      confirmed = full.success.confirmed;
      session = full.success.session;
    } else {
      const runtime = await loadSharedRuntime();
      confirmed = runtime.buildConfirmedState(
        firstPage.session,
        firstPage.gear,
        firstPage.drops
      );
    }
    const installed = await resultOf(
      this.#deps.store.installSnapshot({
        owner: userId,
        session: metaFromSnapshot(session, 1),
        confirmed,
        deleteSoloTripId,
        sourceDropIds,
        clearPendingTransition: true,
        now: this.#now()
      })
    );
    if (Result.isFailure(installed)) return false;
    this.#syncFromStore(installed.success);
    return true;
  }

  async #restoreSessionFromServer(
    userId: string,
    sessionId: string
  ): Promise<CatchUpOutcome> {
    const snap = await resultOf(
      fetchFullSnapshot(this.#deps.transport, sessionId)
    );
    if (Result.isFailure(snap))
      return { kind: 'failed', failure: snap.failure };
    const page = snap.success;
    if (
      page.kind === 'expired' ||
      page.kind === 'removed' ||
      page.kind === 'left'
    ) {
      await this.#exitRemoteSession(userId, sessionId, page.kind);
      return STOPPED;
    }
    if (page.kind !== 'ok') {
      return { kind: 'failed', failure: syncFailed('failed') };
    }
    if (page.session.endedAt !== null) {
      await resultOf(
        this.#deps.store.finalizeSession({
          owner: userId,
          sessionId,
          reason: 'ended',
          endedAt: page.session.endedAt,
          confirmed: page.confirmed
        })
      );
      this.#deps.onSoloSyncNeeded?.();
      return STOPPED;
    }
    const installed = await resultOf(
      this.#deps.store.installSnapshot({
        owner: userId,
        session: metaFromSnapshot(page.session, 1),
        confirmed: page.confirmed,
        clearPendingTransition: true,
        now: this.#now()
      })
    );
    if (Result.isFailure(installed)) {
      return { kind: 'failed', failure: syncFailed('failed') };
    }
    this.#syncFromStore(installed.success);
    await this.#attachLiveSession(userId, sessionId);
    const adopted =
      installed.success.session?.sessionId === sessionId &&
      installed.success.session.membershipGen === page.session.membershipGen &&
      installed.success.confirmed?.rev === page.confirmed.rev;
    return { kind: 'ok', advanced: adopted };
  }

  async #attachLiveSession(userId: string, sessionId: string): Promise<void> {
    if (this.#attachedSessionId === sessionId && this.#unsubHead !== null) {
      return;
    }
    await this.#detachSession();
    const gen = this.#sessionGen;
    this.#attachedSessionId = sessionId;
    this.status = 'connecting';
    const sub = await resultOf(
      this.#deps.transport.watchHead(
        sessionId,
        (head) => {
          if (this.#sessionGen !== gen) return;
          this.#headQueue = this.#headQueue
            .then(() => this.#processHead(gen, userId, sessionId, head))
            .catch(() => undefined);
        },
        (err) => {
          if (this.#sessionGen !== gen) return;
          this.status = err.reason === 'offline' ? 'offline' : 'reconnecting';
        }
      )
    );
    if (this.#sessionGen !== gen) {
      if (Result.isSuccess(sub)) sub.success();
      return;
    }
    if (Result.isFailure(sub)) {
      this.status =
        sub.failure.reason === 'offline' ? 'offline' : 'reconnecting';
      return;
    }
    this.#unsubHead = sub.success;
    await this.#syncCrewSubscription();
    void this.#requestDrain();
  }

  async #syncCrewSubscription(): Promise<void> {
    this.#unsubMembers?.();
    this.#unsubMembers = null;
    if (
      this.#crewWatchers === 0 ||
      this.#attachedSessionId === null ||
      !this.#deps.auth.verified
    ) {
      return;
    }
    const gen = this.#sessionGen;
    const sessionId = this.#attachedSessionId;
    const sub = await resultOf(
      this.#deps.transport.watchMembers(sessionId, (res) => {
        if (this.#sessionGen !== gen) return;
        if (res.kind === 'ok') this.members = res.members;
      })
    );
    if (this.#sessionGen !== gen || this.#crewWatchers === 0) {
      if (Result.isSuccess(sub)) sub.success();
      return;
    }
    if (Result.isSuccess(sub)) this.#unsubMembers = sub.success;
  }

  async #processHead(
    gen: number,
    userId: string,
    sessionId: string,
    head: SharedHead
  ): Promise<void> {
    if (this.#sessionGen !== gen) return;
    if (head.kind === 'removed') {
      await this.#exitRemoteSession(userId, sessionId, 'removed');
      return;
    }
    if (head.kind === 'left') {
      await this.#exitRemoteSession(userId, sessionId, 'left');
      return;
    }
    if (head.kind === 'not-found' || head.kind === 'expired') {
      await this.#exitRemoteSession(userId, sessionId, 'expired');
      return;
    }
    if (head.kind === 'unauthenticated') {
      this.status = 'error';
      return;
    }

    const headPatch = {
      memberRev: head.memberRev,
      rosterRev: head.rosterRev,
      endedAt: head.endedAt,
      memberCount: head.memberCount,
      role: head.role,
      membershipGen: head.membershipGen,
      inviteCode: head.inviteCode,
      inviteExpiresAt: head.inviteExpiresAt
    };

    const loaded = await resultOf(this.#deps.store.read());
    if (Result.isFailure(loaded) || this.#sessionGen !== gen) return;
    const local = loaded.success;
    if (
      local.owner !== userId ||
      local.session?.sessionId !== sessionId ||
      local.confirmed === null
    ) {
      return;
    }
    if (head.endedAt !== null) {
      await this.#finishEnded({
        userId,
        sessionId,
        endedAt: head.endedAt,
        targetRev: head.rev,
        remote: true
      });
      return;
    }

    const localRev = local.confirmed.rev;
    if (
      head.rev === localRev + 1 &&
      head.latestOp !== null &&
      head.latestOp.rev === head.rev
    ) {
      const applied = await resultOf(
        this.#deps.store.applyRemoteOps({
          owner: userId,
          sessionId,
          ops: [head.latestOp],
          head: headPatch
        })
      );
      if (
        Result.isSuccess(applied) &&
        this.owner === userId &&
        applied.success.remoteOps.length > 0 &&
        applied.success.state.confirmed !== null
      ) {
        this.remoteTick += 1;
        this.#deps.onRemoteEvent?.({
          kind: 'ops',
          ops: applied.success.remoteOps,
          confirmed: applied.success.state.confirmed
        });
      }
    } else if (head.rev > localRev) {
      await this.#catchUpOps(userId, sessionId, headPatch);
    } else {
      await resultOf(
        this.#deps.store.updateHeadMeta({
          owner: userId,
          sessionId,
          patch: headPatch
        })
      );
    }

    if (this.#sessionGen !== gen) return;
    this.status = 'live';
    const after = await resultOf(this.#deps.store.read());
    if (
      Result.isSuccess(after) &&
      hasUnsentForSession(after.success, userId, sessionId)
    ) {
      void this.#requestDrain();
    }
  }

  #catchUpOps(
    userId: string,
    sessionId: string,
    headPatch?: Parameters<SharedTripStore['applyRemoteOps']>[0]['head']
  ): Promise<CatchUpOutcome> {
    if (this.#pulling) {
      this.#pullAgain = true;
      return this.#pulling;
    }
    this.#pullAgain = true;
    const gen = this.#sessionGen;
    const run = this.#runCatchUpLoop(gen, userId, sessionId, headPatch).finally(
      () => {
        if (this.#pulling === run) this.#pulling = null;
      }
    );
    this.#pulling = run;
    return run;
  }

  async #pullPages(
    gen: number,
    userId: string,
    sessionId: string,
    startRev: number,
    headPatch?: Parameters<SharedTripStore['applyRemoteOps']>[0]['head']
  ): Promise<CatchUpOutcome> {
    let afterRev = startRev;
    for (let hasMore = true; hasMore && this.#sessionGen === gen;) {
      const pulled = await resultOf(
        this.#deps.transport.pullOps({
          sessionId,
          afterRev,
          limit: SHARED_LIMITS.maxPullOpsLimit
        })
      );
      if (Result.isFailure(pulled)) {
        return { kind: 'failed', failure: pulled.failure };
      }
      const page = pulled.success;
      if (
        page.kind === 'expired' ||
        page.kind === 'removed' ||
        page.kind === 'left'
      ) {
        await this.#exitRemoteSession(userId, sessionId, page.kind);
        return STOPPED;
      }
      if (page.kind !== 'ok') {
        return { kind: 'failed', failure: syncFailed('failed') };
      }
      if (page.ops.length === 0) break;
      const applied = await this.#applyPulledPage(
        userId,
        sessionId,
        page.ops,
        headPatch
      );
      if (applied.kind !== 'ok') return applied.outcome;
      afterRev = applied.rev ?? afterRev;
      hasMore = page.hasMore;
    }
    if (this.#sessionGen !== gen) return STOPPED;
    return { kind: 'ok', advanced: afterRev > startRev };
  }

  async #applyPulledPage(
    userId: string,
    sessionId: string,
    ops: readonly SharedRemoteOp[],
    headPatch?: Parameters<SharedTripStore['applyRemoteOps']>[0]['head']
  ): Promise<
    | { readonly kind: 'ok'; readonly rev: number | null }
    | { readonly kind: 'done'; readonly outcome: CatchUpOutcome }
  > {
    const applied = await resultOf(
      this.#deps.store.applyRemoteOps({
        owner: userId,
        sessionId,
        ops,
        head: headPatch
      })
    );
    if (Result.isFailure(applied)) {
      return {
        kind: 'done',
        outcome: { kind: 'failed', failure: syncFailed('failed') }
      };
    }
    const state = applied.success.state;
    if (
      this.owner === userId &&
      applied.success.remoteOps.length > 0 &&
      state.confirmed !== null
    ) {
      this.remoteTick += 1;
      this.#deps.onRemoteEvent?.({
        kind: 'ops',
        ops: applied.success.remoteOps,
        confirmed: state.confirmed
      });
    }
    if (applied.success.applied === 0 && applied.success.gap) {
      return {
        kind: 'done',
        outcome: await this.#restoreSessionFromServer(userId, sessionId)
      };
    }
    return { kind: 'ok', rev: state.confirmed?.rev ?? null };
  }

  async #runCatchUpLoop(
    gen: number,
    userId: string,
    sessionId: string,
    headPatch?: Parameters<SharedTripStore['applyRemoteOps']>[0]['head']
  ): Promise<CatchUpOutcome> {
    let advanced = false;
    while (this.#pullAgain && this.#sessionGen === gen) {
      this.#pullAgain = false;
      const loaded = await resultOf(this.#deps.store.read());
      if (
        Result.isFailure(loaded) ||
        loaded.success.owner !== userId ||
        loaded.success.session?.sessionId !== sessionId ||
        loaded.success.confirmed === null
      ) {
        return STOPPED;
      }
      const outcome = await this.#pullPages(
        gen,
        userId,
        sessionId,
        loaded.success.confirmed.rev,
        headPatch
      );
      if (outcome.kind !== 'ok') return outcome;
      advanced = advanced || outcome.advanced;
    }
    if (this.#sessionGen !== gen) return STOPPED;
    return advanced ? { kind: 'ok', advanced } : CAUGHT_UP;
  }

  async #finishEnded(ending: PendingEnd): Promise<EndingOutcome> {
    this.#pendingEnd = ending;
    const caught = await this.#catchUpOps(ending.userId, ending.sessionId);
    if (caught.kind === 'stopped') {
      if (this.#pendingEnd === ending) this.#pendingEnd = null;
      return { kind: 'stopped' };
    }
    const local = await resultOf(this.#deps.store.read());
    const localRev =
      Result.isSuccess(local) &&
      local.success.owner === ending.userId &&
      local.success.session?.sessionId === ending.sessionId
        ? (local.success.confirmed?.rev ?? null)
        : null;
    if (localRev === null) {
      if (this.#pendingEnd === ending) this.#pendingEnd = null;
      return { kind: 'stopped' };
    }
    if (
      caught.kind === 'failed' ||
      (ending.targetRev !== null && localRev < ending.targetRev)
    ) {
      const failure =
        caught.kind === 'failed' ? caught.failure : syncFailed('failed');
      this.#handleFlushError(failure);
      return { kind: 'pending', failure };
    }
    const resolvedEndedAt =
      Result.isSuccess(local) && local.success.confirmed?.endedAt !== null
        ? (local.success.confirmed?.endedAt ?? ending.endedAt)
        : ending.endedAt;
    const archivedTripId = await this.#finalizeAndDetach(
      ending.userId,
      ending.sessionId,
      'ended',
      resolvedEndedAt,
      ending.remote
    );
    return { kind: 'finalized', archivedTripId };
  }

  #requestDrain(): Promise<void> {
    if (!this.#deps.auth.verified || this.#deps.auth.userId === null) {
      return Promise.resolve();
    }
    this.#drainAgain = true;
    if (this.#draining) return this.#draining;
    const gen = this.#sessionGen;
    const running = this.#drainLoop(gen).finally(() => {
      if (this.#draining === running) this.#draining = null;
    });
    this.#draining = running;
    return running;
  }

  async #drainLoop(gen: number): Promise<void> {
    while (this.#drainAgain && this.#sessionGen === gen) {
      const wait = this.#notBefore - this.#now();
      if (wait > 0) {
        this.#scheduleRetry(wait);
        return;
      }
      this.#drainAgain = false;
      const userId = this.#deps.auth.userId;
      if (!this.#deps.auth.verified || userId === null) return;
      const ending = this.#pendingEnd;
      if (ending !== null && ending.userId === userId) {
        const ended = await this.#finishEnded(ending);
        if (ended.kind !== 'pending') {
          await this.#adoptServerSession(userId, ending.sessionId);
        }
        return;
      }

      const loaded = await resultOf(this.#deps.store.read());
      if (
        Result.isFailure(loaded) ||
        loaded.success.owner !== userId ||
        loaded.success.session === null ||
        loaded.success.confirmed === null
      ) {
        return;
      }
      const persistedEndedAt =
        loaded.success.confirmed.endedAt ?? loaded.success.session.endedAt;
      if (persistedEndedAt !== null) {
        const ended = await this.#finishEnded({
          userId,
          sessionId: loaded.success.session.sessionId,
          endedAt: persistedEndedAt,
          targetRev: null,
          remote: true
        });
        if (ended.kind !== 'pending') {
          await this.#adoptServerSession(
            userId,
            loaded.success.session.sessionId
          );
        }
        return;
      }
      const sessionId = loaded.success.session.sessionId;
      const locked = await this.#runLockedFlush(gen, userId, sessionId);
      if (locked.kind === 'lock-failed') {
        if (this.#sessionGen === gen) this.#scheduleRetry(250);
        return;
      }
      if (locked.kind === 'flush-failed') {
        if (this.#sessionGen === gen) {
          this.#handleFlushError(syncFailed('failed'));
        }
        return;
      }
      if (locked.shouldContinue && this.#sessionGen === gen) {
        this.#drainAgain = true;
      }
    }
  }

  #runLockedFlush(
    gen: number,
    userId: string,
    sessionId: string
  ): Promise<
    | { readonly kind: 'ok'; readonly shouldContinue: boolean }
    | { readonly kind: 'lock-failed' }
    | { readonly kind: 'flush-failed' }
  > {
    const lockName = `krab-shared-sync-${sessionId}`;
    let entered = false;
    const runFlush = () => {
      entered = true;
      return this.#flushUnderLock(gen, userId, sessionId).then(
        (shouldContinue) => ({ kind: 'ok' as const, shouldContinue }),
        () => ({ kind: 'flush-failed' as const })
      );
    };
    return Promise.resolve()
      .then(() => this.#requestLock(lockName, runFlush))
      .then(
        (outcome) => outcome,
        () =>
          entered
            ? { kind: 'flush-failed' as const }
            : { kind: 'lock-failed' as const }
      );
  }

  async #flushUnderLock(
    gen: number,
    userId: string,
    sessionId: string
  ): Promise<boolean> {
    if (this.#sessionGen !== gen) return false;
    const loaded = await resultOf(this.#deps.store.read());
    if (
      Result.isFailure(loaded) ||
      loaded.success.owner !== userId ||
      loaded.success.session === null ||
      loaded.success.session.sessionId !== sessionId ||
      loaded.success.session.endedAt !== null ||
      loaded.success.confirmed === null
    ) {
      return false;
    }

    const session = loaded.success.session;
    const confirmedRev = loaded.success.confirmed.rev;
    const { batch, blockedByAcked } = selectSendBatch(
      loaded.success.outbox,
      userId,
      sessionId
    );
    const batchGen = batch[0]?.membershipGen ?? session.membershipGen;
    if (batch.length > 0 && batchGen < session.membershipGen) {
      const quarantined = await resultOf(
        this.#deps.store.quarantineStaleOutbox({
          owner: userId,
          sessionId,
          membershipGen: session.membershipGen,
          now: this.#now()
        })
      );
      if (Result.isFailure(quarantined)) return false;
      this.#syncFromStore(quarantined.success);
      return true;
    }
    if (batch.length === 0) {
      if (!blockedByAcked) return false;
      const caught = await this.#catchUpOps(userId, sessionId);
      if (caught.kind === 'failed') {
        this.#handleFlushError(caught.failure);
        return false;
      }
      return caught.kind === 'ok' && caught.advanced;
    }

    this.inFlight = true;
    const sent = await resultOf(
      this.#deps.transport.applyOps({
        sessionId,
        membershipGen: batchGen,
        ops: batch.map(({ opId, op }) => ({ opId, op }))
      })
    ).finally(() => {
      this.inFlight = false;
    });

    if (this.#sessionGen !== gen) return false;
    if (Result.isFailure(sent)) {
      this.#handleFlushError(sent.failure);
      return false;
    }

    this.#failures = 0;
    this.#notBefore = 0;
    const res = sent.success;

    if (res.kind === 'removed' || res.kind === 'left') {
      await this.#exitRemoteSession(userId, sessionId, res.kind);
      return false;
    }
    if (res.kind === 'ended') {
      await this.#finishEnded({
        userId,
        sessionId,
        endedAt: this.#now(),
        targetRev: res.rev,
        remote: true
      });
      return false;
    }
    if (res.kind === 'stale-membership') {
      const restored = await this.#restoreSessionFromServer(userId, sessionId);
      if (restored.kind === 'failed') {
        this.#handleFlushError(restored.failure);
        return false;
      }
      return restored.kind === 'ok' && restored.advanced;
    }
    if (res.kind === 'unauthenticated') {
      this.status = 'error';
      return false;
    }
    if (res.kind !== 'ok') return false;

    const recorded = await resultOf(
      this.#deps.store.recordOpResults({
        owner: userId,
        sessionId,
        membershipGen: batchGen,
        results: res.results,
        now: this.#now()
      })
    );
    if (
      Result.isFailure(recorded) ||
      this.#sessionGen !== gen ||
      this.owner !== userId
    ) {
      return false;
    }

    for (const opId of recorded.success.changedOpIds) {
      this.#deps.onUndoChanged?.(opId);
    }
    if (recorded.success.newConflictCount > 0) {
      this.#deps.onRemoteEvent?.({
        kind: 'conflict',
        count: recorded.success.newConflictCount
      });
    }
    for (const item of res.results) {
      if (
        item.kind === 'ok' &&
        item.renumbered &&
        item.dropId !== undefined &&
        item.number !== undefined
      ) {
        this.#deps.onRenumbered?.({
          opId: item.opId,
          dropId: item.dropId,
          number: item.number
        });
      }
    }

    if (recorded.success.ended) {
      await this.#finishEnded({
        userId,
        sessionId,
        endedAt: this.#now(),
        targetRev: null,
        remote: true
      });
      return false;
    }

    const moreUnsent = hasUnsentForSession(
      recorded.success.state,
      userId,
      sessionId
    );
    const needCatchUp =
      recorded.success.needsPull ||
      res.rev > confirmedRev + 1 ||
      (moreUnsent && res.rev > confirmedRev);
    if (needCatchUp) {
      await this.#catchUpOps(userId, sessionId);
    }
    return moreUnsent;
  }

  #handleFlushError(failure: SyncFailed): void {
    const ceiling = Math.min(
      BACKOFF_MAX_MS,
      BACKOFF_BASE_MS * 2 ** this.#failures
    );
    const delay = Math.max(
      failure.retryAfterMs ?? 0,
      ceiling / 2 + (this.#random() * ceiling) / 2
    );
    this.#failures += 1;
    this.#notBefore = this.#now() + delay;
    this.status = failure.reason === 'offline' ? 'offline' : 'reconnecting';
    this.#scheduleRetry(delay);
  }

  #scheduleRetry(delay: number): void {
    this.#cancelRetry();
    this.#retryTimer = this.#timers.set(() => {
      this.#retryTimer = null;
      void this.#requestDrain();
    }, delay);
  }

  #cancelRetry(): void {
    if (this.#retryTimer !== null) {
      this.#timers.clear(this.#retryTimer);
      this.#retryTimer = null;
    }
  }

  #clearBackoff(): void {
    this.#notBefore = 0;
    this.#failures = 0;
    this.#cancelRetry();
  }

  async #finalizeAndDetach(
    userId: string,
    sessionId: string,
    reason: 'ended' | 'left' | 'removed' | 'expired',
    endedAt: number,
    remote = true
  ): Promise<string | null> {
    if (this.#pendingEnd?.sessionId === sessionId) this.#pendingEnd = null;
    await this.#detachSession();
    const before = await resultOf(this.#deps.store.read());
    const unsentCount = Result.isSuccess(before)
      ? before.success.outbox.filter(
          (entry) =>
            entry.owner === userId &&
            entry.sessionId === sessionId &&
            entry.ackedRev === undefined &&
            entry.supersededAtRev === undefined
        ).length
      : 0;
    const finalized = await resultOf(
      this.#deps.store.finalizeSession({
        owner: userId,
        sessionId,
        reason,
        endedAt
      })
    );
    if (Result.isFailure(finalized)) return null;
    if (this.owner !== userId) return finalized.success.archivedTripId;
    this.#syncFromStore(finalized.success.state);
    this.members = [];
    this.status = 'idle';
    const beforeArchives = Result.isSuccess(before)
      ? ownedArchiveCount(before.success, userId)
      : 0;
    const afterArchives = ownedArchiveCount(finalized.success.state, userId);
    if (
      finalized.success.archivedTripId !== null ||
      afterArchives < beforeArchives
    ) {
      this.#deps.onSoloSyncNeeded?.();
    }
    this.#deps.onRemoteEvent?.({
      kind: 'finalized',
      sessionId,
      reason,
      remote,
      archivedTripId: finalized.success.archivedTripId,
      unsentCount
    });
    return finalized.success.archivedTripId;
  }

  async #detachSession(): Promise<void> {
    this.#sessionGen += 1;
    this.#attachedSessionId = null;
    this.#unsubHead?.();
    this.#unsubHead = null;
    this.#unsubMembers?.();
    this.#unsubMembers = null;
    this.#cancelRetry();
    this.#drainAgain = false;
    this.#pullAgain = false;
    await Promise.resolve();
  }

  async #teardownConnection(): Promise<void> {
    this.#authGen += 1;
    this.#pendingEnd = null;
    await this.#detachSession();
    this.#unsubConn?.();
    this.#unsubConn = null;
    this.#wasWsConnected = false;
    await Effect.runPromise(this.#deps.transport.close());
  }
}

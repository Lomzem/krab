import { Effect, Result } from 'effect';
import { SharedSessionEnded } from './failures';
import { gearName } from './rules';
import {
  archiveTripIdFor,
  isGuestArchiveTripId,
  isGuestOwner,
  isProvisionalArchiveFor,
  sharedProvisionalArchiveTripId,
  type GuestCredential,
  type GuestStorageState,
  type GuestSummary,
  type PendingGuestRevocation,
  type PreparedGuestJoin
} from './shared-projection';
import {
  applySharedOp,
  entityKeysOf,
  replaySharedState,
  stripSharedArchiveTrip
} from './shared-reducer';
import {
  EDITABLE_FIELDS,
  type EditDropBaseRevs,
  type EditDropPatch,
  type SharedConflict,
  type SharedConfirmedState,
  type SharedDropRecord,
  type SharedEditableField,
  type SharedGearRecord,
  type SharedLocalState,
  type SharedOp,
  type SharedOpResult,
  type SharedOutboxOp,
  type SharedRecoveryItem,
  type SharedRecoveryReason,
  type SharedRemoteOp,
  type SharedSessionMeta,
  type SharedTransitionIntent
} from './shared-types';
import {
  queue,
  type StorageFailed,
  type SyncState,
  type TripStorage
} from './storage';
import type { Trip } from './types';

export type SharedHeadPatch = Partial<
  Pick<
    SharedSessionMeta,
    | 'memberRev'
    | 'rosterRev'
    | 'endedAt'
    | 'memberCount'
    | 'role'
    | 'membershipGen'
    | 'inviteCode'
    | 'inviteExpiresAt'
    | 'displayName'
  >
>;

export type InstallSnapshotParams = {
  readonly owner: string;
  readonly session: SharedSessionMeta;
  readonly confirmed: SharedConfirmedState;
  readonly deleteSoloTripId?: string | null;
  readonly endSoloTripId?: string | null;
  readonly endSoloAt?: number;
  readonly clearPendingTransition?: boolean;
  readonly sourceDropIds?: readonly string[];
  readonly now?: number;
};

export type EnqueueSharedOpParams = {
  readonly owner: string;
  readonly sessionId: string;
  readonly membershipGen: number;
  readonly opId: string;
  readonly op: SharedOp;
  readonly createdAt: number;
};

export type ApplyRemoteOpsParams = {
  readonly owner: string;
  readonly sessionId: string;
  readonly ops: readonly SharedRemoteOp[];
  readonly head?: SharedHeadPatch;
};

export type RecordOpResultsParams = {
  readonly owner: string;
  readonly sessionId: string;
  readonly membershipGen: number;
  readonly results: readonly SharedOpResult[];
  readonly now: number;
};

export type FinalizeSessionParams = {
  readonly owner: string;
  readonly sessionId: string;
  readonly reason: SharedRecoveryReason;
  readonly endedAt: number;
  readonly confirmed?: SharedConfirmedState;
  readonly archive?: boolean;
  readonly membershipGen?: number;
};

export type CommitGuestJoinParams = {
  readonly credential: GuestCredential;
  readonly session: SharedSessionMeta;
  readonly confirmed: SharedConfirmedState;
  readonly endSoloTripId?: string | null;
  readonly endSoloAt?: number;
  readonly now?: number;
};

export type PrepareGuestJoinOutcome =
  | { readonly kind: 'ok'; readonly guest: GuestStorageState }
  | {
      readonly kind: 'blocked';
      readonly reason: 'account-owned' | 'foreign-session';
    };

export type CommitGuestJoinOutcome =
  | {
      readonly kind: 'ok';
      readonly shared: SharedLocalState;
      readonly guest: GuestStorageState;
      readonly displacedSessionId: string | null;
      readonly displacedArchivedTripId: string | null;
      readonly displacedUnsentCount: number;
    }
  | {
      readonly kind: 'aborted';
      readonly shared: SharedLocalState;
      readonly guest: GuestStorageState;
    };

export type DisplaceGuestOutcome = {
  readonly shared: SharedLocalState;
  readonly guest: GuestStorageState;
  readonly archivedTripId: string | null;
  readonly displacedGuestId: string | null;
  readonly displacedSessionId: string | null;
};

export type SharedTripStore = {
  read: () => Effect.Effect<SharedLocalState, StorageFailed>;
  subscribe: (listener: (state: SharedLocalState) => void) => () => void;
  readGuest: () => Effect.Effect<GuestStorageState, StorageFailed>;
  peekGuestSummary: () => Effect.Effect<GuestSummary, StorageFailed>;
  subscribeGuest: (listener: (state: GuestStorageState) => void) => () => void;
  setOwner: (owner: string | null) => Effect.Effect<void, StorageFailed>;
  setPendingTransition: (
    intent: SharedTransitionIntent | null
  ) => Effect.Effect<SharedLocalState, StorageFailed>;
  installSnapshot: (
    params: InstallSnapshotParams
  ) => Effect.Effect<SharedLocalState, StorageFailed>;
  prepareGuestJoin: (
    params: PreparedGuestJoin
  ) => Effect.Effect<PrepareGuestJoinOutcome, StorageFailed>;
  commitGuestJoin: (
    params: CommitGuestJoinParams
  ) => Effect.Effect<CommitGuestJoinOutcome, StorageFailed>;
  clearPreparedGuestJoin: (params?: {
    readonly joinOpId?: string;
    readonly enqueueRevocation?: boolean;
  }) => Effect.Effect<GuestStorageState, StorageFailed>;
  enqueuePendingRevocations: (
    entries: readonly PendingGuestRevocation[]
  ) => Effect.Effect<GuestStorageState, StorageFailed>;
  settlePendingRevocation: (params: {
    readonly guestId: string;
    readonly sessionId: string;
    readonly token: string;
  }) => Effect.Effect<GuestStorageState, StorageFailed>;
  displaceGuestForSignIn: (params: {
    readonly userId: string;
    readonly now: number;
  }) => Effect.Effect<DisplaceGuestOutcome, StorageFailed>;
  enqueueOp: (
    params: EnqueueSharedOpParams
  ) => Effect.Effect<SharedLocalState, SharedSessionEnded | StorageFailed>;
  applyRemoteOps: (params: ApplyRemoteOpsParams) => Effect.Effect<
    {
      readonly state: SharedLocalState;
      readonly applied: number;
      readonly gap: boolean;
      readonly remoteOps: readonly SharedRemoteOp[];
    },
    StorageFailed
  >;
  updateHeadMeta: (params: {
    readonly owner: string;
    readonly sessionId: string;
    readonly patch: SharedHeadPatch;
  }) => Effect.Effect<SharedLocalState, StorageFailed>;
  recordOpResults: (params: RecordOpResultsParams) => Effect.Effect<
    {
      readonly state: SharedLocalState;
      readonly needsPull: boolean;
      readonly changedOpIds: readonly string[];
      readonly newConflictCount: number;
      readonly ended: boolean;
    },
    StorageFailed
  >;
  finalizeSession: (params: FinalizeSessionParams) => Effect.Effect<
    {
      readonly state: SharedLocalState;
      readonly archivedTripId: string | null;
    },
    StorageFailed
  >;
  quarantineStaleOutbox: (params: {
    readonly owner: string;
    readonly sessionId: string;
    readonly membershipGen: number;
    readonly now: number;
  }) => Effect.Effect<SharedLocalState, StorageFailed>;
  dismissConflict: (
    owner: string,
    conflictId: string
  ) => Effect.Effect<SharedLocalState, StorageFailed>;
  dismissRecovery: (
    owner: string,
    recoveryId?: string
  ) => Effect.Effect<SharedLocalState, StorageFailed>;
  dismissGuestRecovery: (
    recoveryId?: string
  ) => Effect.Effect<SharedLocalState, StorageFailed>;
  clearActiveForSignOut: (params: {
    readonly owner: string;
    readonly now: number;
    readonly preserveRecovery: boolean;
  }) => Effect.Effect<SharedLocalState, StorageFailed>;
};

const withOwnerList = (
  record: Readonly<Record<string, readonly string[]>>,
  owner: string,
  value: string
): Readonly<Record<string, readonly string[]>> => {
  const existing = record[owner] ?? [];
  if (existing.includes(value)) return record;
  return { ...record, [owner]: [...existing, value] };
};

const withoutOwnerValue = (
  record: Readonly<Record<string, readonly string[]>>,
  owner: string,
  value: string
): Readonly<Record<string, readonly string[]>> => {
  if (!Object.hasOwn(record, owner)) return record;
  const existing = record[owner];
  if (!existing.includes(value)) return record;
  const next = existing.filter((item) => item !== value);
  if (next.length > 0) return { ...record, [owner]: next };
  const entries = Object.entries(record).filter(([key]) => key !== owner);
  return Object.fromEntries(entries);
};

const removePendingKey = (sync: SyncState, tripId: string): SyncState => {
  if (!(tripId in sync.pending)) return sync;
  const entries = Object.entries(sync.pending).filter(
    ([key]) => key !== tripId
  );
  return { ...sync, pending: Object.fromEntries(entries) };
};

const mergeHeadPatch = (
  session: SharedSessionMeta,
  patch: SharedHeadPatch | undefined
): SharedSessionMeta => {
  if (!patch) return session;
  return {
    ...session,
    ...(patch.memberRev !== undefined ? { memberRev: patch.memberRev } : {}),
    ...(patch.rosterRev !== undefined ? { rosterRev: patch.rosterRev } : {}),
    ...(patch.endedAt !== undefined ? { endedAt: patch.endedAt } : {}),
    ...(patch.memberCount !== undefined
      ? { memberCount: patch.memberCount }
      : {}),
    ...(patch.role !== undefined ? { role: patch.role } : {}),
    ...(patch.membershipGen !== undefined
      ? { membershipGen: patch.membershipGen }
      : {}),
    ...(patch.inviteCode !== undefined ? { inviteCode: patch.inviteCode } : {}),
    ...(patch.inviteExpiresAt !== undefined
      ? { inviteExpiresAt: patch.inviteExpiresAt }
      : {}),
    ...(patch.displayName !== undefined
      ? { displayName: patch.displayName }
      : {})
  };
};

const rebaseOwnEditEntry = (
  entry: SharedOutboxOp,
  dropId: string,
  prevDrop: SharedDropRecord,
  appliedPatch: Readonly<Record<string, unknown>>,
  newRev: number
): SharedOutboxOp => {
  if (
    entry.ackedRev !== undefined ||
    entry.supersededAtRev !== undefined ||
    entry.op.type !== 'editDrop' ||
    entry.op.dropId !== dropId
  ) {
    return entry;
  }
  let changed = false;
  const nextBase: Record<string, number | undefined> = {
    ...entry.op.baseFieldRevs
  };
  for (const field of EDITABLE_FIELDS) {
    if (
      appliedPatch[field] !== undefined &&
      entry.op.patch[field] !== undefined &&
      entry.op.baseFieldRevs[field] === prevDrop.fieldRevs[field]
    ) {
      nextBase[field] = newRev;
      changed = true;
    }
  }
  if (!changed) return entry;
  return {
    ...entry,
    op: { ...entry.op, baseFieldRevs: nextBase }
  };
};

const rebaseOwnKindEntry = (
  entry: SharedOutboxOp,
  dropId: string,
  prevKindRev: number,
  newRev: number
): SharedOutboxOp => {
  if (
    entry.ackedRev !== undefined ||
    entry.supersededAtRev !== undefined ||
    entry.op.type !== 'changeKind' ||
    entry.op.dropId !== dropId ||
    entry.op.expectedKindRev !== prevKindRev
  ) {
    return entry;
  }
  return {
    ...entry,
    op: { ...entry.op, expectedKindRev: newRev }
  };
};

const rebaseRemainingOwnOps = (
  outbox: readonly SharedOutboxOp[],
  remote: SharedRemoteOp,
  prevState: SharedConfirmedState
): readonly SharedOutboxOp[] => {
  if (remote.op.type === 'editDrop') {
    const prevDrop = prevState.drops[remote.op.dropId];
    if (!prevDrop) return outbox;
    const dropId = remote.op.dropId;
    const patch = remote.op.patch;
    return outbox.map((entry) =>
      rebaseOwnEditEntry(entry, dropId, prevDrop, patch, remote.rev)
    );
  }
  if (remote.op.type === 'changeKind') {
    const prevDrop = prevState.drops[remote.op.dropId];
    const prevGear = prevDrop ? prevState.gear[prevDrop.gearId] : undefined;
    if (!prevGear) return outbox;
    const dropId = remote.op.dropId;
    return outbox.map((entry) =>
      rebaseOwnKindEntry(entry, dropId, prevGear.kindRev, remote.rev)
    );
  }
  return outbox;
};

const dropIdOfOp = (op: SharedOp): string | undefined =>
  'dropId' in op ? op.dropId : undefined;

const gearIdOfOp = (op: SharedOp): string | undefined =>
  'gearId' in op ? op.gearId : undefined;

const placedNameOf = (op: SharedOp): string | undefined => {
  if (op.type !== 'placeDrop') return undefined;
  if (op.code !== undefined) return op.code;
  if (op.expectedNumber === undefined) return undefined;
  return gearName({ kind: op.kind, number: op.expectedNumber });
};

const dropNameOf = (
  confirmed: SharedConfirmedState | null | undefined,
  op: SharedOp,
  serverGear?: SharedGearRecord
): string | undefined => {
  const dropId = dropIdOfOp(op);
  const drop = dropId === undefined ? undefined : confirmed?.drops[dropId];
  const gear = drop ? confirmed?.gear[drop.gearId] : serverGear;
  return gear ? gearName(gear) : placedNameOf(op);
};

const withDropName =
  (confirmed: SharedConfirmedState | null | undefined) =>
  (item: SharedRecoveryItem): SharedRecoveryItem => {
    if (item.dropName !== undefined) return item;
    const dropName = dropNameOf(confirmed, item.op);
    return dropName === undefined ? item : { ...item, dropName };
  };

const pickPatch = (
  patch: EditDropPatch,
  keep: (field: SharedEditableField) => boolean
): EditDropPatch => ({
  ...(keep('label') && patch.label !== undefined ? { label: patch.label } : {}),
  ...(keep('bait') && patch.bait !== undefined ? { bait: patch.bait } : {}),
  ...(keep('depthFt') && patch.depthFt !== undefined
    ? { depthFt: patch.depthFt }
    : {}),
  ...(keep('notes') && patch.notes !== undefined ? { notes: patch.notes } : {}),
  ...(keep('catch') && patch.catch !== undefined ? { catch: patch.catch } : {})
});

const pickBase = (
  base: EditDropBaseRevs,
  keep: (field: SharedEditableField) => boolean
): EditDropBaseRevs => ({
  ...(keep('label') && base.label !== undefined ? { label: base.label } : {}),
  ...(keep('bait') && base.bait !== undefined ? { bait: base.bait } : {}),
  ...(keep('depthFt') && base.depthFt !== undefined
    ? { depthFt: base.depthFt }
    : {}),
  ...(keep('notes') && base.notes !== undefined ? { notes: base.notes } : {}),
  ...(keep('catch') && base.catch !== undefined ? { catch: base.catch } : {})
});

const isEmptyPatch = (patch: EditDropPatch): boolean =>
  EDITABLE_FIELDS.every((field) => patch[field] === undefined);

const sameDropConflict = (a: SharedConflict, b: SharedConflict): boolean =>
  a.op.type === 'editDrop' &&
  b.op.type === 'editDrop' &&
  a.owner === b.owner &&
  a.sessionId === b.sessionId &&
  a.dropId === b.dropId;

const mergedConflict = (
  prior: SharedConflict,
  item: SharedConflict
): SharedConflict => ({
  ...prior,
  localPatch: { ...prior.localPatch, ...item.localPatch },
  conflictedFields: [
    ...new Set([...prior.conflictedFields, ...item.conflictedFields])
  ],
  ...(item.serverDrop !== undefined ? { serverDrop: item.serverDrop } : {}),
  ...(item.serverGear !== undefined ? { serverGear: item.serverGear } : {}),
  createdAt: item.createdAt
});

const addConflict = (list: SharedConflict[], item: SharedConflict): void => {
  if (list.some((other) => other.id === item.id)) return;
  const prior = list.find((other) => sameDropConflict(other, item));
  if (prior) list[list.indexOf(prior)] = mergedConflict(prior, item);
  else list.push(item);
};

const foldEditIntoConflict = (
  entry: SharedOutboxOp,
  conflicts: SharedConflict[]
): { readonly rest: SharedOutboxOp | null } | null => {
  const op = entry.op;
  if (op.type !== 'editDrop') return null;
  const conflict = conflicts.find(
    (item) =>
      item.op.type === 'editDrop' &&
      item.dropId === op.dropId &&
      item.sessionId === entry.sessionId
  );
  if (!conflict) return null;
  const conflicted = (field: SharedEditableField) =>
    conflict.conflictedFields.includes(field);
  conflicts[conflicts.indexOf(conflict)] = {
    ...conflict,
    localPatch: { ...conflict.localPatch, ...pickPatch(op.patch, conflicted) }
  };
  const unconflicted = (field: SharedEditableField) => !conflicted(field);
  const patch = pickPatch(op.patch, unconflicted);
  if (isEmptyPatch(patch)) return { rest: null };
  const baseFieldRevs = pickBase(op.baseFieldRevs, unconflicted);
  return { rest: { ...entry, op: { ...op, patch, baseFieldRevs } } };
};

const conflictRecovery = (
  conflict: SharedConflict,
  reason: SharedRecoveryReason,
  now: number,
  confirmed: SharedConfirmedState | null | undefined
): SharedRecoveryItem => {
  const op: SharedOp =
    conflict.op.type === 'editDrop' && conflict.localPatch
      ? { ...conflict.op, patch: conflict.localPatch }
      : conflict.op;
  const dropName = dropNameOf(confirmed, op, conflict.serverGear);
  return {
    id: conflict.id,
    owner: conflict.owner,
    sessionId: conflict.sessionId,
    reason,
    opId: conflict.opId,
    op,
    detail: 'conflict',
    ...(dropName !== undefined ? { dropName } : {}),
    createdAt: now
  };
};

const conflictFromResult = (
  entry: SharedOutboxOp,
  res: Extract<SharedOpResult, { kind: 'conflict' }>,
  now: number
): SharedConflict => ({
  id: entry.opId,
  owner: entry.owner,
  sessionId: entry.sessionId,
  opId: entry.opId,
  ...(dropIdOfOp(entry.op) !== undefined
    ? { dropId: dropIdOfOp(entry.op) }
    : {}),
  ...(gearIdOfOp(entry.op) !== undefined
    ? { gearId: gearIdOfOp(entry.op) }
    : {}),
  op: entry.op,
  ...(entry.op.type === 'editDrop' ? { localPatch: entry.op.patch } : {}),
  conflictedFields: [...res.conflictedFields],
  ...(res.serverDrop !== undefined ? { serverDrop: res.serverDrop } : {}),
  ...(res.serverGear !== undefined ? { serverGear: res.serverGear } : {}),
  createdAt: now
});

const recoveryFromEntry = (
  entry: SharedOutboxOp,
  reason: SharedRecoveryReason,
  now: number,
  detail?: string
): SharedRecoveryItem => ({
  id: entry.opId,
  owner: entry.owner,
  sessionId: entry.sessionId,
  reason,
  opId: entry.opId,
  op: entry.op,
  ...(detail !== undefined ? { detail } : {}),
  createdAt: now
});

const appendUniqueRecovery = (
  existing: readonly SharedRecoveryItem[],
  incoming: readonly SharedRecoveryItem[]
): readonly SharedRecoveryItem[] => {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((item) => item.id));
  const added = incoming.filter((item) => !seen.has(item.id));
  return added.length > 0 ? [...existing, ...added] : existing;
};

const appendUniqueConflicts = (
  existing: readonly SharedConflict[],
  incoming: readonly SharedConflict[]
): readonly SharedConflict[] => {
  if (incoming.length === 0) return existing;
  const merged = [...existing];
  for (const item of incoming) addConflict(merged, item);
  return merged;
};

const isRecoverableWrite = (op: SharedOp): boolean =>
  op.type === 'placeDrop' ||
  op.type === 'editDrop' ||
  op.type === 'changeKind' ||
  op.type === 'moveDrop' ||
  op.type === 'collectDrop' ||
  op.type === 'bringAboard' ||
  op.type === 'reassignDrop' ||
  op.type === 'upsertRosterGear' ||
  op.type === 'renameRosterGear';

type FailureMark = {
  readonly targetRev: number;
  readonly reason: 'conflict' | 'deleted' | 'rejected';
};

const targetRevOf = (
  serverDrop: SharedDropRecord | undefined,
  serverGear: SharedGearRecord | undefined
): number => Math.max(serverDrop?.rev ?? 0, serverGear?.rev ?? 0);

const markKeys = (
  failedKeys: Map<string, FailureMark>,
  op: SharedOp,
  mark: FailureMark
) => {
  for (const key of entityKeysOf(op)) {
    const existing = failedKeys.get(key);
    if (!existing || mark.targetRev > existing.targetRev) {
      failedKeys.set(key, mark);
    }
  }
};

const findFailedMark = (
  failedKeys: ReadonlyMap<string, FailureMark>,
  op: SharedOp
): FailureMark | null => {
  for (const key of entityKeysOf(op)) {
    const mark = failedKeys.get(key);
    if (mark) return mark;
  }
  return null;
};

const withGuestOwner = (
  owners: readonly string[],
  owner: string | null | undefined
): readonly string[] => {
  if (!isGuestOwner(owner) || owners.includes(owner)) return owners;
  return [...owners, owner];
};

const revocationKey = (entry: {
  readonly guestId: string;
  readonly sessionId: string;
  readonly token: string;
}): string => `${entry.guestId}|${entry.sessionId}|${entry.token}`;

const mergePendingRevocations = (
  existing: readonly PendingGuestRevocation[],
  incoming: readonly PendingGuestRevocation[]
): readonly PendingGuestRevocation[] => {
  if (incoming.length === 0) return existing;
  const merged = [...existing];
  const indexByKey = new Map(
    merged.map((entry, idx) => [revocationKey(entry), idx])
  );
  for (const item of incoming) {
    const key = revocationKey(item);
    const at = indexByKey.get(key);
    if (at === undefined) {
      indexByKey.set(key, merged.length);
      merged.push(item);
      continue;
    }
    const prev = merged.at(at);
    if (!prev) continue;
    const joinOpId = prev.joinOpId ?? item.joinOpId;
    merged[at] = {
      guestId: prev.guestId,
      sessionId: prev.sessionId,
      membershipGen: 1,
      token: prev.token,
      ...(joinOpId !== undefined ? { joinOpId } : {}),
      admitted: prev.admitted && item.admitted
    };
  }
  return merged;
};

const pendingFromPrepared = (
  prepared: PreparedGuestJoin
): PendingGuestRevocation => ({
  guestId: prepared.guestId,
  sessionId: prepared.targetSessionId,
  membershipGen: 1,
  token: prepared.token,
  joinOpId: prepared.joinOpId,
  admitted: false
});

const ackedOutboxOf = (
  outbox: readonly SharedOutboxOp[],
  owner: string,
  sessionId: string,
  confirmedRev: number
): readonly SharedOutboxOp[] =>
  outbox
    .filter(
      (entry) =>
        entry.owner === owner &&
        entry.sessionId === sessionId &&
        entry.ackedRev !== undefined &&
        entry.ackedRev > confirmedRev &&
        entry.supersededAtRev === undefined
    )
    .toSorted((a, b) => (a.ackedRev ?? 0) - (b.ackedRev ?? 0));

const synthesizeArchiveConfirmed = (
  confirmed: SharedConfirmedState,
  outbox: readonly SharedOutboxOp[],
  owner: string,
  sessionId: string
): SharedConfirmedState => {
  const acked = ackedOutboxOf(outbox, owner, sessionId, confirmed.rev);
  return acked.length > 0 ? replaySharedState(confirmed, acked) : confirmed;
};

const isUnsent = (entry: SharedOutboxOp): boolean =>
  entry.ackedRev === undefined && entry.supersededAtRev === undefined;

const preservedOutbox = (
  shared: SharedLocalState,
  owner: string,
  session: SharedSessionMeta,
  confirmed: SharedConfirmedState
): readonly SharedOutboxOp[] => {
  if (
    shared.owner !== owner ||
    shared.session?.sessionId !== session.sessionId
  ) {
    return [];
  }
  const confirmedOpIds = new Set<string>();
  for (const drop of Object.values(confirmed.drops)) {
    if (!drop) continue;
    confirmedOpIds.add(drop.createdOpId);
    if (drop.lastRetrievalOpId) confirmedOpIds.add(drop.lastRetrievalOpId);
    if (drop.lastMoveOpId) confirmedOpIds.add(drop.lastMoveOpId);
  }
  return shared.outbox.filter((entry) => {
    if (entry.owner !== owner || entry.sessionId !== session.sessionId)
      return false;
    if (confirmedOpIds.has(entry.opId)) return false;
    if (entry.ackedRev !== undefined && entry.ackedRev <= confirmed.rev)
      return false;
    if (
      entry.supersededAtRev !== undefined &&
      entry.supersededAtRev <= confirmed.rev
    ) {
      return false;
    }
    return true;
  });
};

const isStaleGen = (entry: SharedOutboxOp, membershipGen: number): boolean =>
  entry.membershipGen !== membershipGen && isUnsent(entry);

const isRollback = (
  shared: SharedLocalState,
  params: InstallSnapshotParams
): boolean =>
  shared.owner === params.owner &&
  shared.session?.sessionId === params.session.sessionId &&
  (params.confirmed.rev <
    Math.max(shared.session.rev, shared.confirmed?.rev ?? 0) ||
    params.session.membershipGen < shared.session.membershipGen);

const nextTransition = (
  shared: SharedLocalState,
  params: InstallSnapshotParams
): SharedTransitionIntent | null => {
  if (params.clearPendingTransition === false) return shared.pendingTransition;
  if (
    shared.pendingTransition !== null &&
    shared.pendingTransition.owner !== params.owner
  ) {
    return shared.pendingTransition;
  }
  return null;
};

const provisionalIdsFor = (
  trips: readonly Trip[],
  sync: SyncState,
  ownedArchives: Readonly<Record<string, readonly string[]>>,
  sessionId: string,
  owner: string,
  excludeId?: string
): string[] => {
  const ids = new Set<string>();
  const add = (tripId: string) => {
    if (
      tripId !== excludeId &&
      isProvisionalArchiveFor(tripId, sessionId, owner)
    ) {
      ids.add(tripId);
    }
  };
  for (const tripId of ownedArchives[owner] ?? []) add(tripId);
  for (const trip of trips) add(trip.id);
  if (sync.owner === owner) {
    for (const [tripId, pending] of Object.entries(sync.pending)) {
      if (!pending.deleted) add(tripId);
    }
  }
  return [...ids];
};

const clearProvisionalArchives = (
  trips: readonly Trip[],
  sync: SyncState,
  ownedArchives: Readonly<Record<string, readonly string[]>>,
  sessionId: string,
  owner: string,
  excludeId?: string
): {
  readonly remove: string[];
  readonly ownedArchives: Readonly<Record<string, readonly string[]>>;
  readonly nextSync?: SyncState;
  readonly notifyQueued: boolean;
} => {
  const ids = provisionalIdsFor(
    trips,
    sync,
    ownedArchives,
    sessionId,
    owner,
    excludeId
  );
  if (ids.length === 0) {
    return { remove: [], ownedArchives, notifyQueued: false };
  }
  const tripIds = new Set(trips.map((trip) => trip.id));
  const remove: string[] = [];
  let nextOwned = ownedArchives;
  let nextSync: SyncState | undefined;
  let notifyQueued = false;
  for (const id of ids) {
    if (tripIds.has(id)) remove.push(id);
    nextOwned = withoutOwnerValue(nextOwned, owner, id);
    if (sync.owner !== owner || isGuestOwner(owner) || isGuestArchiveTripId(id))
      continue;
    const curSync = nextSync ?? sync;
    if (id in curSync.revisions) {
      nextSync = queue(curSync, [id], true);
      notifyQueued = true;
    } else if (id in curSync.pending) {
      nextSync = removePendingKey(curSync, id);
    }
  }
  return { remove, ownedArchives: nextOwned, nextSync, notifyQueued };
};

const displacedSessionForInstall = (
  shared: SharedLocalState,
  params: InstallSnapshotParams
): {
  readonly put: Trip[];
  readonly conflicts: readonly SharedConflict[];
  readonly recovery: readonly SharedRecoveryItem[];
  readonly ownedArchives: Readonly<Record<string, readonly string[]>>;
  readonly displacedSessionId: string | null;
  readonly displacedArchivedTripId: string | null;
  readonly displacedGuestOwner: string | null;
} => {
  let ownedArchives = shared.ownedArchives;
  const put: Trip[] = [];
  let conflicts = shared.conflicts;
  let recovery: SharedRecoveryItem[] = [];
  let displacedSessionId: string | null = null;
  let displacedArchivedTripId: string | null = null;
  let displacedGuestOwner: string | null = null;

  const priorOwner = shared.owner;
  const priorSession = shared.session;
  const displaced =
    priorOwner !== null &&
    priorSession !== null &&
    (priorOwner !== params.owner ||
      priorSession.sessionId !== params.session.sessionId);

  if (displaced) {
    const priorSessionId = priorSession.sessionId;
    displacedSessionId = priorSessionId;
    if (isGuestOwner(priorOwner)) displacedGuestOwner = priorOwner;
    const isGuestSwitch =
      isGuestOwner(priorOwner) && isGuestOwner(params.owner);
    const reason: SharedRecoveryReason =
      priorOwner !== params.owner && !isGuestSwitch ? 'signed-out' : 'left';
    const now = params.now ?? params.endSoloAt ?? params.session.startedAt;
    const synthesized =
      shared.confirmed !== null
        ? synthesizeArchiveConfirmed(
            shared.confirmed,
            shared.outbox,
            priorOwner,
            priorSessionId
          )
        : null;
    const unsent = shared.outbox.filter(
      (entry) =>
        entry.owner === priorOwner &&
        entry.sessionId === priorSessionId &&
        isUnsent(entry)
    );
    const unresolved = shared.conflicts.filter(
      (item) => item.owner === priorOwner && item.sessionId === priorSessionId
    );
    recovery = [
      ...unresolved.map((item) =>
        conflictRecovery(item, reason, now, synthesized)
      ),
      ...unsent
        .map((entry) => recoveryFromEntry(entry, reason, now))
        .map(withDropName(synthesized))
    ];
    conflicts = shared.conflicts.filter(
      (item) => item.owner !== priorOwner || item.sessionId !== priorSessionId
    );
    const alreadyArchived = (shared.archivedByOwner[priorOwner] ?? []).includes(
      priorSessionId
    );
    if (synthesized !== null && !alreadyArchived) {
      const tripId = sharedProvisionalArchiveTripId(
        priorSessionId,
        priorOwner,
        priorSession.membershipGen
      );
      const archiveTrip = stripSharedArchiveTrip(synthesized, tripId, now);
      if (archiveTrip.drops.length > 0) {
        put.push(archiveTrip);
        displacedArchivedTripId = tripId;
        ownedArchives = withOwnerList(ownedArchives, priorOwner, tripId);
      }
    }
  }

  return {
    put,
    conflicts,
    recovery,
    ownedArchives,
    displacedSessionId,
    displacedArchivedTripId,
    displacedGuestOwner
  };
};

const soloSyncForInstall = (
  trips: readonly Trip[],
  sync: SyncState,
  params: InstallSnapshotParams
): {
  readonly put: Trip[];
  readonly remove: string[];
  readonly nextSync?: SyncState;
  readonly notifyQueued: boolean;
} => {
  const put: Trip[] = [];
  const remove: string[] = [];
  let nextSync: SyncState | undefined;
  let notifyQueued = false;

  const source = params.deleteSoloTripId
    ? trips.find((trip) => trip.id === params.deleteSoloTripId)
    : undefined;
  const sourceIds = params.sourceDropIds;
  const extras =
    source && sourceIds
      ? source.drops.filter((drop) => !sourceIds.includes(drop.id))
      : [];
  if (source && extras.length > 0) {
    const endedAt = Math.max(
      source.startedAt,
      ...extras.map((drop) => drop.placedAt)
    );
    put.push({ ...source, drops: extras, endedAt });
    nextSync = queue(sync, [source.id], false);
    notifyQueued = true;
  } else if (params.deleteSoloTripId) {
    if (source) remove.push(params.deleteSoloTripId);
    if (params.deleteSoloTripId in sync.revisions) {
      nextSync = queue(sync, [params.deleteSoloTripId], true);
      notifyQueued = true;
    } else if (params.deleteSoloTripId in sync.pending) {
      nextSync = removePendingKey(sync, params.deleteSoloTripId);
    }
  }

  if (params.endSoloTripId) {
    const solo = trips.find((trip) => trip.id === params.endSoloTripId);
    if (solo && solo.endedAt === null) {
      const endedAt = Math.max(
        solo.startedAt,
        params.endSoloAt ?? params.session.startedAt
      );
      put.push({ ...solo, endedAt });
      nextSync = queue(nextSync ?? sync, [solo.id], false);
      notifyQueued = true;
    }
  }

  return { put, remove, nextSync, notifyQueued };
};

const handleSingleResult = (
  entry: SharedOutboxOp,
  res: SharedOpResult,
  confirmedRev: number,
  now: number,
  failedKeys: Map<string, FailureMark>,
  state: {
    needsPull: boolean;
    ended: boolean;
    changedOpIds: string[];
    newConflicts: SharedConflict[];
    newRecovery: SharedRecoveryItem[];
  }
): SharedOutboxOp | null => {
  if (res.kind === 'ok') {
    if (res.noop) {
      if (res.rev <= confirmedRev) return null;
      state.needsPull = true;
      return { ...entry, supersededAtRev: res.rev };
    }
    if (res.rev <= confirmedRev) return null;
    return { ...entry, ackedRev: res.rev };
  }
  if (res.kind === 'conflict') {
    const targetRev = targetRevOf(res.serverDrop, res.serverGear);
    addConflict(state.newConflicts, conflictFromResult(entry, res, now));
    markKeys(failedKeys, entry.op, { targetRev, reason: 'conflict' });
    state.needsPull = true;
    return targetRev > confirmedRev
      ? { ...entry, supersededAtRev: targetRev }
      : null;
  }
  if (res.kind === 'deleted') {
    const targetRev = targetRevOf(res.serverDrop, res.serverGear);
    markKeys(failedKeys, entry.op, { targetRev, reason: 'deleted' });
    if (isRecoverableWrite(entry.op)) {
      state.newRecovery.push(recoveryFromEntry(entry, 'deleted', now));
    }
    state.needsPull = true;
    return targetRev > confirmedRev
      ? { ...entry, supersededAtRev: targetRev }
      : null;
  }
  if (res.kind === 'changed') {
    state.changedOpIds.push(res.opId);
    state.needsPull = true;
    return null;
  }
  if (res.kind === 'not-found') {
    markKeys(failedKeys, entry.op, { targetRev: 0, reason: 'rejected' });
    if (isRecoverableWrite(entry.op)) {
      state.newRecovery.push(
        recoveryFromEntry(entry, 'rejected', now, 'not-found')
      );
    }
    state.needsPull = true;
    return null;
  }
  if (res.kind === 'ended') {
    state.ended = true;
    state.newRecovery.push(recoveryFromEntry(entry, 'ended', now));
    return null;
  }
  if (res.kind === 'invalid') {
    markKeys(failedKeys, entry.op, { targetRev: 0, reason: 'rejected' });
    state.newRecovery.push(
      recoveryFromEntry(entry, 'rejected', now, res.reason)
    );
    return null;
  }
  const inherited = findFailedMark(failedKeys, entry.op);
  if (inherited?.reason === 'conflict') {
    return retainAfterConflict(
      entry,
      inherited,
      confirmedRev,
      state.newConflicts
    );
  }
  const targetRev = inherited?.targetRev ?? 0;
  if (isRecoverableWrite(entry.op)) {
    state.newRecovery.push(
      recoveryFromEntry(
        entry,
        inherited?.reason === 'deleted' ? 'deleted' : 'rejected',
        now,
        res.failedOpId
      )
    );
  }
  return targetRev > confirmedRev
    ? { ...entry, supersededAtRev: targetRev }
    : null;
};

const retainAfterConflict = (
  entry: SharedOutboxOp,
  mark: FailureMark,
  confirmedRev: number,
  conflicts: SharedConflict[]
): SharedOutboxOp | null => {
  const sent: SharedOutboxOp = {
    opId: entry.opId,
    owner: entry.owner,
    sessionId: entry.sessionId,
    membershipGen: entry.membershipGen,
    op: entry.op,
    createdAt: entry.createdAt
  };
  const folded = foldEditIntoConflict(sent, conflicts);
  if (folded === null) return sent;
  if (folded.rest !== null) return folded.rest;
  return mark.targetRev > confirmedRev
    ? { ...sent, supersededAtRev: mark.targetRev }
    : null;
};

const sweepRemainingOutbox = (
  entry: SharedOutboxOp,
  failedKeys: ReadonlyMap<string, FailureMark>,
  confirmedRev: number,
  now: number,
  state: {
    readonly newConflicts: SharedConflict[];
    readonly newRecovery: SharedRecoveryItem[];
  }
): SharedOutboxOp | null => {
  if (!isUnsent(entry)) return entry;
  const mark = findFailedMark(failedKeys, entry.op);
  if (!mark) return entry;
  if (mark.reason === 'conflict') {
    return retainAfterConflict(entry, mark, confirmedRev, state.newConflicts);
  }
  const newRecovery = state.newRecovery;
  if (mark.targetRev > confirmedRev) {
    return { ...entry, supersededAtRev: mark.targetRev };
  }
  if (isRecoverableWrite(entry.op)) {
    newRecovery.push(
      recoveryFromEntry(
        entry,
        mark.reason === 'deleted' ? 'deleted' : 'rejected',
        now
      )
    );
  }
  return null;
};

const prepareGuestJoinBlocker = (
  sync: SyncState,
  shared: SharedLocalState,
  params: PreparedGuestJoin
): 'account-owned' | 'foreign-session' | null => {
  if (sync.owner !== null) return 'account-owned';
  if (shared.session === null || shared.owner === null) return null;
  if (!isGuestOwner(shared.owner)) return 'foreign-session';
  if (shared.session.endedAt !== null) return null;
  const replacing = params.replaceGuest;
  if (
    replacing !== undefined &&
    replacing.memberId === shared.owner &&
    replacing.sessionId === shared.session.sessionId
  ) {
    return null;
  }
  return 'foreign-session';
};

const revocationsForDisplacement = (
  guest: GuestStorageState
): PendingGuestRevocation[] => {
  const entries: PendingGuestRevocation[] = [];
  if (guest.credential !== null) {
    entries.push({
      guestId: guest.credential.guestId,
      sessionId: guest.credential.sessionId,
      membershipGen: 1,
      token: guest.credential.token,
      joinOpId: guest.credential.joinOpId,
      admitted: true
    });
  }
  if (guest.preparedJoin !== null) {
    entries.push(pendingFromPrepared(guest.preparedJoin));
    const rep = guest.preparedJoin.replaceGuest;
    if (rep !== undefined) {
      entries.push({
        guestId: rep.memberId,
        sessionId: rep.sessionId,
        membershipGen: 1,
        token: rep.token,
        admitted: true
      });
    }
  }
  return entries;
};

const syncOwnedByAccount = (sync: SyncState, userId: string): SyncState => {
  const pending = Object.fromEntries(
    Object.entries(sync.pending).filter(
      ([tripId]) => !isGuestArchiveTripId(tripId)
    )
  );
  if (sync.owner === userId) {
    return Object.keys(pending).length === Object.keys(sync.pending).length
      ? sync
      : { ...sync, pending };
  }
  return {
    ...sync,
    owner: userId,
    cursor: 0,
    revisions: {},
    pending
  };
};

const buildInstallCommit = (
  trips: readonly Trip[],
  sync: SyncState,
  shared: SharedLocalState,
  guest: GuestStorageState,
  params: InstallSnapshotParams
) => {
  const solo = soloSyncForInstall(trips, sync, params);
  const displaced = displacedSessionForInstall(shared, params);
  const targetFinalized = (shared.archivedByOwner[params.owner] ?? []).includes(
    params.session.sessionId
  );
  const cleared =
    params.session.endedAt === null && !targetFinalized
      ? clearProvisionalArchives(
          trips,
          solo.nextSync ?? sync,
          displaced.ownedArchives,
          params.session.sessionId,
          params.owner
        )
      : {
          remove: [],
          ownedArchives: displaced.ownedArchives,
          nextSync: undefined,
          notifyQueued: false
        };
  const put = [...solo.put, ...displaced.put];
  const remove = [...new Set([...solo.remove, ...cleared.remove])];
  const nextSync =
    cleared.nextSync ??
    solo.nextSync ??
    (put.length > 0 || remove.length > 0 ? sync : undefined);
  const preserved = preservedOutbox(
    shared,
    params.owner,
    params.session,
    params.confirmed
  );
  const gen = params.session.membershipGen;
  const stale = preserved.filter((entry) => isStaleGen(entry, gen));
  const quarantined = stale.map((entry) =>
    withDropName(params.confirmed)(
      recoveryFromEntry(
        entry,
        'rejected',
        params.now ?? entry.createdAt,
        'stale-membership'
      )
    )
  );
  const nextShared: SharedLocalState = {
    ...shared,
    owner: params.owner,
    session: params.session,
    confirmed: params.confirmed,
    outbox: preserved.filter((entry) => !isStaleGen(entry, gen)),
    pendingTransition: nextTransition(shared, params),
    conflicts: displaced.conflicts,
    recovery: appendUniqueRecovery(shared.recovery, [
      ...displaced.recovery,
      ...quarantined
    ]),
    ownedArchives: cleared.ownedArchives
  };
  let nextOwners = withGuestOwner(
    guest.guestOwners,
    displaced.displacedGuestOwner
  );
  nextOwners = withGuestOwner(nextOwners, params.owner);
  const nextGuest =
    nextOwners !== guest.guestOwners
      ? { ...guest, guestOwners: nextOwners }
      : guest;
  return {
    put,
    remove,
    nextSync,
    nextShared,
    nextGuest,
    notifyQueued: solo.notifyQueued || cleared.notifyQueued,
    displaced
  };
};

const displaceActiveGuestSlot = (
  trips: readonly Trip[],
  sync: SyncState,
  shared: SharedLocalState,
  now: number
): {
  readonly put: Trip[];
  readonly remove: string[];
  readonly nextShared: SharedLocalState;
  readonly archivedTripId: string | null;
  readonly displacedGuestId: string | null;
  readonly displacedSessionId: string | null;
} => {
  const priorOwner = isGuestOwner(shared.owner) ? shared.owner : null;
  const priorSession = priorOwner !== null ? shared.session : null;
  if (priorOwner === null || priorSession === null) {
    const clearOwner = priorOwner !== null;
    const clearIntent = isGuestOwner(shared.pendingTransition?.owner);
    if (!clearOwner && !clearIntent) {
      return {
        put: [],
        remove: [],
        nextShared: shared,
        archivedTripId: null,
        displacedGuestId: priorOwner,
        displacedSessionId: null
      };
    }
    return {
      put: [],
      remove: [],
      nextShared: {
        ...shared,
        ...(clearOwner ? { owner: null } : {}),
        ...(clearIntent ? { pendingTransition: null } : {})
      },
      archivedTripId: null,
      displacedGuestId: priorOwner,
      displacedSessionId: null
    };
  }

  const priorSessionId = priorSession.sessionId;
  const synthesized =
    shared.confirmed !== null
      ? synthesizeArchiveConfirmed(
          shared.confirmed,
          shared.outbox,
          priorOwner,
          priorSessionId
        )
      : null;
  const isFinal =
    priorSession.endedAt !== null ||
    (synthesized !== null && synthesized.endedAt !== null);
  const alreadyArchived = (shared.archivedByOwner[priorOwner] ?? []).includes(
    priorSessionId
  );
  const targetTripId = isFinal
    ? archiveTripIdFor(priorSessionId, priorOwner)
    : sharedProvisionalArchiveTripId(
        priorSessionId,
        priorOwner,
        priorSession.membershipGen
      );
  const cleared = isFinal
    ? clearProvisionalArchives(
        trips,
        sync,
        shared.ownedArchives,
        priorSessionId,
        priorOwner
      )
    : { remove: [], ownedArchives: shared.ownedArchives };

  const put: Trip[] = [];
  let archivedTripId: string | null = null;
  let ownedArchives = cleared.ownedArchives;
  let archivedByOwner = shared.archivedByOwner;

  if (synthesized !== null && !alreadyArchived) {
    const endedAt = isFinal
      ? (synthesized.endedAt ?? priorSession.endedAt ?? now)
      : now;
    const archiveTrip = stripSharedArchiveTrip(
      synthesized,
      targetTripId,
      endedAt
    );
    if (isFinal) {
      archivedByOwner = withOwnerList(
        archivedByOwner,
        priorOwner,
        priorSessionId
      );
    }
    if (archiveTrip.drops.length > 0) {
      put.push(archiveTrip);
      archivedTripId = targetTripId;
      ownedArchives = withOwnerList(ownedArchives, priorOwner, targetTripId);
    }
  }

  const unsent = shared.outbox.filter(
    (entry) =>
      entry.owner === priorOwner &&
      entry.sessionId === priorSessionId &&
      isUnsent(entry)
  );
  const unresolved = shared.conflicts.filter(
    (item) => item.owner === priorOwner && item.sessionId === priorSessionId
  );
  const addedRecovery = [
    ...unresolved.map((item) =>
      conflictRecovery(item, 'signed-out', now, synthesized)
    ),
    ...unsent
      .map((entry) => recoveryFromEntry(entry, 'signed-out', now))
      .map(withDropName(synthesized))
  ];
  const nextShared: SharedLocalState = {
    ...shared,
    owner: null,
    session: null,
    confirmed: null,
    outbox: shared.outbox.filter(
      (entry) =>
        entry.owner !== priorOwner || entry.sessionId !== priorSessionId
    ),
    pendingTransition: isGuestOwner(shared.pendingTransition?.owner)
      ? null
      : shared.pendingTransition,
    conflicts: shared.conflicts.filter(
      (item) => item.owner !== priorOwner || item.sessionId !== priorSessionId
    ),
    recovery: appendUniqueRecovery(shared.recovery, addedRecovery),
    archivedByOwner,
    ownedArchives
  };

  return {
    put,
    remove: cleared.remove,
    nextShared,
    archivedTripId,
    displacedGuestId: priorOwner,
    displacedSessionId: priorSessionId
  };
};

export const sharedTripStore = (storage: TripStorage): SharedTripStore => ({
  read: () => storage.read((_trips, _sync, shared) => shared),
  subscribe: (listener) => storage.subscribeShared(listener),
  readGuest: () => storage.readGuest(),
  peekGuestSummary: () => storage.peekGuestSummary(),
  subscribeGuest: (listener) => storage.subscribeGuest(listener),
  setOwner: (owner) => storage.setOwner(owner),
  setPendingTransition: (intent) =>
    storage.readModifyWrite((_trips, _sync, shared) => {
      const next: SharedLocalState = { ...shared, pendingTransition: intent };
      return Result.succeed({
        put: [],
        remove: [],
        shared: next,
        result: next
      });
    }),
  installSnapshot: (params) =>
    storage.readModifyWrite((trips, sync, shared, _activeOwner, guest) => {
      if (isRollback(shared, params)) {
        const kept: SharedLocalState = {
          ...shared,
          pendingTransition: nextTransition(shared, params)
        };
        return Result.succeed({
          put: [],
          remove: [],
          shared: kept,
          result: kept
        });
      }
      const built = buildInstallCommit(trips, sync, shared, guest, params);
      return Result.succeed({
        put: built.put,
        remove: built.remove,
        ...(built.nextSync !== undefined ? { sync: built.nextSync } : {}),
        shared: built.nextShared,
        ...(built.nextGuest !== guest ? { guest: built.nextGuest } : {}),
        notifyQueued: built.notifyQueued,
        result: built.nextShared
      });
    }),
  prepareGuestJoin: (params) =>
    storage.readModifyWrite<PrepareGuestJoinOutcome>(
      (_trips, sync, shared, _activeOwner, guest) => {
        const blocker = prepareGuestJoinBlocker(sync, shared, params);
        if (blocker !== null) {
          return Result.succeed({
            put: [],
            remove: [],
            result: { kind: 'blocked' as const, reason: blocker }
          });
        }
        const stalePrepared =
          guest.preparedJoin !== null &&
          guest.preparedJoin.joinOpId !== params.joinOpId
            ? [pendingFromPrepared(guest.preparedJoin)]
            : [];
        const preparedJoin: PreparedGuestJoin = {
          guestId: params.guestId,
          token: params.token,
          joinOpId: params.joinOpId,
          targetSessionId: params.targetSessionId,
          ...(params.replaceGuest !== undefined
            ? { replaceGuest: params.replaceGuest }
            : {}),
          ...(params.endSoloTripId !== undefined
            ? { endSoloTripId: params.endSoloTripId }
            : {})
        };
        const nextGuest: GuestStorageState = {
          ...guest,
          preparedJoin,
          pendingRevocations: mergePendingRevocations(
            guest.pendingRevocations,
            stalePrepared
          )
        };
        return Result.succeed({
          put: [],
          remove: [],
          guest: nextGuest,
          result: { kind: 'ok' as const, guest: nextGuest }
        });
      }
    ),
  commitGuestJoin: (params) =>
    storage.readModifyWrite<CommitGuestJoinOutcome>(
      (trips, sync, shared, _activeOwner, guest) => {
        if (
          sync.owner !== null ||
          guest.preparedJoin?.joinOpId !== params.credential.joinOpId
        ) {
          return Result.succeed({
            put: [],
            remove: [],
            result: { kind: 'aborted' as const, shared, guest }
          });
        }
        const built = buildInstallCommit(trips, sync, shared, guest, {
          owner: params.credential.guestId,
          session: params.session,
          confirmed: params.confirmed,
          endSoloTripId:
            params.endSoloTripId ?? guest.preparedJoin.endSoloTripId ?? null,
          endSoloAt: params.endSoloAt,
          clearPendingTransition: true,
          now: params.now
        });
        const nextGuest: GuestStorageState = {
          ...built.nextGuest,
          credential: params.credential,
          preparedJoin: null,
          guestOwners: withGuestOwner(
            built.nextGuest.guestOwners,
            params.credential.guestId
          )
        };
        return Result.succeed({
          put: built.put,
          remove: built.remove,
          ...(built.nextSync !== undefined ? { sync: built.nextSync } : {}),
          shared: built.nextShared,
          guest: nextGuest,
          notifyQueued: built.notifyQueued,
          result: {
            kind: 'ok' as const,
            shared: built.nextShared,
            guest: nextGuest,
            displacedSessionId: built.displaced.displacedSessionId,
            displacedArchivedTripId: built.displaced.displacedArchivedTripId,
            displacedUnsentCount: built.displaced.recovery.length
          }
        });
      }
    ),
  clearPreparedGuestJoin: (params) =>
    storage.readModifyWrite((_trips, _sync, _shared, _activeOwner, guest) => {
      const prepared = guest.preparedJoin;
      if (
        prepared === null ||
        (params?.joinOpId !== undefined &&
          prepared.joinOpId !== params.joinOpId)
      ) {
        return Result.succeed({ put: [], remove: [], result: guest });
      }
      const incoming =
        params?.enqueueRevocation === true
          ? [pendingFromPrepared(prepared)]
          : [];
      const nextGuest: GuestStorageState = {
        ...guest,
        preparedJoin: null,
        pendingRevocations: mergePendingRevocations(
          guest.pendingRevocations,
          incoming
        )
      };
      return Result.succeed({
        put: [],
        remove: [],
        guest: nextGuest,
        result: nextGuest
      });
    }),
  enqueuePendingRevocations: (entries) =>
    storage.readModifyWrite((_trips, _sync, _shared, _activeOwner, guest) => {
      const nextList = mergePendingRevocations(
        guest.pendingRevocations,
        entries
      );
      if (nextList === guest.pendingRevocations) {
        return Result.succeed({ put: [], remove: [], result: guest });
      }
      const nextGuest: GuestStorageState = {
        ...guest,
        pendingRevocations: nextList
      };
      return Result.succeed({
        put: [],
        remove: [],
        guest: nextGuest,
        result: nextGuest
      });
    }),
  settlePendingRevocation: ({ guestId, sessionId, token }) =>
    storage.readModifyWrite((_trips, _sync, _shared, _activeOwner, guest) => {
      const targetKey = revocationKey({ guestId, sessionId, token });
      const nextList = guest.pendingRevocations.filter(
        (entry) => revocationKey(entry) !== targetKey
      );
      if (nextList.length === guest.pendingRevocations.length) {
        return Result.succeed({ put: [], remove: [], result: guest });
      }
      const nextGuest: GuestStorageState = {
        ...guest,
        pendingRevocations: nextList
      };
      return Result.succeed({
        put: [],
        remove: [],
        guest: nextGuest,
        result: nextGuest
      });
    }),
  displaceGuestForSignIn: ({ userId, now }) =>
    storage.readModifyWrite((trips, sync, shared, _activeOwner, guest) => {
      const displaced = displaceActiveGuestSlot(trips, sync, shared, now);
      const revocations = mergePendingRevocations(
        guest.pendingRevocations,
        revocationsForDisplacement(guest)
      );
      let guestOwners = withGuestOwner(
        guest.guestOwners,
        displaced.displacedGuestId
      );
      guestOwners = withGuestOwner(guestOwners, guest.credential?.guestId);
      const nextGuest: GuestStorageState = {
        credential: null,
        preparedJoin: null,
        pendingRevocations: revocations,
        guestOwners
      };
      const nextSync = syncOwnedByAccount(sync, userId);
      const guestChanged =
        guest.credential !== null ||
        guest.preparedJoin !== null ||
        revocations !== guest.pendingRevocations ||
        guestOwners !== guest.guestOwners;
      return Result.succeed({
        put: displaced.put,
        remove: displaced.remove,
        sync: nextSync,
        ...(displaced.nextShared !== shared
          ? { shared: displaced.nextShared }
          : {}),
        ...(guestChanged ? { guest: nextGuest } : {}),
        result: {
          shared: displaced.nextShared,
          guest: nextGuest,
          archivedTripId: displaced.archivedTripId,
          displacedGuestId:
            displaced.displacedGuestId ?? guest.credential?.guestId ?? null,
          displacedSessionId:
            displaced.displacedSessionId ?? guest.credential?.sessionId ?? null
        }
      });
    }),
  enqueueOp: (params) =>
    storage.readModifyWrite<SharedLocalState, SharedSessionEnded>(
      (_trips, _sync, shared) => {
        if (
          shared.owner !== params.owner ||
          shared.session === null ||
          shared.session.sessionId !== params.sessionId ||
          shared.session.endedAt !== null ||
          shared.session.membershipGen !== params.membershipGen ||
          shared.confirmed === null
        ) {
          return Result.fail(
            new SharedSessionEnded({ sessionId: params.sessionId })
          );
        }
        if (shared.outbox.some((entry) => entry.opId === params.opId)) {
          return Result.succeed({
            put: [],
            remove: [],
            result: shared
          });
        }
        const entry: SharedOutboxOp = {
          opId: params.opId,
          owner: params.owner,
          sessionId: params.sessionId,
          membershipGen: params.membershipGen,
          op: params.op,
          createdAt: params.createdAt
        };
        const next: SharedLocalState = {
          ...shared,
          outbox: [...shared.outbox, entry]
        };
        return Result.succeed({
          put: [],
          remove: [],
          shared: next,
          result: next
        });
      }
    ),
  applyRemoteOps: ({ owner, sessionId, ops, head }) =>
    storage.readModifyWrite((_trips, _sync, shared) => {
      if (
        shared.owner !== owner ||
        shared.session === null ||
        shared.session.sessionId !== sessionId ||
        shared.confirmed === null
      ) {
        return Result.succeed({
          put: [],
          remove: [],
          result: { state: shared, applied: 0, gap: false, remoteOps: [] }
        });
      }
      const ordered = [...ops].toSorted((a, b) => a.rev - b.rev);
      let confirmed = shared.confirmed;
      let outbox = shared.outbox;
      let applied = 0;
      let gap = false;
      const remoteOps: SharedRemoteOp[] = [];

      for (const remote of ordered) {
        if (remote.rev <= confirmed.rev) continue;
        if (remote.rev > confirmed.rev + 1) {
          gap = true;
          break;
        }
        const prevState = confirmed;
        const outcome = applySharedOp(confirmed, remote.op, {
          opId: remote.opId,
          actorId: remote.actorId,
          rev: remote.rev
        });
        confirmed = outcome.mutated
          ? outcome.nextState
          : { ...confirmed, rev: remote.rev };
        const wasOwn = outbox.some((entry) => entry.opId === remote.opId);
        if (!wasOwn && outcome.mutated) remoteOps.push(remote);
        const newRev = confirmed.rev;
        outbox = outbox.filter(
          (entry) =>
            entry.opId !== remote.opId &&
            (entry.ackedRev === undefined || entry.ackedRev > newRev) &&
            (entry.supersededAtRev === undefined ||
              entry.supersededAtRev > newRev)
        );
        if (wasOwn && outcome.mutated) {
          outbox = rebaseRemainingOwnOps(outbox, remote, prevState);
        }
        applied += 1;
      }

      const patchedSession = mergeHeadPatch(
        {
          ...shared.session,
          rev: confirmed.rev,
          rosterRev: confirmed.rosterRev,
          endedAt: confirmed.endedAt ?? shared.session.endedAt
        },
        head
      );
      const next: SharedLocalState = {
        ...shared,
        session: patchedSession,
        confirmed,
        outbox
      };
      return Result.succeed({
        put: [],
        remove: [],
        shared: next,
        result: { state: next, applied, gap, remoteOps }
      });
    }),
  updateHeadMeta: ({ owner, sessionId, patch }) =>
    storage.readModifyWrite((_trips, _sync, shared) => {
      if (
        shared.owner !== owner ||
        shared.session === null ||
        shared.session.sessionId !== sessionId
      ) {
        return Result.succeed({ put: [], remove: [], result: shared });
      }
      const nextSession = mergeHeadPatch(shared.session, patch);
      const next: SharedLocalState = { ...shared, session: nextSession };
      return Result.succeed({
        put: [],
        remove: [],
        shared: next,
        result: next
      });
    }),
  recordOpResults: ({ owner, sessionId, membershipGen, results, now }) =>
    storage.readModifyWrite((_trips, _sync, shared) => {
      if (
        shared.owner !== owner ||
        shared.session === null ||
        shared.session.sessionId !== sessionId ||
        shared.session.membershipGen !== membershipGen ||
        shared.confirmed === null
      ) {
        return Result.succeed({
          put: [],
          remove: [],
          result: {
            state: shared,
            needsPull: false,
            changedOpIds: [],
            newConflictCount: 0,
            ended: false
          }
        });
      }
      const confirmedRev = shared.confirmed.rev;
      const byOpId = new Map(results.map((res) => [res.opId, res]));
      const failedKeys = new Map<string, FailureMark>();
      const state = {
        needsPull: false,
        ended: false,
        changedOpIds: [] as string[],
        newConflicts: [] as SharedConflict[],
        newRecovery: [] as SharedRecoveryItem[]
      };
      const nextOutbox: SharedOutboxOp[] = [];
      for (const entry of shared.outbox) {
        const res = byOpId.get(entry.opId);
        const kept = res
          ? handleSingleResult(entry, res, confirmedRev, now, failedKeys, state)
          : sweepRemainingOutbox(entry, failedKeys, confirmedRev, now, state);
        if (kept) nextOutbox.push(kept);
      }
      const next: SharedLocalState = {
        ...shared,
        outbox: nextOutbox,
        conflicts: appendUniqueConflicts(shared.conflicts, state.newConflicts),
        recovery: appendUniqueRecovery(
          shared.recovery,
          state.newRecovery.map(withDropName(shared.confirmed))
        )
      };
      return Result.succeed({
        put: [],
        remove: [],
        shared: next,
        result: {
          state: next,
          needsPull: state.needsPull,
          changedOpIds: state.changedOpIds,
          newConflictCount: state.newConflicts.length,
          ended: state.ended
        }
      });
    }),
  finalizeSession: (params) =>
    storage.readModifyWrite((trips, sync, shared, _activeOwner, guest) => {
      const activeSession =
        shared.owner === params.owner &&
        shared.session?.sessionId === params.sessionId
          ? shared.session
          : null;
      const matchesActive = activeSession !== null;
      const rawConfirmed =
        params.confirmed ?? (matchesActive ? shared.confirmed : null);
      const sourceConfirmed =
        rawConfirmed !== null
          ? synthesizeArchiveConfirmed(
              rawConfirmed,
              shared.outbox,
              params.owner,
              params.sessionId
            )
          : null;
      const alreadyArchived = (
        shared.archivedByOwner[params.owner] ?? []
      ).includes(params.sessionId);
      const isProvisional = params.reason === 'left';
      const membershipGen =
        activeSession !== null
          ? activeSession.membershipGen
          : (params.membershipGen ?? 1);
      const targetTripId = isProvisional
        ? sharedProvisionalArchiveTripId(
            params.sessionId,
            params.owner,
            membershipGen
          )
        : archiveTripIdFor(params.sessionId, params.owner);
      const shouldWriteArchive =
        params.archive !== false &&
        sourceConfirmed !== null &&
        !alreadyArchived;
      const cleared =
        !isProvisional || shouldWriteArchive
          ? clearProvisionalArchives(
              trips,
              sync,
              shared.ownedArchives,
              params.sessionId,
              params.owner,
              isProvisional ? targetTripId : undefined
            )
          : {
              remove: [],
              ownedArchives: shared.ownedArchives,
              nextSync: undefined,
              notifyQueued: false
            };

      const put: Trip[] = [];
      const remove = cleared.remove;
      let archivedTripId: string | null = null;
      let nextSync = cleared.nextSync;
      let notifyQueued = cleared.notifyQueued;
      let ownedArchives = cleared.ownedArchives;
      let archivedByOwner = shared.archivedByOwner;

      if (shouldWriteArchive) {
        const archiveTrip = stripSharedArchiveTrip(
          sourceConfirmed,
          targetTripId,
          params.endedAt
        );
        if (!isProvisional) {
          archivedByOwner = withOwnerList(
            archivedByOwner,
            params.owner,
            params.sessionId
          );
        }
        if (archiveTrip.drops.length > 0) {
          put.push(archiveTrip);
          archivedTripId = targetTripId;
          ownedArchives = withOwnerList(
            ownedArchives,
            params.owner,
            targetTripId
          );
          if (
            sync.owner === params.owner &&
            !isGuestOwner(params.owner) &&
            !isGuestArchiveTripId(targetTripId)
          ) {
            nextSync = queue(nextSync ?? sync, [targetTripId], false);
            notifyQueued = true;
          }
        }
      }
      if (nextSync === undefined && (put.length > 0 || remove.length > 0)) {
        nextSync = sync;
      }

      const unsent = shared.outbox.filter(
        (entry) =>
          entry.owner === params.owner &&
          entry.sessionId === params.sessionId &&
          entry.ackedRev === undefined &&
          entry.supersededAtRev === undefined
      );
      const unresolved = shared.conflicts.filter(
        (item) =>
          item.owner === params.owner && item.sessionId === params.sessionId
      );
      const addedRecovery = [
        ...unresolved.map((item) =>
          conflictRecovery(item, params.reason, params.endedAt, sourceConfirmed)
        ),
        ...unsent
          .map((entry) =>
            recoveryFromEntry(entry, params.reason, params.endedAt)
          )
          .map(withDropName(sourceConfirmed))
      ];
      const pendingTransition =
        shared.pendingTransition?.owner === params.owner &&
        shared.pendingTransition.sessionId === params.sessionId
          ? null
          : shared.pendingTransition;

      const isGuest = isGuestOwner(params.owner);
      const next: SharedLocalState = {
        ...shared,
        ...(matchesActive && isGuest ? { owner: null } : {}),
        session: matchesActive ? null : shared.session,
        confirmed: matchesActive ? null : shared.confirmed,
        outbox: matchesActive
          ? shared.outbox.filter(
              (entry) =>
                entry.owner !== params.owner ||
                entry.sessionId !== params.sessionId
            )
          : shared.outbox,
        pendingTransition,
        conflicts: shared.conflicts.filter(
          (item) =>
            item.owner !== params.owner || item.sessionId !== params.sessionId
        ),
        recovery: appendUniqueRecovery(shared.recovery, addedRecovery),
        archivedByOwner,
        ownedArchives
      };
      const dropCred =
        isGuest &&
        guest.credential?.guestId === params.owner &&
        guest.credential.sessionId === params.sessionId;
      const nextGuestOwners = isGuest
        ? withGuestOwner(guest.guestOwners, params.owner)
        : guest.guestOwners;
      const nextGuest: GuestStorageState | undefined =
        dropCred || nextGuestOwners !== guest.guestOwners
          ? {
              ...guest,
              ...(dropCred ? { credential: null } : {}),
              guestOwners: nextGuestOwners
            }
          : undefined;
      return Result.succeed({
        put,
        remove,
        ...(nextSync !== undefined ? { sync: nextSync } : {}),
        shared: next,
        ...(nextGuest !== undefined ? { guest: nextGuest } : {}),
        notifyQueued,
        result: { state: next, archivedTripId }
      });
    }),
  quarantineStaleOutbox: ({ owner, sessionId, membershipGen, now }) =>
    storage.readModifyWrite((_trips, _sync, shared) => {
      const stale = shared.outbox.filter(
        (entry) =>
          entry.owner === owner &&
          entry.sessionId === sessionId &&
          entry.membershipGen < membershipGen &&
          isUnsent(entry)
      );
      if (stale.length === 0) {
        return Result.succeed({ put: [], remove: [], result: shared });
      }
      const staleIds = new Set(stale.map((entry) => entry.opId));
      const quarantined = stale.map((entry) =>
        withDropName(shared.confirmed)(
          recoveryFromEntry(entry, 'rejected', now, 'stale-membership')
        )
      );
      const next: SharedLocalState = {
        ...shared,
        outbox: shared.outbox.filter((entry) => !staleIds.has(entry.opId)),
        recovery: appendUniqueRecovery(shared.recovery, quarantined)
      };
      return Result.succeed({
        put: [],
        remove: [],
        shared: next,
        result: next
      });
    }),
  dismissConflict: (owner, conflictId) =>
    storage.readModifyWrite((_trips, _sync, shared) => {
      const next: SharedLocalState = {
        ...shared,
        conflicts: shared.conflicts.filter(
          (item) => !(item.owner === owner && item.id === conflictId)
        )
      };
      return Result.succeed({
        put: [],
        remove: [],
        shared: next,
        result: next
      });
    }),
  dismissRecovery: (owner, recoveryId) =>
    storage.readModifyWrite((_trips, _sync, shared) => {
      const next: SharedLocalState = {
        ...shared,
        recovery: shared.recovery.filter((item) =>
          recoveryId === undefined
            ? item.owner !== owner
            : !(item.owner === owner && item.id === recoveryId)
        )
      };
      return Result.succeed({
        put: [],
        remove: [],
        shared: next,
        result: next
      });
    }),
  dismissGuestRecovery: (recoveryId) =>
    storage.readModifyWrite((_trips, _sync, shared, _activeOwner, guest) => {
      const owners = new Set(guest.guestOwners);
      if (guest.credential !== null) owners.add(guest.credential.guestId);
      const next: SharedLocalState = {
        ...shared,
        recovery: shared.recovery.filter((item) => {
          if (!owners.has(item.owner)) return true;
          return recoveryId !== undefined && item.id !== recoveryId;
        })
      };
      return Result.succeed({
        put: [],
        remove: [],
        shared: next,
        result: next
      });
    }),
  clearActiveForSignOut: ({ owner, now, preserveRecovery }) =>
    storage.readModifyWrite((_trips, _sync, shared) => {
      if (shared.owner !== owner) {
        return Result.succeed({ put: [], remove: [], result: shared });
      }
      const unsent = preserveRecovery
        ? shared.outbox.filter(
            (entry) =>
              entry.owner === owner &&
              entry.ackedRev === undefined &&
              entry.supersededAtRev === undefined
          )
        : [];
      const sessionId = shared.session?.sessionId ?? null;
      const unresolved =
        preserveRecovery && sessionId !== null
          ? shared.conflicts.filter(
              (item) => item.owner === owner && item.sessionId === sessionId
            )
          : [];
      const addedRecovery = [
        ...unresolved.map((item) =>
          conflictRecovery(item, 'signed-out', now, shared.confirmed)
        ),
        ...unsent
          .map((entry) => recoveryFromEntry(entry, 'signed-out', now))
          .map(withDropName(shared.confirmed))
      ];
      const next: SharedLocalState = {
        ...shared,
        owner: null,
        session: null,
        confirmed: null,
        outbox: [],
        conflicts:
          preserveRecovery && sessionId !== null
            ? shared.conflicts.filter(
                (item) => item.owner !== owner || item.sessionId !== sessionId
              )
            : shared.conflicts,
        pendingTransition:
          shared.pendingTransition?.owner === owner
            ? null
            : shared.pendingTransition,
        recovery: appendUniqueRecovery(shared.recovery, addedRecovery)
      };
      return Result.succeed({
        put: [],
        remove: [],
        shared: next,
        result: next
      });
    })
});

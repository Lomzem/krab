import { Schema } from 'effect';
import { Catch, type Kind, type NoPosition, type Position } from './types';

export const INVITE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export const SHARED_LIMITS = {
  maxLabelChars: 80,
  maxBaitChars: 80,
  maxNotesChars: 600,
  maxCodeChars: 40,
  maxDisplayNameChars: 24,
  maxMoves: 32,
  maxUndoneLiftIds: 32,
  maxBatchOps: 25,
  maxDrops: 300,
  maxGear: 150,
  maxMembers: 8,
  maxSessionBytes: 512 * 1024,
  maxIdChars: 128,
  maxSnapshotLimit: 100,
  maxPullOpsLimit: 100,
  inviteCodeLength: 6,
  inviteTtlMs: 24 * 60 * 60 * 1000,
  idleExpiryMs: 72 * 60 * 60 * 1000,
  endedRetentionMs: 7 * 24 * 60 * 60 * 1000,
  userRateLimitMax: 5,
  codePrefixRateLimitMax: 20,
  rateLimitWindowMs: 5 * 60 * 1000
} as const;

export const SESSION_BASE_BYTES = 256;

export type SharedNoPosition = NoPosition | null;
export type SharedRole = 'host' | 'member';
export type SharedMemberStatus = 'active' | 'left' | 'removed';
export type SharedEditableField =
  | 'label'
  | 'bait'
  | 'depthFt'
  | 'notes'
  | 'catch';

export const EDITABLE_FIELDS: readonly SharedEditableField[] = [
  'label',
  'bait',
  'depthFt',
  'notes',
  'catch'
];

export type SharedMove = {
  readonly moveId: string;
  readonly placedAt: number;
  readonly position: Position | null;
  readonly noPosition: SharedNoPosition;
  readonly bait?: string;
  readonly depthFt?: number | null;
};

export type SharedFieldRevs = {
  readonly label: number;
  readonly bait: number;
  readonly depthFt: number;
  readonly notes: number;
  readonly catch: number;
  readonly retrieval: number;
  readonly placement: number;
};

export const ZERO_FIELD_REVS: SharedFieldRevs = {
  label: 0,
  bait: 0,
  depthFt: 0,
  notes: 0,
  catch: 0,
  retrieval: 0,
  placement: 0
};

export type SharedGearRecord = {
  readonly gearId: string;
  readonly code?: string;
  readonly codeKey?: string;
  readonly kind: Kind;
  readonly number: number;
  readonly inRoster: boolean;
  readonly deleted: boolean;
  readonly kindRev: number;
  readonly rev: number;
  readonly updatedBy: string;
};

export type SharedDropRecord = {
  readonly dropId: string;
  readonly gearId: string;
  readonly placedAt: number;
  readonly position: Position | null;
  readonly noPosition: SharedNoPosition;
  readonly label: string;
  readonly bait: string;
  readonly depthFt: number | null;
  readonly notes: string;
  readonly liftId?: string;
  readonly liftedAt?: number;
  readonly collectedAt: number | null;
  readonly catch: Catch | null;
  readonly undoneLiftIds?: readonly string[];
  readonly moves?: readonly SharedMove[];
  readonly deleted: boolean;
  readonly active: boolean;
  readonly fieldRevs: SharedFieldRevs;
  readonly rev: number;
  readonly createdBy: string;
  readonly createdOpId: string;
  readonly createdRev: number;
  readonly lastRetrievalOpId?: string;
  readonly lastRetrievalBy?: string;
  readonly lastRetrievalRev?: number;
  readonly lastMoveId?: string;
  readonly lastMoveOpId?: string;
  readonly lastMoveBy?: string;
  readonly lastMoveRev?: number;
  readonly updatedBy: string;
};

export type SharedConfirmedState = {
  readonly sessionId: string;
  readonly hostUserId: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly rev: number;
  readonly rosterRev: number;
  readonly nextPot: number;
  readonly nextNet: number;
  readonly dropCount: number;
  readonly totalDrops: number;
  readonly totalGear: number;
  readonly approxBytes: number;
  readonly gear: Readonly<Record<string, SharedGearRecord | undefined>>;
  readonly drops: Readonly<Record<string, SharedDropRecord | undefined>>;
};

export type PlaceDropOp = {
  readonly type: 'placeDrop';
  readonly dropId: string;
  readonly gearId: string;
  readonly kind: Kind;
  readonly code?: string;
  readonly expectedNumber?: number;
  readonly placedAt: number;
  readonly position: Position | null;
  readonly noPosition: SharedNoPosition;
  readonly label: string;
  readonly bait: string;
  readonly depthFt: number | null;
  readonly notes: string;
};

export type EditDropPatch = {
  readonly label?: string;
  readonly bait?: string;
  readonly depthFt?: number | null;
  readonly notes?: string;
  readonly catch?: Catch | null;
};

export type EditDropBaseRevs = {
  readonly label?: number;
  readonly bait?: number;
  readonly depthFt?: number;
  readonly notes?: number;
  readonly catch?: number;
};

export type EditDropOp = {
  readonly type: 'editDrop';
  readonly dropId: string;
  readonly patch: EditDropPatch;
  readonly baseFieldRevs: EditDropBaseRevs;
};

export type ChangeKindOp = {
  readonly type: 'changeKind';
  readonly dropId: string;
  readonly kind: Kind;
  readonly expectedKindRev: number;
};

export type ReassignDropOp = {
  readonly type: 'reassignDrop';
  readonly dropId: string;
  readonly targetCode: string;
  readonly swapDropId: string | null;
  readonly newGearId?: string;
};

export type CollectDropOp = {
  readonly type: 'collectDrop';
  readonly dropId: string;
  readonly at: number;
};

export type BringAboardOp = {
  readonly type: 'bringAboard';
  readonly dropId: string;
  readonly liftId: string;
  readonly at: number;
};

export type MoveDropOp = {
  readonly type: 'moveDrop';
  readonly dropId: string;
  readonly moveId: string;
  readonly at: number;
  readonly position: Position;
};

export type DeleteDropOp = {
  readonly type: 'deleteDrop';
  readonly dropId: string;
};

export type RestoreDropOp = {
  readonly type: 'restoreDrop';
  readonly dropId: string;
};

export type UndoDropOp = {
  readonly type: 'undoDrop';
  readonly dropId: string;
  readonly originalOpId: string;
};

export type UndoRetrievalOp = {
  readonly type: 'undoRetrieval';
  readonly dropId: string;
  readonly originalOpId: string;
};

export type UndoMoveOp = {
  readonly type: 'undoMove';
  readonly dropId: string;
  readonly originalOpId: string;
  readonly moveId: string;
};

export type UpsertRosterGearOp = {
  readonly type: 'upsertRosterGear';
  readonly gearId: string;
  readonly code: string;
  readonly kind: Kind;
};

export type RenameRosterGearOp = {
  readonly type: 'renameRosterGear';
  readonly gearId: string;
  readonly code: string;
  readonly kind?: Kind;
  readonly expectedRev?: number;
};

export type RemoveRosterGearOp = {
  readonly type: 'removeRosterGear';
  readonly gearId: string;
};

export type EndSessionOp = {
  readonly type: 'endSession';
  readonly endedAt: number;
};

export type SharedOp =
  | PlaceDropOp
  | EditDropOp
  | ChangeKindOp
  | ReassignDropOp
  | CollectDropOp
  | BringAboardOp
  | MoveDropOp
  | DeleteDropOp
  | RestoreDropOp
  | UndoDropOp
  | UndoRetrievalOp
  | UndoMoveOp
  | UpsertRosterGearOp
  | RenameRosterGearOp
  | RemoveRosterGearOp
  | EndSessionOp;

export type SharedOpMeta = {
  readonly opId: string;
  readonly actorId: string;
  readonly rev: number;
};

export type SharedOpResult =
  | {
      readonly opId: string;
      readonly kind: 'ok';
      readonly rev: number;
      readonly dropId?: string;
      readonly gearId?: string;
      readonly number?: number;
      readonly renumbered?: boolean;
      readonly detached?: boolean;
      readonly noop?: boolean;
    }
  | {
      readonly opId: string;
      readonly kind: 'conflict';
      readonly conflictedFields: readonly string[];
      readonly serverDrop?: SharedDropRecord;
      readonly serverGear?: SharedGearRecord;
    }
  | {
      readonly opId: string;
      readonly kind: 'deleted';
      readonly serverDrop?: SharedDropRecord;
      readonly serverGear?: SharedGearRecord;
    }
  | { readonly opId: string; readonly kind: 'changed' }
  | { readonly opId: string; readonly kind: 'not-found' }
  | { readonly opId: string; readonly kind: 'ended' }
  | { readonly opId: string; readonly kind: 'invalid'; readonly reason: string }
  | {
      readonly opId: string;
      readonly kind: 'dependency-failed';
      readonly failedOpId: string;
    };

export type SharedStatePatch = {
  readonly gearUpserts: readonly SharedGearRecord[];
  readonly dropUpserts: readonly SharedDropRecord[];
  readonly endedAt: number | null;
  readonly rev: number;
  readonly rosterRev: number;
  readonly nextPot: number;
  readonly nextNet: number;
  readonly dropCount: number;
  readonly totalDrops: number;
  readonly totalGear: number;
  readonly approxBytes: number;
};

export type SharedApplyOpOutcome = {
  readonly mutated: boolean;
  readonly result: SharedOpResult;
  readonly nextState: SharedConfirmedState;
  readonly patch?: SharedStatePatch;
};

export type SharedRemoteOp = {
  readonly rev: number;
  readonly opId: string;
  readonly actorId: string;
  readonly op: SharedOp;
};

export type SharedSessionMeta = {
  readonly sessionId: string;
  readonly hostUserId: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly rev: number;
  readonly memberRev: number;
  readonly rosterRev: number;
  readonly inviteCode: string;
  readonly inviteExpiresAt: number;
  readonly role: SharedRole;
  readonly membershipGen: number;
  readonly displayName: string;
  readonly memberCount: number;
};

export type SharedMember = {
  readonly userId: string;
  readonly displayName: string;
  readonly role: SharedRole;
  readonly joinedAt: number;
};

export type SharedOutboxOp = {
  readonly opId: string;
  readonly owner: string;
  readonly sessionId: string;
  readonly membershipGen: number;
  readonly op: SharedOp;
  readonly createdAt: number;
  readonly ackedRev?: number;
  readonly supersededAtRev?: number;
};

export type SharedConflict = {
  readonly id: string;
  readonly owner: string;
  readonly sessionId: string;
  readonly opId: string;
  readonly dropId?: string;
  readonly gearId?: string;
  readonly op: SharedOp;
  readonly localPatch?: EditDropPatch;
  readonly conflictedFields: readonly string[];
  readonly serverDrop?: SharedDropRecord;
  readonly serverGear?: SharedGearRecord;
  readonly createdAt: number;
};

export type SharedRecoveryReason =
  | 'ended'
  | 'left'
  | 'removed'
  | 'expired'
  | 'signed-out'
  | 'deleted'
  | 'rejected';

export type SharedRecoveryItem = {
  readonly id: string;
  readonly owner: string;
  readonly sessionId: string;
  readonly reason: SharedRecoveryReason;
  readonly opId: string;
  readonly op: SharedOp;
  readonly detail?: string;
  readonly createdAt: number;
};

export type SharedTransitionIntent =
  | {
      readonly kind: 'promote';
      readonly owner: string;
      readonly opId: string;
      readonly sessionId: string;
      readonly sourceSoloTripId: string | null;
      readonly createdAt: number;
    }
  | {
      readonly kind: 'join';
      readonly owner: string;
      readonly sessionId: string;
      readonly endSoloTripId: string | null;
      readonly replaceSessionId: string | null;
      readonly createdAt: number;
    };

export type SharedLocalState = {
  readonly owner: string | null;
  readonly session: SharedSessionMeta | null;
  readonly confirmed: SharedConfirmedState | null;
  readonly outbox: readonly SharedOutboxOp[];
  readonly pendingTransition: SharedTransitionIntent | null;
  readonly conflicts: readonly SharedConflict[];
  readonly recovery: readonly SharedRecoveryItem[];
  readonly archivedByOwner: Readonly<Record<string, readonly string[]>>;
  readonly ownedArchives: Readonly<Record<string, readonly string[]>>;
};

export const EMPTY_SHARED_STATE: SharedLocalState = {
  owner: null,
  session: null,
  confirmed: null,
  outbox: [],
  pendingTransition: null,
  conflicts: [],
  recovery: [],
  archivedByOwner: {},
  ownedArchives: {}
};

export type SharedHead =
  | {
      readonly kind: 'ok';
      readonly sessionId: string;
      readonly rev: number;
      readonly memberRev: number;
      readonly rosterRev: number;
      readonly endedAt: number | null;
      readonly memberCount: number;
      readonly role: SharedRole;
      readonly membershipGen: number;
      readonly inviteCode: string;
      readonly inviteExpiresAt: number;
      readonly latestOp: SharedRemoteOp | null;
    }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'unauthenticated' };

export type SharedSnapshotSession = {
  readonly sessionId: string;
  readonly hostUserId: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly rev: number;
  readonly memberRev: number;
  readonly rosterRev: number;
  readonly inviteCode: string;
  readonly inviteExpiresAt: number;
  readonly nextPot: number;
  readonly nextNet: number;
  readonly approxBytes: number;
  readonly role: SharedRole;
  readonly membershipGen: number;
  readonly displayName: string;
};

export type SharedSnapshotPage =
  | {
      readonly kind: 'ok';
      readonly session: SharedSnapshotSession;
      readonly gear: readonly SharedGearRecord[];
      readonly drops: readonly SharedDropRecord[];
      readonly nextCursor: string | null;
      readonly hasMore: boolean;
    }
  | { readonly kind: 'stale'; readonly rev: number }
  | { readonly kind: 'expired' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'unauthenticated' };

export type SharedApplyResult =
  | {
      readonly kind: 'ok';
      readonly rev: number;
      readonly results: readonly SharedOpResult[];
    }
  | { readonly kind: 'ended'; readonly rev: number }
  | { readonly kind: 'stale-membership'; readonly membershipGen: number }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'unauthenticated' };

const KindSchema = Schema.Literals(['pot', 'net']);
const RoleSchema = Schema.Literals(['host', 'member']);
const NoPositionSchema = Schema.NullOr(
  Schema.Literals(['denied', 'no-fix', 'skipped'])
);
const PositionSchema = Schema.Struct({
  lat: Schema.Finite,
  lon: Schema.Finite,
  accuracyM: Schema.Finite
});

export const SharedMoveSchema = Schema.Struct({
  moveId: Schema.String,
  placedAt: Schema.Finite,
  position: Schema.NullOr(PositionSchema),
  noPosition: NoPositionSchema,
  bait: Schema.optionalKey(Schema.String),
  depthFt: Schema.optionalKey(Schema.NullOr(Schema.Finite))
});

export const SharedFieldRevsSchema = Schema.Struct({
  label: Schema.Finite,
  bait: Schema.Finite,
  depthFt: Schema.Finite,
  notes: Schema.Finite,
  catch: Schema.Finite,
  retrieval: Schema.Finite,
  placement: Schema.Finite
});

export const SharedGearSchema = Schema.Struct({
  gearId: Schema.String,
  code: Schema.optionalKey(Schema.String),
  codeKey: Schema.optionalKey(Schema.String),
  kind: KindSchema,
  number: Schema.Finite,
  inRoster: Schema.Boolean,
  deleted: Schema.Boolean,
  kindRev: Schema.Finite,
  rev: Schema.Finite,
  updatedBy: Schema.String
});

export const SharedDropSchema = Schema.Struct({
  dropId: Schema.String,
  gearId: Schema.String,
  placedAt: Schema.Finite,
  position: Schema.NullOr(PositionSchema),
  noPosition: NoPositionSchema,
  label: Schema.String,
  bait: Schema.String,
  depthFt: Schema.NullOr(Schema.Finite),
  notes: Schema.String,
  liftId: Schema.optionalKey(Schema.String),
  liftedAt: Schema.optionalKey(Schema.Finite),
  collectedAt: Schema.NullOr(Schema.Finite),
  catch: Schema.NullOr(Catch),
  undoneLiftIds: Schema.optionalKey(Schema.Array(Schema.String)),
  moves: Schema.optionalKey(Schema.Array(SharedMoveSchema)),
  deleted: Schema.Boolean,
  active: Schema.Boolean,
  fieldRevs: SharedFieldRevsSchema,
  rev: Schema.Finite,
  createdBy: Schema.String,
  createdOpId: Schema.String,
  createdRev: Schema.Finite,
  lastRetrievalOpId: Schema.optionalKey(Schema.String),
  lastRetrievalBy: Schema.optionalKey(Schema.String),
  lastRetrievalRev: Schema.optionalKey(Schema.Finite),
  lastMoveId: Schema.optionalKey(Schema.String),
  lastMoveOpId: Schema.optionalKey(Schema.String),
  lastMoveBy: Schema.optionalKey(Schema.String),
  lastMoveRev: Schema.optionalKey(Schema.Finite),
  updatedBy: Schema.String
});

const EditDropPatchSchema = Schema.Struct({
  label: Schema.optionalKey(Schema.String),
  bait: Schema.optionalKey(Schema.String),
  depthFt: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  notes: Schema.optionalKey(Schema.String),
  catch: Schema.optionalKey(Schema.NullOr(Catch))
});

const EditDropBaseRevsSchema = Schema.Struct({
  label: Schema.optionalKey(Schema.Finite),
  bait: Schema.optionalKey(Schema.Finite),
  depthFt: Schema.optionalKey(Schema.Finite),
  notes: Schema.optionalKey(Schema.Finite),
  catch: Schema.optionalKey(Schema.Finite)
});

export const SharedOpSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('placeDrop'),
    dropId: Schema.String,
    gearId: Schema.String,
    kind: KindSchema,
    code: Schema.optionalKey(Schema.String),
    expectedNumber: Schema.optionalKey(Schema.Finite),
    placedAt: Schema.Finite,
    position: Schema.NullOr(PositionSchema),
    noPosition: NoPositionSchema,
    label: Schema.String,
    bait: Schema.String,
    depthFt: Schema.NullOr(Schema.Finite),
    notes: Schema.String
  }),
  Schema.Struct({
    type: Schema.Literal('editDrop'),
    dropId: Schema.String,
    patch: EditDropPatchSchema,
    baseFieldRevs: EditDropBaseRevsSchema
  }),
  Schema.Struct({
    type: Schema.Literal('changeKind'),
    dropId: Schema.String,
    kind: KindSchema,
    expectedKindRev: Schema.Finite
  }),
  Schema.Struct({
    type: Schema.Literal('reassignDrop'),
    dropId: Schema.String,
    targetCode: Schema.String,
    swapDropId: Schema.NullOr(Schema.String),
    newGearId: Schema.optionalKey(Schema.String)
  }),
  Schema.Struct({
    type: Schema.Literal('collectDrop'),
    dropId: Schema.String,
    at: Schema.Finite
  }),
  Schema.Struct({
    type: Schema.Literal('bringAboard'),
    dropId: Schema.String,
    liftId: Schema.String,
    at: Schema.Finite
  }),
  Schema.Struct({
    type: Schema.Literal('moveDrop'),
    dropId: Schema.String,
    moveId: Schema.String,
    at: Schema.Finite,
    position: PositionSchema
  }),
  Schema.Struct({
    type: Schema.Literal('deleteDrop'),
    dropId: Schema.String
  }),
  Schema.Struct({
    type: Schema.Literal('restoreDrop'),
    dropId: Schema.String
  }),
  Schema.Struct({
    type: Schema.Literal('undoDrop'),
    dropId: Schema.String,
    originalOpId: Schema.String
  }),
  Schema.Struct({
    type: Schema.Literal('undoRetrieval'),
    dropId: Schema.String,
    originalOpId: Schema.String
  }),
  Schema.Struct({
    type: Schema.Literal('undoMove'),
    dropId: Schema.String,
    originalOpId: Schema.String,
    moveId: Schema.String
  }),
  Schema.Struct({
    type: Schema.Literal('upsertRosterGear'),
    gearId: Schema.String,
    code: Schema.String,
    kind: KindSchema
  }),
  Schema.Struct({
    type: Schema.Literal('renameRosterGear'),
    gearId: Schema.String,
    code: Schema.String,
    kind: Schema.optionalKey(KindSchema),
    expectedRev: Schema.optionalKey(Schema.Finite)
  }),
  Schema.Struct({
    type: Schema.Literal('removeRosterGear'),
    gearId: Schema.String
  }),
  Schema.Struct({
    type: Schema.Literal('endSession'),
    endedAt: Schema.Finite
  })
]);

export const SharedRemoteOpSchema = Schema.Struct({
  rev: Schema.Finite,
  opId: Schema.String,
  actorId: Schema.String,
  op: SharedOpSchema
});

export const SharedOpResultSchema = Schema.Union([
  Schema.Struct({
    opId: Schema.String,
    kind: Schema.Literal('ok'),
    rev: Schema.Finite,
    dropId: Schema.optionalKey(Schema.String),
    gearId: Schema.optionalKey(Schema.String),
    number: Schema.optionalKey(Schema.Finite),
    renumbered: Schema.optionalKey(Schema.Boolean),
    detached: Schema.optionalKey(Schema.Boolean),
    noop: Schema.optionalKey(Schema.Boolean)
  }),
  Schema.Struct({
    opId: Schema.String,
    kind: Schema.Literal('conflict'),
    conflictedFields: Schema.Array(Schema.String),
    serverDrop: Schema.optionalKey(SharedDropSchema),
    serverGear: Schema.optionalKey(SharedGearSchema)
  }),
  Schema.Struct({
    opId: Schema.String,
    kind: Schema.Literal('deleted'),
    serverDrop: Schema.optionalKey(SharedDropSchema),
    serverGear: Schema.optionalKey(SharedGearSchema)
  }),
  Schema.Struct({ opId: Schema.String, kind: Schema.Literal('changed') }),
  Schema.Struct({ opId: Schema.String, kind: Schema.Literal('not-found') }),
  Schema.Struct({ opId: Schema.String, kind: Schema.Literal('ended') }),
  Schema.Struct({
    opId: Schema.String,
    kind: Schema.Literal('invalid'),
    reason: Schema.String
  }),
  Schema.Struct({
    opId: Schema.String,
    kind: Schema.Literal('dependency-failed'),
    failedOpId: Schema.String
  })
]);

export const SharedMemberSchema = Schema.Struct({
  userId: Schema.String,
  displayName: Schema.String,
  role: RoleSchema,
  joinedAt: Schema.Finite
});

export const SharedSnapshotSessionSchema = Schema.Struct({
  sessionId: Schema.String,
  hostUserId: Schema.String,
  startedAt: Schema.Finite,
  endedAt: Schema.NullOr(Schema.Finite),
  rev: Schema.Finite,
  memberRev: Schema.Finite,
  rosterRev: Schema.Finite,
  inviteCode: Schema.String,
  inviteExpiresAt: Schema.Finite,
  nextPot: Schema.Finite,
  nextNet: Schema.Finite,
  approxBytes: Schema.Finite,
  role: RoleSchema,
  membershipGen: Schema.Finite,
  displayName: Schema.String
});

export const SharedSnapshotOkSchema = Schema.Struct({
  kind: Schema.Literal('ok'),
  session: SharedSnapshotSessionSchema,
  gear: Schema.Array(SharedGearSchema),
  drops: Schema.Array(SharedDropSchema),
  nextCursor: Schema.NullOr(Schema.String),
  hasMore: Schema.Boolean
});

export const SharedSnapshotPageSchema = Schema.Union([
  SharedSnapshotOkSchema,
  Schema.Struct({ kind: Schema.Literal('stale'), rev: Schema.Finite }),
  Schema.Struct({ kind: Schema.Literal('expired') }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('left') }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  Schema.Struct({ kind: Schema.Literal('unauthenticated') })
]);

export const SharedHeadSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    sessionId: Schema.String,
    rev: Schema.Finite,
    memberRev: Schema.Finite,
    rosterRev: Schema.Finite,
    endedAt: Schema.NullOr(Schema.Finite),
    memberCount: Schema.Finite,
    role: RoleSchema,
    membershipGen: Schema.Finite,
    inviteCode: Schema.String,
    inviteExpiresAt: Schema.Finite,
    latestOp: Schema.NullOr(SharedRemoteOpSchema)
  }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('left') }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  Schema.Struct({ kind: Schema.Literal('unauthenticated') })
]);

export const SharedApplyResultSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    rev: Schema.Finite,
    results: Schema.Array(SharedOpResultSchema)
  }),
  Schema.Struct({ kind: Schema.Literal('ended'), rev: Schema.Finite }),
  Schema.Struct({
    kind: Schema.Literal('stale-membership'),
    membershipGen: Schema.Finite
  }),
  Schema.Struct({ kind: Schema.Literal('removed') }),
  Schema.Struct({ kind: Schema.Literal('left') }),
  Schema.Struct({ kind: Schema.Literal('not-found') }),
  Schema.Struct({ kind: Schema.Literal('invalid'), reason: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('unauthenticated') })
]);

const SharedSessionMetaSchema = Schema.Struct({
  sessionId: Schema.String,
  hostUserId: Schema.String,
  startedAt: Schema.Finite,
  endedAt: Schema.NullOr(Schema.Finite),
  rev: Schema.Finite,
  memberRev: Schema.Finite,
  rosterRev: Schema.Finite,
  inviteCode: Schema.String,
  inviteExpiresAt: Schema.Finite,
  role: RoleSchema,
  membershipGen: Schema.Finite,
  displayName: Schema.String,
  memberCount: Schema.Finite
});

const SharedConfirmedStateSchema = Schema.Struct({
  sessionId: Schema.String,
  hostUserId: Schema.String,
  startedAt: Schema.Finite,
  endedAt: Schema.NullOr(Schema.Finite),
  rev: Schema.Finite,
  rosterRev: Schema.Finite,
  nextPot: Schema.Finite,
  nextNet: Schema.Finite,
  dropCount: Schema.Finite,
  totalDrops: Schema.Finite,
  totalGear: Schema.Finite,
  approxBytes: Schema.Finite,
  gear: Schema.Record(Schema.String, SharedGearSchema),
  drops: Schema.Record(Schema.String, SharedDropSchema)
});

const SharedOutboxOpSchema = Schema.Struct({
  opId: Schema.String,
  owner: Schema.String,
  sessionId: Schema.String,
  membershipGen: Schema.Finite,
  op: SharedOpSchema,
  createdAt: Schema.Finite,
  ackedRev: Schema.optionalKey(Schema.Finite),
  supersededAtRev: Schema.optionalKey(Schema.Finite)
});

const SharedConflictSchema = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  sessionId: Schema.String,
  opId: Schema.String,
  dropId: Schema.optionalKey(Schema.String),
  gearId: Schema.optionalKey(Schema.String),
  op: SharedOpSchema,
  localPatch: Schema.optionalKey(EditDropPatchSchema),
  conflictedFields: Schema.Array(Schema.String),
  serverDrop: Schema.optionalKey(SharedDropSchema),
  serverGear: Schema.optionalKey(SharedGearSchema),
  createdAt: Schema.Finite
});

const SharedRecoveryReasonSchema = Schema.Literals([
  'ended',
  'left',
  'removed',
  'expired',
  'signed-out',
  'deleted',
  'rejected'
]);

const SharedRecoveryItemSchema = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  sessionId: Schema.String,
  reason: SharedRecoveryReasonSchema,
  opId: Schema.String,
  op: SharedOpSchema,
  detail: Schema.optionalKey(Schema.String),
  createdAt: Schema.Finite
});

const SharedTransitionIntentSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('promote'),
    owner: Schema.String,
    opId: Schema.String,
    sessionId: Schema.String,
    sourceSoloTripId: Schema.NullOr(Schema.String),
    createdAt: Schema.Finite
  }),
  Schema.Struct({
    kind: Schema.Literal('join'),
    owner: Schema.String,
    sessionId: Schema.String,
    endSoloTripId: Schema.NullOr(Schema.String),
    replaceSessionId: Schema.NullOr(Schema.String),
    createdAt: Schema.Finite
  })
]);

export const SharedLocalStateSchema = Schema.Struct({
  owner: Schema.NullOr(Schema.String),
  session: Schema.NullOr(SharedSessionMetaSchema),
  confirmed: Schema.NullOr(SharedConfirmedStateSchema),
  outbox: Schema.Array(SharedOutboxOpSchema),
  pendingTransition: Schema.NullOr(SharedTransitionIntentSchema),
  conflicts: Schema.Array(SharedConflictSchema),
  recovery: Schema.Array(SharedRecoveryItemSchema),
  archivedByOwner: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  ownedArchives: Schema.Record(Schema.String, Schema.Array(Schema.String))
});

export const decodeSharedLocalState = Schema.decodeUnknownResult(
  SharedLocalStateSchema
);

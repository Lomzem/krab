import {
  isSoakAdjustment,
  validAlarm,
  validCorrection,
  type SoakFields,
  type AdjustSoakOp
} from '#lib/shared/soak.js';
import { Result } from 'effect';
import {
  EDITABLE_FIELDS,
  EMPTY_GUEST_STATE,
  EMPTY_SHARED_STATE,
  INVITE_ALPHABET,
  SESSION_BASE_BYTES,
  SHARED_LIMITS,
  ZERO_FIELD_REVS,
  type GuestAuthArg,
  type GuestCredential,
  type GuestJoinArg,
  type GuestStorageState,
  type GuestSummary,
  type PendingGuestRevocation,
  type PreparedGuestJoin
} from './shared-projection';
import type { Catch, Kind, NoPosition, Position } from './types';

export {
  EDITABLE_FIELDS,
  EMPTY_GUEST_STATE,
  EMPTY_SHARED_STATE,
  INVITE_ALPHABET,
  SESSION_BASE_BYTES,
  SHARED_LIMITS,
  ZERO_FIELD_REVS,
  type GuestAuthArg,
  type GuestCredential,
  type GuestJoinArg,
  type GuestStorageState,
  type GuestSummary,
  type PendingGuestRevocation,
  type PreparedGuestJoin
};

export type SharedNoPosition = NoPosition | null;
export type SharedRole = 'host' | 'member';
export type SharedMemberStatus = 'active' | 'left' | 'removed';
export type SharedEditableField =
  | 'label'
  | 'bait'
  | 'depthFt'
  | 'notes'
  | 'catch';

export type SharedMove = SoakFields & {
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

export type SharedDropRecord = SoakFields & {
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
  | AdjustSoakOp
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
  readonly recentOpIds?: readonly string[];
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
  readonly dropName?: string;
  readonly createdAt: number;
};

export type SharedTransitionIntent =
  | {
      readonly kind: 'promote';
      readonly owner: string;
      readonly opId: string;
      readonly sessionId: string;
      readonly sourceSoloTripId: string | null;
      readonly sourceDropIds?: readonly string[];
      readonly sending?: boolean;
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
  | { readonly kind: 'expired' }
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

export type SharedSnapshotOk = {
  readonly kind: 'ok';
  readonly session: SharedSnapshotSession;
  readonly gear: readonly SharedGearRecord[];
  readonly drops: readonly SharedDropRecord[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
};

export type SharedSnapshotPage =
  | SharedSnapshotOk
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
  | { readonly kind: 'rate-limited'; readonly retryAfterMs: number }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'unauthenticated' };

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isOpt = (v: unknown, check: (x: unknown) => boolean): boolean =>
  v === undefined || check(v);
const isNullOr = (v: unknown, check: (x: unknown) => boolean): boolean =>
  v === null || check(v);
const isArr = <T>(v: unknown, check: (x: unknown) => x is T): v is T[] =>
  Array.isArray(v) && v.every(check);
const isRecordOf = <T>(
  v: unknown,
  check: (x: unknown) => x is T
): v is Record<string, T> => isRec(v) && Object.values(v).every(check);
const isKind = (v: unknown): v is Kind => v === 'pot' || v === 'net';
const isRole = (v: unknown): v is SharedRole => v === 'host' || v === 'member';
const isNoPos = (v: unknown): v is SharedNoPosition =>
  v === null || v === 'denied' || v === 'no-fix' || v === 'skipped';
const isPos = (v: unknown): v is Position =>
  isRec(v) && isNum(v.lat) && isNum(v.lon) && isNum(v.accuracyM);
const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isSpecies = (v: unknown): boolean =>
  isRec(v) && isCount(v.kept) && isCount(v.released);
const isCatchVal = (v: unknown): v is Catch =>
  isRec(v) &&
  isSpecies(v.dungeness) &&
  isSpecies(v.rock) &&
  (v.unspecified === undefined || isSpecies(v.unspecified));

const isMove = (v: unknown): v is SharedMove =>
  isRec(v) &&
  isStr(v.moveId) &&
  isNum(v.placedAt) &&
  isNullOr(v.position, isPos) &&
  isNoPos(v.noPosition) &&
  isOpt(v.placementId, isStr) &&
  isOpt(v.alarm, validAlarm) &&
  isOpt(v.correction, validCorrection) &&
  isOpt(v.bait, isStr) &&
  (v.depthFt === undefined || isNullOr(v.depthFt, isNum));

const isFieldRevs = (v: unknown): v is SharedFieldRevs =>
  isRec(v) &&
  isNum(v.label) &&
  isNum(v.bait) &&
  isNum(v.depthFt) &&
  isNum(v.notes) &&
  isNum(v.catch) &&
  isNum(v.retrieval) &&
  isNum(v.placement);

const isGear = (v: unknown): v is SharedGearRecord =>
  isRec(v) &&
  isStr(v.gearId) &&
  isOpt(v.code, isStr) &&
  isOpt(v.codeKey, isStr) &&
  isKind(v.kind) &&
  isNum(v.number) &&
  isBool(v.inRoster) &&
  isBool(v.deleted) &&
  isNum(v.kindRev) &&
  isNum(v.rev) &&
  isStr(v.updatedBy);

const isDrop = (v: unknown): v is SharedDropRecord =>
  isRec(v) &&
  isStr(v.dropId) &&
  isStr(v.gearId) &&
  isNum(v.placedAt) &&
  isNullOr(v.position, isPos) &&
  isNoPos(v.noPosition) &&
  isOpt(v.placementId, isStr) &&
  isOpt(v.alarm, validAlarm) &&
  isOpt(v.correction, validCorrection) &&
  isStr(v.label) &&
  isStr(v.bait) &&
  isNullOr(v.depthFt, isNum) &&
  isStr(v.notes) &&
  isOpt(v.liftId, isStr) &&
  isOpt(v.liftedAt, isNum) &&
  isNullOr(v.collectedAt, isNum) &&
  isNullOr(v.catch, isCatchVal) &&
  (v.undoneLiftIds === undefined || isArr(v.undoneLiftIds, isStr)) &&
  (v.moves === undefined || isArr(v.moves, isMove)) &&
  isBool(v.deleted) &&
  isBool(v.active) &&
  isFieldRevs(v.fieldRevs) &&
  isNum(v.rev) &&
  isStr(v.createdBy) &&
  isStr(v.createdOpId) &&
  isNum(v.createdRev) &&
  isOpt(v.lastRetrievalOpId, isStr) &&
  isOpt(v.lastRetrievalBy, isStr) &&
  isOpt(v.lastRetrievalRev, isNum) &&
  isOpt(v.lastMoveId, isStr) &&
  isOpt(v.lastMoveOpId, isStr) &&
  isOpt(v.lastMoveBy, isStr) &&
  isOpt(v.lastMoveRev, isNum) &&
  isStr(v.updatedBy);

const isEditPatch = (v: unknown): v is EditDropPatch =>
  isRec(v) &&
  isOpt(v.label, isStr) &&
  isOpt(v.bait, isStr) &&
  (v.depthFt === undefined || isNullOr(v.depthFt, isNum)) &&
  isOpt(v.notes, isStr) &&
  (v.catch === undefined || isNullOr(v.catch, isCatchVal));

const isEditBaseRevs = (v: unknown): v is EditDropBaseRevs =>
  isRec(v) &&
  isOpt(v.label, isNum) &&
  isOpt(v.bait, isNum) &&
  isOpt(v.depthFt, isNum) &&
  isOpt(v.notes, isNum) &&
  isOpt(v.catch, isNum);

const isOp = (v: unknown): v is SharedOp => {
  if (!isRec(v) || !isStr(v.type)) return false;
  switch (v.type) {
    case 'placeDrop':
      return (
        isStr(v.dropId) &&
        isStr(v.gearId) &&
        isKind(v.kind) &&
        isOpt(v.code, isStr) &&
        isOpt(v.expectedNumber, isNum) &&
        isNum(v.placedAt) &&
        isNullOr(v.position, isPos) &&
        isNoPos(v.noPosition) &&
        isStr(v.label) &&
        isStr(v.bait) &&
        isNullOr(v.depthFt, isNum) &&
        isStr(v.notes)
      );
    case 'adjustSoak':
      return isSoakAdjustment(v);
    case 'editDrop':
      return (
        isStr(v.dropId) &&
        isEditPatch(v.patch) &&
        isEditBaseRevs(v.baseFieldRevs)
      );
    case 'changeKind':
      return isStr(v.dropId) && isKind(v.kind) && isNum(v.expectedKindRev);
    case 'reassignDrop':
      return (
        isStr(v.dropId) &&
        isStr(v.targetCode) &&
        isNullOr(v.swapDropId, isStr) &&
        isOpt(v.newGearId, isStr)
      );
    case 'collectDrop':
      return isStr(v.dropId) && isNum(v.at);
    case 'bringAboard':
      return isStr(v.dropId) && isStr(v.liftId) && isNum(v.at);
    case 'moveDrop':
      return (
        isStr(v.dropId) && isStr(v.moveId) && isNum(v.at) && isPos(v.position)
      );
    case 'deleteDrop':
    case 'restoreDrop':
      return isStr(v.dropId);
    case 'undoDrop':
    case 'undoRetrieval':
      return isStr(v.dropId) && isStr(v.originalOpId);
    case 'undoMove':
      return isStr(v.dropId) && isStr(v.originalOpId) && isStr(v.moveId);
    case 'upsertRosterGear':
      return isStr(v.gearId) && isStr(v.code) && isKind(v.kind);
    case 'renameRosterGear':
      return (
        isStr(v.gearId) &&
        isStr(v.code) &&
        isOpt(v.kind, isKind) &&
        isOpt(v.expectedRev, isNum)
      );
    case 'removeRosterGear':
      return isStr(v.gearId);
    case 'endSession':
      return isNum(v.endedAt);
    default:
      return false;
  }
};

export const isSharedRemoteOp = (v: unknown): v is SharedRemoteOp =>
  isRec(v) && isNum(v.rev) && isStr(v.opId) && isStr(v.actorId) && isOp(v.op);

const isOpResult = (v: unknown): v is SharedOpResult => {
  if (!isRec(v) || !isStr(v.opId) || !isStr(v.kind)) return false;
  switch (v.kind) {
    case 'ok':
      return (
        isNum(v.rev) &&
        isOpt(v.dropId, isStr) &&
        isOpt(v.gearId, isStr) &&
        isOpt(v.number, isNum) &&
        isOpt(v.renumbered, isBool) &&
        isOpt(v.detached, isBool) &&
        isOpt(v.noop, isBool)
      );
    case 'conflict':
      return (
        isArr(v.conflictedFields, isStr) &&
        isOpt(v.serverDrop, isDrop) &&
        isOpt(v.serverGear, isGear)
      );
    case 'deleted':
      return isOpt(v.serverDrop, isDrop) && isOpt(v.serverGear, isGear);
    case 'changed':
    case 'not-found':
    case 'ended':
      return true;
    case 'invalid':
      return isStr(v.reason);
    case 'dependency-failed':
      return isStr(v.failedOpId);
    default:
      return false;
  }
};

export const isSharedMember = (v: unknown): v is SharedMember =>
  isRec(v) &&
  isStr(v.userId) &&
  isStr(v.displayName) &&
  isRole(v.role) &&
  isNum(v.joinedAt);

const isSnapshotSession = (v: unknown): v is SharedSnapshotSession =>
  isRec(v) &&
  isStr(v.sessionId) &&
  isStr(v.hostUserId) &&
  isNum(v.startedAt) &&
  isNullOr(v.endedAt, isNum) &&
  isNum(v.rev) &&
  isNum(v.memberRev) &&
  isNum(v.rosterRev) &&
  isStr(v.inviteCode) &&
  isNum(v.inviteExpiresAt) &&
  isNum(v.nextPot) &&
  isNum(v.nextNet) &&
  isNum(v.approxBytes) &&
  isRole(v.role) &&
  isNum(v.membershipGen) &&
  isStr(v.displayName);

export const isSharedSnapshotOk = (v: unknown): v is SharedSnapshotOk =>
  isRec(v) &&
  v.kind === 'ok' &&
  isSnapshotSession(v.session) &&
  isArr(v.gear, isGear) &&
  isArr(v.drops, isDrop) &&
  isNullOr(v.nextCursor, isStr) &&
  isBool(v.hasMore);

const isSessionMeta = (v: unknown): v is SharedSessionMeta =>
  isRec(v) &&
  isOpt(v.recentOpIds, isStrArr) &&
  isStr(v.sessionId) &&
  isStr(v.hostUserId) &&
  isNum(v.startedAt) &&
  isNullOr(v.endedAt, isNum) &&
  isNum(v.rev) &&
  isNum(v.memberRev) &&
  isNum(v.rosterRev) &&
  isStr(v.inviteCode) &&
  isNum(v.inviteExpiresAt) &&
  isRole(v.role) &&
  isNum(v.membershipGen) &&
  isStr(v.displayName) &&
  isNum(v.memberCount);

const isConfirmed = (v: unknown): v is SharedConfirmedState =>
  isRec(v) &&
  isStr(v.sessionId) &&
  isStr(v.hostUserId) &&
  isNum(v.startedAt) &&
  isNullOr(v.endedAt, isNum) &&
  isNum(v.rev) &&
  isNum(v.rosterRev) &&
  isNum(v.nextPot) &&
  isNum(v.nextNet) &&
  isNum(v.dropCount) &&
  isNum(v.totalDrops) &&
  isNum(v.totalGear) &&
  isNum(v.approxBytes) &&
  isRecordOf(v.gear, isGear) &&
  isRecordOf(v.drops, isDrop);

const isOutboxOp = (v: unknown): v is SharedOutboxOp =>
  isRec(v) &&
  isStr(v.opId) &&
  isStr(v.owner) &&
  isStr(v.sessionId) &&
  isNum(v.membershipGen) &&
  isOp(v.op) &&
  isNum(v.createdAt) &&
  isOpt(v.ackedRev, isNum) &&
  isOpt(v.supersededAtRev, isNum);

const isConflict = (v: unknown): v is SharedConflict =>
  isRec(v) &&
  isStr(v.id) &&
  isStr(v.owner) &&
  isStr(v.sessionId) &&
  isStr(v.opId) &&
  isOpt(v.dropId, isStr) &&
  isOpt(v.gearId, isStr) &&
  isOp(v.op) &&
  isOpt(v.localPatch, isEditPatch) &&
  isArr(v.conflictedFields, isStr) &&
  isOpt(v.serverDrop, isDrop) &&
  isOpt(v.serverGear, isGear) &&
  isNum(v.createdAt);

const RECOVERY_REASONS = new Set([
  'ended',
  'left',
  'removed',
  'expired',
  'signed-out',
  'deleted',
  'rejected'
]);

const isRecovery = (v: unknown): v is SharedRecoveryItem =>
  isRec(v) &&
  isStr(v.id) &&
  isStr(v.owner) &&
  isStr(v.sessionId) &&
  isStr(v.reason) &&
  RECOVERY_REASONS.has(v.reason) &&
  isStr(v.opId) &&
  isOp(v.op) &&
  isOpt(v.detail, isStr) &&
  isOpt(v.dropName, isStr) &&
  isNum(v.createdAt);

const isTransition = (v: unknown): v is SharedTransitionIntent => {
  if (
    !isRec(v) ||
    !isStr(v.owner) ||
    !isStr(v.sessionId) ||
    !isNum(v.createdAt)
  )
    return false;
  if (v.kind === 'promote') {
    return (
      isStr(v.opId) &&
      isNullOr(v.sourceSoloTripId, isStr) &&
      (v.sourceDropIds === undefined || isArr(v.sourceDropIds, isStr)) &&
      isOpt(v.sending, isBool)
    );
  }
  if (v.kind === 'join') {
    return (
      isNullOr(v.endSoloTripId, isStr) && isNullOr(v.replaceSessionId, isStr)
    );
  }
  return false;
};

const isStrArr = (v: unknown): v is string[] => isArr(v, isStr);

const isLocalState = (v: unknown): v is SharedLocalState =>
  isRec(v) &&
  isNullOr(v.owner, isStr) &&
  isNullOr(v.session, isSessionMeta) &&
  isNullOr(v.confirmed, isConfirmed) &&
  isArr(v.outbox, isOutboxOp) &&
  isNullOr(v.pendingTransition, isTransition) &&
  isArr(v.conflicts, isConflict) &&
  isArr(v.recovery, isRecovery) &&
  isRecordOf(v.archivedByOwner, isStrArr) &&
  isRecordOf(v.ownedArchives, isStrArr);

export const decodeSharedLocalState = (
  raw: unknown
): Result.Result<SharedLocalState, string> =>
  isLocalState(raw) ? Result.succeed(raw) : Result.fail('invalid-shared-state');

export const decodeSharedHead = (
  raw: unknown
): Result.Result<SharedHead, string> => {
  if (!isRec(raw) || !isStr(raw.kind)) return Result.fail('invalid-head');
  if (
    raw.kind === 'removed' ||
    raw.kind === 'left' ||
    raw.kind === 'expired' ||
    raw.kind === 'not-found' ||
    raw.kind === 'unauthenticated'
  ) {
    return Result.succeed(raw as SharedHead);
  }
  if (
    raw.kind === 'ok' &&
    isStr(raw.sessionId) &&
    isNum(raw.rev) &&
    isNum(raw.memberRev) &&
    isNum(raw.rosterRev) &&
    isNullOr(raw.endedAt, isNum) &&
    isNum(raw.memberCount) &&
    isRole(raw.role) &&
    isNum(raw.membershipGen) &&
    isStr(raw.inviteCode) &&
    isNum(raw.inviteExpiresAt) &&
    isNullOr(raw.latestOp, isSharedRemoteOp)
  ) {
    return Result.succeed(raw as SharedHead);
  }
  return Result.fail('invalid-head');
};

export const decodeSharedSnapshotPage = (
  raw: unknown
): Result.Result<SharedSnapshotPage, string> => {
  if (!isRec(raw) || !isStr(raw.kind)) return Result.fail('invalid-snapshot');
  if (isSharedSnapshotOk(raw)) return Result.succeed(raw);
  if (raw.kind === 'stale' && isNum(raw.rev)) {
    return Result.succeed(raw as SharedSnapshotPage);
  }
  if (
    raw.kind === 'expired' ||
    raw.kind === 'removed' ||
    raw.kind === 'left' ||
    raw.kind === 'not-found' ||
    raw.kind === 'unauthenticated'
  ) {
    return Result.succeed(raw as SharedSnapshotPage);
  }
  return Result.fail('invalid-snapshot');
};

export const decodeSharedApplyResult = (
  raw: unknown
): Result.Result<SharedApplyResult, string> => {
  if (!isRec(raw) || !isStr(raw.kind)) return Result.fail('invalid-apply');
  if (raw.kind === 'ok' && isNum(raw.rev) && isArr(raw.results, isOpResult)) {
    return Result.succeed(raw as SharedApplyResult);
  }
  if (raw.kind === 'ended' && isNum(raw.rev)) {
    return Result.succeed(raw as SharedApplyResult);
  }
  if (raw.kind === 'stale-membership' && isNum(raw.membershipGen)) {
    return Result.succeed(raw as SharedApplyResult);
  }
  if (raw.kind === 'rate-limited' && isNum(raw.retryAfterMs)) {
    return Result.succeed(raw as SharedApplyResult);
  }
  if (raw.kind === 'invalid' && isStr(raw.reason)) {
    return Result.succeed(raw as SharedApplyResult);
  }
  if (
    raw.kind === 'removed' ||
    raw.kind === 'left' ||
    raw.kind === 'not-found' ||
    raw.kind === 'unauthenticated'
  ) {
    return Result.succeed(raw as SharedApplyResult);
  }
  return Result.fail('invalid-apply');
};

import { gearCodeKey } from './gear';
import {
  EDITABLE_FIELDS,
  INVITE_ALPHABET,
  SESSION_BASE_BYTES,
  SHARED_LIMITS,
  ZERO_FIELD_REVS,
  type BringAboardOp,
  type ChangeKindOp,
  type CollectDropOp,
  type DeleteDropOp,
  type EditDropOp,
  type EndSessionOp,
  type MoveDropOp,
  type PlaceDropOp,
  type ReassignDropOp,
  type RemoveRosterGearOp,
  type RenameRosterGearOp,
  type RestoreDropOp,
  type SharedApplyOpOutcome,
  type SharedConfirmedState,
  type SharedDropRecord,
  type SharedEditableField,
  type SharedFieldRevs,
  type SharedGearRecord,
  type SharedMove,
  type SharedNoPosition,
  type SharedOp,
  type SharedOpMeta,
  type SharedOpResult,
  type SharedOutboxOp,
  type SharedSnapshotSession,
  type SharedStatePatch,
  type UndoDropOp,
  type UndoMoveOp,
  type UndoRetrievalOp,
  type UpsertRosterGearOp
} from './shared-types';
import type {
  Catch,
  Drop,
  Gear,
  Kind,
  Placement,
  Position,
  SpeciesCatch,
  Trip
} from './types';

export const normalizeInviteCode = (raw: string): string | null => {
  const cleaned = raw.replaceAll(/[\s-]+/g, '').toUpperCase();
  if (cleaned.length !== SHARED_LIMITS.inviteCodeLength) return null;
  for (let i = 0; i < cleaned.length; i += 1) {
    if (!INVITE_ALPHABET.includes(cleaned.charAt(i))) return null;
  }
  return cleaned;
};

const hasControlChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};

export const sanitizeDisplayName = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > SHARED_LIMITS.maxDisplayNameChars ||
    trimmed.includes('@') ||
    hasControlChar(trimmed)
  ) {
    return null;
  }
  return trimmed;
};

export const utf8ByteLength = (text: string): number => {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
};

export const gearRecordBytes = (gear: SharedGearRecord): number =>
  utf8ByteLength(JSON.stringify(gear));

export const dropRecordBytes = (drop: SharedDropRecord): number =>
  utf8ByteLength(JSON.stringify(drop));

const definedGear = (state: SharedConfirmedState): SharedGearRecord[] =>
  Object.values(state.gear).filter(
    (item): item is SharedGearRecord => item !== undefined
  );

const definedDrops = (state: SharedConfirmedState): SharedDropRecord[] =>
  Object.values(state.drops).filter(
    (item): item is SharedDropRecord => item !== undefined
  );

export const estimateSessionBytes = (state: SharedConfirmedState): number => {
  let total = SESSION_BASE_BYTES;
  for (const gear of definedGear(state)) total += gearRecordBytes(gear);
  for (const drop of definedDrops(state)) total += dropRecordBytes(drop);
  return total;
};

const canonicalize = (value: unknown): string => {
  if (value === null) return 'null';
  if (typeof value === 'number')
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalize(entry)}`);
  return `{${entries.join(',')}}`;
};

export const sameSharedOp = (a: SharedOp, b: SharedOp): boolean =>
  canonicalize(a) === canonicalize(b);

export const isValidId = (value: string): boolean =>
  value.length > 0 && value.length <= SHARED_LIMITS.maxIdChars;

const isFiniteNum = (value: number): boolean => Number.isFinite(value);

const isNonNegInt = (value: number): boolean =>
  Number.isInteger(value) && value >= 0;

export const isValidPosition = (position: Position): boolean =>
  isFiniteNum(position.lat) &&
  position.lat >= -90 &&
  position.lat <= 90 &&
  isFiniteNum(position.lon) &&
  position.lon >= -180 &&
  position.lon <= 180 &&
  isFiniteNum(position.accuracyM) &&
  position.accuracyM >= 0;

export const isValidLocated = (
  position: Position | null,
  noPosition: SharedNoPosition
): boolean => {
  if (position !== null)
    return noPosition === null && isValidPosition(position);
  return (
    noPosition === 'denied' ||
    noPosition === 'no-fix' ||
    noPosition === 'skipped'
  );
};

export const isValidDepth = (depthFt: number | null): boolean =>
  depthFt === null || (isFiniteNum(depthFt) && depthFt >= 0);

const isValidSpeciesCatch = (species: SpeciesCatch): boolean =>
  isNonNegInt(species.kept) && isNonNegInt(species.released);

export const isValidCatch = (value: Catch | null): boolean =>
  value === null ||
  (isValidSpeciesCatch(value.dungeness) &&
    isValidSpeciesCatch(value.rock) &&
    (value.unspecified === undefined ||
      isValidSpeciesCatch(value.unspecified)));

export const isValidMove = (move: SharedMove): boolean =>
  isValidId(move.moveId) &&
  isFiniteNum(move.placedAt) &&
  isValidLocated(move.position, move.noPosition) &&
  (move.bait === undefined || move.bait.length <= SHARED_LIMITS.maxBaitChars) &&
  (move.depthFt === undefined || isValidDepth(move.depthFt));

export const isValidRetrievalState = (drop: {
  placedAt: number;
  liftId?: string;
  liftedAt?: number;
  collectedAt: number | null;
  catch: Catch | null;
  undoneLiftIds?: readonly string[];
}): boolean => {
  if (!isFiniteNum(drop.placedAt)) return false;
  if (drop.undoneLiftIds) {
    if (drop.undoneLiftIds.length > SHARED_LIMITS.maxUndoneLiftIds)
      return false;
    if (drop.undoneLiftIds.some((id) => !isValidId(id))) return false;
  }
  if (!isValidCatch(drop.catch)) return false;
  if (drop.liftedAt === undefined) {
    if (drop.liftId !== undefined) return false;
    if (drop.collectedAt === null) return drop.catch === null;
    return isFiniteNum(drop.collectedAt) && drop.collectedAt >= drop.placedAt;
  }
  return (
    drop.liftId !== undefined &&
    isValidId(drop.liftId) &&
    !drop.undoneLiftIds?.includes(drop.liftId) &&
    isFiniteNum(drop.liftedAt) &&
    drop.liftedAt >= drop.placedAt &&
    drop.collectedAt === null &&
    drop.catch === null
  );
};

export const isDropActive = (drop: {
  deleted: boolean;
  liftedAt?: number;
  collectedAt: number | null;
}): boolean =>
  !drop.deleted && drop.liftedAt === undefined && drop.collectedAt === null;

export const firstPlacedAtOf = (drop: {
  placedAt: number;
  moves?: readonly SharedMove[];
}): number => drop.moves?.[0]?.placedAt ?? drop.placedAt;

export const soakEndedAtOf = (drop: {
  liftedAt?: number;
  collectedAt: number | null;
}): number | null => drop.liftedAt ?? drop.collectedAt;

const invalid = (
  state: SharedConfirmedState,
  opId: string,
  reason: string
): SharedApplyOpOutcome => ({
  mutated: false,
  result: { opId, kind: 'invalid', reason },
  nextState: state
});

const unchanged = (
  state: SharedConfirmedState,
  result: SharedOpResult
): SharedApplyOpOutcome => ({
  mutated: false,
  result,
  nextState: state
});

const nextCounter = (state: SharedConfirmedState, kind: Kind): number =>
  kind === 'pot' ? state.nextPot : state.nextNet;

const bumpCounter = (
  state: SharedConfirmedState,
  kind: Kind,
  allocated: number
) => ({
  nextPot:
    kind === 'pot' ? Math.max(state.nextPot, allocated + 1) : state.nextPot,
  nextNet:
    kind === 'net' ? Math.max(state.nextNet, allocated + 1) : state.nextNet
});

const findGearByCodeKey = (
  state: SharedConfirmedState,
  codeKey: string
): SharedGearRecord | undefined =>
  definedGear(state).find((item) => !item.deleted && item.codeKey === codeKey);

const relatedGearIds = (
  state: SharedConfirmedState,
  gear: SharedGearRecord
): Set<string> => {
  const ids = new Set<string>([gear.gearId]);
  if (!gear.codeKey) return ids;
  for (const item of definedGear(state)) {
    if (!item.deleted && item.codeKey === gear.codeKey) ids.add(item.gearId);
  }
  return ids;
};

const nonDeletedDropsForIds = (
  state: SharedConfirmedState,
  gearIds: ReadonlySet<string>
): SharedDropRecord[] =>
  definedDrops(state).filter(
    (drop) => !drop.deleted && gearIds.has(drop.gearId)
  );

const activeDropForIds = (
  state: SharedConfirmedState,
  gearIds: ReadonlySet<string>
): SharedDropRecord | undefined =>
  definedDrops(state).find(
    (drop) => !drop.deleted && drop.active && gearIds.has(drop.gearId)
  );

const maxEndedAtForIds = (
  state: SharedConfirmedState,
  gearIds: ReadonlySet<string>
): number => {
  let latest = -Infinity;
  for (const drop of nonDeletedDropsForIds(state, gearIds)) {
    const end = soakEndedAtOf(drop);
    if (end !== null && end > latest) latest = end;
  }
  return latest;
};

const detachedGearId = (baseGearId: string, dropId: string): string => {
  const candidate = `${baseGearId}:${dropId}`;
  if (candidate.length <= SHARED_LIMITS.maxIdChars) return candidate;
  const fallback = `d:${dropId}`;
  return fallback.length <= SHARED_LIMITS.maxIdChars ? fallback : dropId;
};

const commitChanges = (
  state: SharedConfirmedState,
  opId: string,
  result: SharedOpResult,
  changes: {
    gearUpserts?: readonly SharedGearRecord[];
    dropUpserts?: readonly SharedDropRecord[];
    endedAt?: number | null;
    rev: number;
    rosterRev?: number;
    nextPot?: number;
    nextNet?: number;
    dropCountDelta?: number;
    totalDropsDelta?: number;
    totalGearDelta?: number;
  }
): SharedApplyOpOutcome => {
  const gearUpserts = changes.gearUpserts ?? [];
  const dropUpserts = changes.dropUpserts ?? [];
  let bytesDelta = 0;
  for (const next of gearUpserts) {
    const prev = state.gear[next.gearId];
    bytesDelta += gearRecordBytes(next) - (prev ? gearRecordBytes(prev) : 0);
  }
  for (const next of dropUpserts) {
    const prev = state.drops[next.dropId];
    bytesDelta += dropRecordBytes(next) - (prev ? dropRecordBytes(prev) : 0);
  }
  const approxBytes = Math.max(
    SESSION_BASE_BYTES,
    state.approxBytes + bytesDelta
  );
  if (approxBytes > SHARED_LIMITS.maxSessionBytes) {
    return invalid(state, opId, 'size-limit');
  }
  const nextGear: Record<string, SharedGearRecord | undefined> = {
    ...state.gear
  };
  for (const item of gearUpserts) nextGear[item.gearId] = item;
  const nextDrops: Record<string, SharedDropRecord | undefined> = {
    ...state.drops
  };
  for (const item of dropUpserts) nextDrops[item.dropId] = item;
  const patch: SharedStatePatch = {
    gearUpserts,
    dropUpserts,
    endedAt: changes.endedAt !== undefined ? changes.endedAt : state.endedAt,
    rev: changes.rev,
    rosterRev: changes.rosterRev ?? state.rosterRev,
    nextPot: changes.nextPot ?? state.nextPot,
    nextNet: changes.nextNet ?? state.nextNet,
    dropCount: state.dropCount + (changes.dropCountDelta ?? 0),
    totalDrops: state.totalDrops + (changes.totalDropsDelta ?? 0),
    totalGear: state.totalGear + (changes.totalGearDelta ?? 0),
    approxBytes
  };
  const nextState: SharedConfirmedState = {
    ...state,
    endedAt: patch.endedAt,
    rev: patch.rev,
    rosterRev: patch.rosterRev,
    nextPot: patch.nextPot,
    nextNet: patch.nextNet,
    dropCount: patch.dropCount,
    totalDrops: patch.totalDrops,
    totalGear: patch.totalGear,
    approxBytes: patch.approxBytes,
    gear: nextGear,
    drops: nextDrops
  };
  return { mutated: true, result, nextState, patch };
};

const validatePlaceDropInput = (op: PlaceDropOp): string | null => {
  if (!isValidId(op.dropId) || !isValidId(op.gearId)) return 'invalid-id';
  if (!isFiniteNum(op.placedAt)) return 'invalid-time';
  if (!isValidLocated(op.position, op.noPosition)) return 'invalid-location';
  if (!isValidDepth(op.depthFt)) return 'invalid-depth';
  if (op.label.length > SHARED_LIMITS.maxLabelChars) return 'label-too-long';
  if (op.bait.length > SHARED_LIMITS.maxBaitChars) return 'bait-too-long';
  if (op.notes.length > SHARED_LIMITS.maxNotesChars) return 'notes-too-long';
  if (op.code !== undefined) {
    const trimmed = op.code.trim();
    if (trimmed.length === 0 || op.code.length > SHARED_LIMITS.maxCodeChars) {
      return 'invalid-code';
    }
  }
  if (
    op.expectedNumber !== undefined &&
    (!Number.isInteger(op.expectedNumber) || op.expectedNumber < 1)
  ) {
    return 'invalid-number';
  }
  return null;
};

type ResolvedPlacementGear = {
  readonly gear: SharedGearRecord;
  readonly gearUpsert: SharedGearRecord | null;
  readonly addedGear: number;
  readonly detached: boolean;
  readonly renumbered: boolean;
  readonly nextPot: number;
  readonly nextNet: number;
  readonly label: string;
  readonly placedAt: number;
};

const allocateDetachedGear = (
  state: SharedConfirmedState,
  op: PlaceDropOp,
  meta: SharedOpMeta,
  baseGearId: string,
  originalCode: string | undefined,
  trimmedLabel: string
): ResolvedPlacementGear | null => {
  if (state.totalGear + 1 > SHARED_LIMITS.maxGear) return null;
  const number = nextCounter(state, op.kind);
  const counters = bumpCounter(state, op.kind, number);
  const newGearId = detachedGearId(baseGearId, op.dropId);
  const gear: SharedGearRecord = {
    gearId: newGearId,
    kind: op.kind,
    number,
    inRoster: false,
    deleted: false,
    kindRev: 0,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  const preserved = trimmedLabel || originalCode || '';
  const label = preserved.slice(0, SHARED_LIMITS.maxLabelChars);
  return {
    gear,
    gearUpsert: gear,
    addedGear: 1,
    detached: true,
    renumbered: op.expectedNumber !== undefined && number !== op.expectedNumber,
    ...counters,
    label,
    placedAt: op.placedAt
  };
};

const reuseExistingGear = (
  state: SharedConfirmedState,
  existing: SharedGearRecord,
  op: PlaceDropOp,
  meta: SharedOpMeta,
  trimmedLabel: string
): ResolvedPlacementGear => {
  const ids = relatedGearIds(state, existing);
  const minStart = maxEndedAtForIds(state, ids);
  const placedAt = Math.max(op.placedAt, minStart);
  if (existing.number > 0) {
    return {
      gear: existing,
      gearUpsert: null,
      addedGear: 0,
      detached: false,
      renumbered: false,
      nextPot: state.nextPot,
      nextNet: state.nextNet,
      label: trimmedLabel,
      placedAt
    };
  }
  const number = nextCounter(state, existing.kind);
  const counters = bumpCounter(state, existing.kind, number);
  const updated: SharedGearRecord = {
    ...existing,
    number,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return {
    gear: updated,
    gearUpsert: updated,
    addedGear: 0,
    detached: false,
    renumbered: false,
    ...counters,
    label: trimmedLabel,
    placedAt
  };
};

const activeCandidateGear = (
  byId: SharedGearRecord | undefined,
  byCode: SharedGearRecord | undefined
): SharedGearRecord | null => {
  if (byId && !byId.deleted) return byId;
  if (byCode && !byCode.deleted) return byCode;
  return null;
};

const resolvePlacementGear = (
  state: SharedConfirmedState,
  op: PlaceDropOp,
  meta: SharedOpMeta,
  trimmedLabel: string
): ResolvedPlacementGear | { readonly error: string } => {
  const code = op.code?.trim();
  const codeKey = code ? gearCodeKey(code) : undefined;
  const byId = state.gear[op.gearId];
  const byCode = codeKey ? findGearByCodeKey(state, codeKey) : undefined;
  const candidate = activeCandidateGear(byId, byCode);

  if (candidate) {
    const ids = relatedGearIds(state, candidate);
    const active = activeDropForIds(state, ids);
    const codeConflict =
      byCode !== undefined && byCode.gearId !== candidate.gearId;
    if (active || candidate.kind !== op.kind || codeConflict) {
      const detached = allocateDetachedGear(
        state,
        op,
        meta,
        candidate.gearId,
        code ?? candidate.code,
        trimmedLabel
      );
      return detached ?? { error: 'gear-limit' };
    }
    return reuseExistingGear(state, candidate, op, meta, trimmedLabel);
  }

  if (byId?.deleted) {
    const detached = allocateDetachedGear(
      state,
      op,
      meta,
      byId.gearId,
      code ?? byId.code,
      trimmedLabel
    );
    return detached ?? { error: 'gear-limit' };
  }

  if (state.totalGear + 1 > SHARED_LIMITS.maxGear) {
    return { error: 'gear-limit' };
  }
  const number = nextCounter(state, op.kind);
  const counters = bumpCounter(state, op.kind, number);
  const gear: SharedGearRecord = {
    gearId: op.gearId,
    ...(code && codeKey ? { code, codeKey } : {}),
    kind: op.kind,
    number,
    inRoster: false,
    deleted: false,
    kindRev: 0,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return {
    gear,
    gearUpsert: gear,
    addedGear: 1,
    detached: false,
    renumbered:
      !code && op.expectedNumber !== undefined && number !== op.expectedNumber,
    ...counters,
    label: trimmedLabel,
    placedAt: op.placedAt
  };
};

const applyPlaceDrop = (
  state: SharedConfirmedState,
  op: PlaceDropOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  const inputError = validatePlaceDropInput(op);
  if (inputError) return invalid(state, meta.opId, inputError);
  if (state.drops[op.dropId])
    return invalid(state, meta.opId, 'duplicate-drop');
  if (state.totalDrops >= SHARED_LIMITS.maxDrops) {
    return invalid(state, meta.opId, 'drop-limit');
  }
  const trimmedLabel = op.label.trim();
  const resolved = resolvePlacementGear(state, op, meta, trimmedLabel);
  if ('error' in resolved) return invalid(state, meta.opId, resolved.error);

  const drop: SharedDropRecord = {
    dropId: op.dropId,
    gearId: resolved.gear.gearId,
    placedAt: resolved.placedAt,
    position: op.position,
    noPosition: op.noPosition,
    label: resolved.label,
    bait: op.bait.trim(),
    depthFt: op.depthFt,
    notes: op.notes.trim(),
    collectedAt: null,
    catch: null,
    deleted: false,
    active: true,
    fieldRevs: ZERO_FIELD_REVS,
    rev: meta.rev,
    createdBy: meta.actorId,
    createdOpId: meta.opId,
    createdRev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    {
      opId: meta.opId,
      kind: 'ok',
      rev: meta.rev,
      dropId: drop.dropId,
      gearId: resolved.gear.gearId,
      number: resolved.gear.number,
      renumbered: resolved.renumbered,
      detached: resolved.detached
    },
    {
      gearUpserts: resolved.gearUpsert ? [resolved.gearUpsert] : [],
      dropUpserts: [drop],
      rev: meta.rev,
      nextPot: resolved.nextPot,
      nextNet: resolved.nextNet,
      dropCountDelta: 1,
      totalDropsDelta: 1,
      totalGearDelta: resolved.addedGear
    }
  );
};

const validateEditPatch = (
  drop: SharedDropRecord,
  op: EditDropOp,
  fields: readonly SharedEditableField[]
): string | null => {
  for (const field of fields) {
    const rev = op.baseFieldRevs[field];
    if (rev === undefined || !isNonNegInt(rev)) return 'invalid-base-rev';
  }
  if (
    op.patch.label !== undefined &&
    op.patch.label.length > SHARED_LIMITS.maxLabelChars
  ) {
    return 'label-too-long';
  }
  if (
    op.patch.bait !== undefined &&
    op.patch.bait.length > SHARED_LIMITS.maxBaitChars
  ) {
    return 'bait-too-long';
  }
  if (op.patch.depthFt !== undefined && !isValidDepth(op.patch.depthFt)) {
    return 'invalid-depth';
  }
  if (
    op.patch.notes !== undefined &&
    op.patch.notes.length > SHARED_LIMITS.maxNotesChars
  ) {
    return 'notes-too-long';
  }
  if (op.patch.catch !== undefined) {
    if (!isValidCatch(op.patch.catch)) return 'invalid-catch';
    if (op.patch.catch !== null && drop.collectedAt === null) {
      return 'not-collected';
    }
  }
  return null;
};

const applyEditDrop = (
  state: SharedConfirmedState,
  op: EditDropOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (!isValidId(op.dropId)) return invalid(state, meta.opId, 'invalid-id');
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  const gear = state.gear[drop.gearId];
  if (drop.deleted) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'deleted',
      serverDrop: drop,
      ...(gear ? { serverGear: gear } : {})
    });
  }
  const fields = EDITABLE_FIELDS.filter(
    (field) => op.patch[field] !== undefined
  );
  if (fields.length === 0) return invalid(state, meta.opId, 'empty-patch');
  const patchError = validateEditPatch(drop, op, fields);
  if (patchError) return invalid(state, meta.opId, patchError);

  const conflictedFields = fields.filter(
    (field) => drop.fieldRevs[field] !== op.baseFieldRevs[field]
  );
  if (conflictedFields.length > 0) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'conflict',
      conflictedFields,
      serverDrop: drop,
      ...(gear ? { serverGear: gear } : {})
    });
  }

  const nextFieldRevs: SharedFieldRevs = {
    label: op.patch.label !== undefined ? meta.rev : drop.fieldRevs.label,
    bait: op.patch.bait !== undefined ? meta.rev : drop.fieldRevs.bait,
    depthFt: op.patch.depthFt !== undefined ? meta.rev : drop.fieldRevs.depthFt,
    notes: op.patch.notes !== undefined ? meta.rev : drop.fieldRevs.notes,
    catch: op.patch.catch !== undefined ? meta.rev : drop.fieldRevs.catch,
    retrieval: drop.fieldRevs.retrieval,
    placement: drop.fieldRevs.placement
  };
  const updated: SharedDropRecord = {
    ...drop,
    ...(op.patch.label !== undefined ? { label: op.patch.label.trim() } : {}),
    ...(op.patch.bait !== undefined ? { bait: op.patch.bait.trim() } : {}),
    ...(op.patch.depthFt !== undefined ? { depthFt: op.patch.depthFt } : {}),
    ...(op.patch.notes !== undefined ? { notes: op.patch.notes.trim() } : {}),
    ...(op.patch.catch !== undefined ? { catch: op.patch.catch } : {}),
    fieldRevs: nextFieldRevs,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, dropId: drop.dropId },
    { dropUpserts: [updated], rev: meta.rev }
  );
};

const applyChangeKind = (
  state: SharedConfirmedState,
  op: ChangeKindOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (!isValidId(op.dropId) || !isNonNegInt(op.expectedKindRev)) {
    return invalid(state, meta.opId, 'invalid-args');
  }
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  const gear = state.gear[drop.gearId];
  if (drop.deleted) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'deleted',
      serverDrop: drop,
      ...(gear ? { serverGear: gear } : {})
    });
  }
  if (!gear || gear.deleted) {
    return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  }
  if (gear.kindRev !== op.expectedKindRev) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'conflict',
      conflictedFields: ['kind'],
      serverDrop: drop,
      serverGear: gear
    });
  }
  if (gear.kind === op.kind) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'ok',
      rev: state.rev,
      dropId: drop.dropId,
      gearId: gear.gearId,
      number: gear.number,
      noop: true
    });
  }
  const gearDrops = nonDeletedDropsForIds(state, new Set([gear.gearId]));
  if (gearDrops.length !== 1) return invalid(state, meta.opId, 'kind-locked');
  const number = nextCounter(state, op.kind);
  const counters = bumpCounter(state, op.kind, number);
  const nextGear: SharedGearRecord = {
    ...gear,
    kind: op.kind,
    number,
    kindRev: meta.rev,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  const nextDrop: SharedDropRecord = {
    ...drop,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    {
      opId: meta.opId,
      kind: 'ok',
      rev: meta.rev,
      dropId: drop.dropId,
      gearId: nextGear.gearId,
      number
    },
    {
      gearUpserts: [nextGear],
      dropUpserts: [nextDrop],
      rev: meta.rev,
      rosterRev: gear.inRoster ? meta.rev : state.rosterRev,
      ...counters
    }
  );
};

const overlapsGearHistory = (
  state: SharedConfirmedState,
  gear: SharedGearRecord,
  incomingStart: number,
  excludeDropId: string
): boolean => {
  const ids = relatedGearIds(state, gear);
  for (const item of nonDeletedDropsForIds(state, ids)) {
    if (item.dropId === excludeDropId) continue;
    const end = soakEndedAtOf(item);
    if (end !== null && end > incomingStart) return true;
  }
  return false;
};

const resolveReassignTarget = (
  state: SharedConfirmedState,
  drop: SharedDropRecord,
  sourceGear: SharedGearRecord,
  targetGear: SharedGearRecord | undefined,
  targetCode: string,
  targetKey: string,
  op: ReassignDropOp,
  meta: SharedOpMeta
):
  | {
      readonly resolvedTarget: SharedGearRecord;
      readonly gearUpserts: readonly SharedGearRecord[];
      readonly addedGear: number;
      readonly nextPot: number;
      readonly nextNet: number;
    }
  | { readonly error: string } => {
  if (targetGear) {
    if (targetGear.number > 0) {
      return {
        resolvedTarget: targetGear,
        gearUpserts: [],
        addedGear: 0,
        nextPot: state.nextPot,
        nextNet: state.nextNet
      };
    }
    const number = nextCounter(state, sourceGear.kind);
    const counters = bumpCounter(state, sourceGear.kind, number);
    const updated: SharedGearRecord = {
      ...targetGear,
      number,
      rev: meta.rev,
      updatedBy: meta.actorId
    };
    return {
      resolvedTarget: updated,
      gearUpserts: [updated],
      addedGear: 0,
      ...counters
    };
  }
  if (state.totalGear + 1 > SHARED_LIMITS.maxGear) {
    return { error: 'gear-limit' };
  }
  const number = nextCounter(state, sourceGear.kind);
  const counters = bumpCounter(state, sourceGear.kind, number);
  const fallbackId = `${drop.dropId.slice(0, 96)}:g:${String(meta.rev)}`;
  const gearId =
    op.newGearId && !state.gear[op.newGearId] ? op.newGearId : fallbackId;
  const created: SharedGearRecord = {
    gearId,
    code: targetCode,
    codeKey: targetKey,
    kind: sourceGear.kind,
    number,
    inRoster: false,
    deleted: false,
    kindRev: 0,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return {
    resolvedTarget: created,
    gearUpserts: [created],
    addedGear: 1,
    ...counters
  };
};

const applyReassignDrop = (
  state: SharedConfirmedState,
  op: ReassignDropOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  const targetCode = op.targetCode.trim();
  if (
    !isValidId(op.dropId) ||
    targetCode.length === 0 ||
    op.targetCode.length > SHARED_LIMITS.maxCodeChars ||
    (op.swapDropId !== null && !isValidId(op.swapDropId)) ||
    (op.newGearId !== undefined && !isValidId(op.newGearId))
  ) {
    return invalid(state, meta.opId, 'invalid-args');
  }
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  const sourceGear = state.gear[drop.gearId];
  if (drop.deleted) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'deleted',
      serverDrop: drop,
      ...(sourceGear ? { serverGear: sourceGear } : {})
    });
  }
  if (!drop.active) return invalid(state, meta.opId, 'not-in-water');
  if (!sourceGear || sourceGear.deleted || !sourceGear.code) {
    return invalid(state, meta.opId, 'unnamed-gear');
  }
  const targetKey = gearCodeKey(targetCode);
  if (targetKey === sourceGear.codeKey) {
    if (op.swapDropId !== null) {
      return unchanged(state, {
        opId: meta.opId,
        kind: 'conflict',
        conflictedFields: ['gearId'],
        serverDrop: drop,
        serverGear: sourceGear
      });
    }
    return unchanged(state, {
      opId: meta.opId,
      kind: 'ok',
      rev: state.rev,
      dropId: drop.dropId,
      gearId: sourceGear.gearId,
      noop: true
    });
  }
  const targetGear = findGearByCodeKey(state, targetKey);
  const otherDrop = targetGear
    ? activeDropForIds(state, relatedGearIds(state, targetGear))
    : undefined;
  if ((otherDrop?.dropId ?? null) !== op.swapDropId) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'conflict',
      conflictedFields: ['gearId'],
      serverDrop: drop,
      serverGear: sourceGear
    });
  }
  if (targetGear && targetGear.kind !== sourceGear.kind) {
    return invalid(state, meta.opId, 'kind-mismatch');
  }
  if (
    targetGear &&
    overlapsGearHistory(state, targetGear, firstPlacedAtOf(drop), drop.dropId)
  ) {
    return invalid(state, meta.opId, 'overlap');
  }
  if (
    otherDrop &&
    overlapsGearHistory(
      state,
      sourceGear,
      firstPlacedAtOf(otherDrop),
      otherDrop.dropId
    )
  ) {
    return invalid(state, meta.opId, 'overlap');
  }
  const resolved = resolveReassignTarget(
    state,
    drop,
    sourceGear,
    targetGear,
    targetCode,
    targetKey,
    op,
    meta
  );
  if ('error' in resolved) return invalid(state, meta.opId, resolved.error);
  const dropUpserts: SharedDropRecord[] = [
    {
      ...drop,
      gearId: resolved.resolvedTarget.gearId,
      rev: meta.rev,
      updatedBy: meta.actorId
    }
  ];
  if (otherDrop) {
    dropUpserts.push({
      ...otherDrop,
      gearId: sourceGear.gearId,
      rev: meta.rev,
      updatedBy: meta.actorId
    });
  }
  return commitChanges(
    state,
    meta.opId,
    {
      opId: meta.opId,
      kind: 'ok',
      rev: meta.rev,
      dropId: drop.dropId,
      gearId: resolved.resolvedTarget.gearId
    },
    {
      gearUpserts: resolved.gearUpserts,
      dropUpserts,
      rev: meta.rev,
      totalGearDelta: resolved.addedGear,
      nextPot: resolved.nextPot,
      nextNet: resolved.nextNet
    }
  );
};

const applyCollectDrop = (
  state: SharedConfirmedState,
  op: CollectDropOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (!isValidId(op.dropId) || !isFiniteNum(op.at)) {
    return invalid(state, meta.opId, 'invalid-args');
  }
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  const gear = state.gear[drop.gearId];
  if (drop.deleted) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'deleted',
      serverDrop: drop,
      ...(gear ? { serverGear: gear } : {})
    });
  }
  if (drop.collectedAt !== null) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'ok',
      rev: state.rev,
      dropId: drop.dropId,
      noop: true
    });
  }
  const { liftId: _liftId, liftedAt: _liftedAt, ...rest } = drop;
  const collectedAt = Math.max(drop.placedAt, op.at);
  const updated: SharedDropRecord = {
    ...rest,
    collectedAt,
    active: false,
    fieldRevs: { ...drop.fieldRevs, retrieval: meta.rev },
    rev: meta.rev,
    lastRetrievalOpId: meta.opId,
    lastRetrievalBy: meta.actorId,
    lastRetrievalRev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, dropId: drop.dropId },
    { dropUpserts: [updated], rev: meta.rev }
  );
};

const applyBringAboard = (
  state: SharedConfirmedState,
  op: BringAboardOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (!isValidId(op.dropId) || !isValidId(op.liftId) || !isFiniteNum(op.at)) {
    return invalid(state, meta.opId, 'invalid-args');
  }
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  const gear = state.gear[drop.gearId];
  if (drop.deleted) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'deleted',
      serverDrop: drop,
      ...(gear ? { serverGear: gear } : {})
    });
  }
  if (drop.collectedAt !== null || drop.liftedAt !== undefined) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'ok',
      rev: state.rev,
      dropId: drop.dropId,
      noop: true
    });
  }
  if (drop.undoneLiftIds?.includes(op.liftId)) {
    return invalid(state, meta.opId, 'reused-lift-id');
  }
  const liftedAt = Math.max(drop.placedAt, op.at);
  const updated: SharedDropRecord = {
    ...drop,
    liftId: op.liftId,
    liftedAt,
    collectedAt: null,
    catch: null,
    active: false,
    fieldRevs: { ...drop.fieldRevs, retrieval: meta.rev },
    rev: meta.rev,
    lastRetrievalOpId: meta.opId,
    lastRetrievalBy: meta.actorId,
    lastRetrievalRev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, dropId: drop.dropId },
    { dropUpserts: [updated], rev: meta.rev }
  );
};

const applyMoveDrop = (
  state: SharedConfirmedState,
  op: MoveDropOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (
    !isValidId(op.dropId) ||
    !isValidId(op.moveId) ||
    !isFiniteNum(op.at) ||
    !isValidPosition(op.position)
  ) {
    return invalid(state, meta.opId, 'invalid-args');
  }
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  const gear = state.gear[drop.gearId];
  if (drop.deleted) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'deleted',
      serverDrop: drop,
      ...(gear ? { serverGear: gear } : {})
    });
  }
  if (drop.moves?.some((move) => move.moveId === op.moveId)) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'ok',
      rev: state.rev,
      dropId: drop.dropId,
      noop: true
    });
  }
  if (!drop.active) return invalid(state, meta.opId, 'not-in-water');
  const existingMoves = drop.moves ?? [];
  if (existingMoves.length >= SHARED_LIMITS.maxMoves) {
    return invalid(state, meta.opId, 'move-limit');
  }
  const priorMove: SharedMove = {
    moveId: op.moveId,
    placedAt: drop.placedAt,
    position: drop.position,
    noPosition: drop.noPosition,
    bait: drop.bait,
    depthFt: drop.depthFt
  };
  const updated: SharedDropRecord = {
    ...drop,
    placedAt: Math.max(drop.placedAt, op.at),
    position: op.position,
    noPosition: null,
    moves: [...existingMoves, priorMove],
    fieldRevs: { ...drop.fieldRevs, placement: meta.rev },
    rev: meta.rev,
    lastMoveId: op.moveId,
    lastMoveOpId: meta.opId,
    lastMoveBy: meta.actorId,
    lastMoveRev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, dropId: drop.dropId },
    { dropUpserts: [updated], rev: meta.rev }
  );
};

const applyDeleteDrop = (
  state: SharedConfirmedState,
  op: DeleteDropOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (!isValidId(op.dropId)) return invalid(state, meta.opId, 'invalid-id');
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  if (drop.deleted) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'ok',
      rev: state.rev,
      dropId: drop.dropId,
      noop: true
    });
  }
  const updated: SharedDropRecord = {
    ...drop,
    deleted: true,
    active: false,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, dropId: drop.dropId },
    { dropUpserts: [updated], rev: meta.rev, dropCountDelta: -1 }
  );
};

const nonOverlappingRestored = (
  drops: readonly SharedDropRecord[],
  restored: SharedDropRecord
): boolean => {
  const ordered = [...drops, restored].toSorted(
    (a, b) => firstPlacedAtOf(a) - firstPlacedAtOf(b)
  );
  for (let i = 0; i < ordered.length - 1; i += 1) {
    const current = ordered.at(i);
    const next = ordered.at(i + 1);
    if (!current || !next) continue;
    const end = soakEndedAtOf(current);
    if (end === null || end > firstPlacedAtOf(next)) return false;
  }
  return true;
};

const applyRestoreDrop = (
  state: SharedConfirmedState,
  op: RestoreDropOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (!isValidId(op.dropId)) return invalid(state, meta.opId, 'invalid-id');
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  if (!drop.deleted) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'ok',
      rev: state.rev,
      dropId: drop.dropId,
      noop: true
    });
  }
  const gear = state.gear[drop.gearId];
  if (!gear || gear.deleted) return invalid(state, meta.opId, 'gear-deleted');
  const wouldBeActive = isDropActive({
    deleted: false,
    liftedAt: drop.liftedAt,
    collectedAt: drop.collectedAt
  });
  const ids = relatedGearIds(state, gear);
  const existingDrops = nonDeletedDropsForIds(state, ids);
  const restored: SharedDropRecord = {
    ...drop,
    deleted: false,
    active: wouldBeActive,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  if (
    (wouldBeActive && existingDrops.some((item) => item.active)) ||
    !nonOverlappingRestored(existingDrops, restored)
  ) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'conflict',
      conflictedFields: ['active'],
      serverDrop: drop,
      serverGear: gear
    });
  }
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, dropId: drop.dropId },
    { dropUpserts: [restored], rev: meta.rev, dropCountDelta: 1 }
  );
};

const applyUndoDrop = (
  state: SharedConfirmedState,
  op: UndoDropOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (!isValidId(op.dropId) || !isValidId(op.originalOpId)) {
    return invalid(state, meta.opId, 'invalid-args');
  }
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  if (
    drop.deleted ||
    drop.createdOpId !== op.originalOpId ||
    drop.createdBy !== meta.actorId ||
    drop.rev !== drop.createdRev
  ) {
    return unchanged(state, { opId: meta.opId, kind: 'changed' });
  }
  const updated: SharedDropRecord = {
    ...drop,
    deleted: true,
    active: false,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, dropId: drop.dropId },
    { dropUpserts: [updated], rev: meta.rev, dropCountDelta: -1 }
  );
};

const applyUndoRetrieval = (
  state: SharedConfirmedState,
  op: UndoRetrievalOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (!isValidId(op.dropId) || !isValidId(op.originalOpId)) {
    return invalid(state, meta.opId, 'invalid-args');
  }
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  const gear = state.gear[drop.gearId];
  const wasRetrieved = drop.liftedAt !== undefined || drop.collectedAt !== null;
  if (
    drop.deleted ||
    !gear ||
    gear.deleted ||
    !wasRetrieved ||
    drop.lastRetrievalOpId !== op.originalOpId ||
    drop.lastRetrievalBy !== meta.actorId ||
    drop.lastRetrievalRev === undefined ||
    drop.rev !== drop.lastRetrievalRev
  ) {
    return unchanged(state, { opId: meta.opId, kind: 'changed' });
  }
  const ids = relatedGearIds(state, gear);
  const others = nonDeletedDropsForIds(state, ids).filter(
    (item) => item.dropId !== drop.dropId
  );
  const dropStart = firstPlacedAtOf(drop);
  const blocked = others.some((item) => {
    const end = soakEndedAtOf(item);
    return (
      item.active ||
      firstPlacedAtOf(item) >= dropStart ||
      end === null ||
      end > dropStart
    );
  });
  if (blocked) return unchanged(state, { opId: meta.opId, kind: 'changed' });
  const existingUndone = drop.undoneLiftIds ?? [];
  if (
    drop.liftId !== undefined &&
    !existingUndone.includes(drop.liftId) &&
    existingUndone.length >= SHARED_LIMITS.maxUndoneLiftIds
  ) {
    return invalid(state, meta.opId, 'undone-lift-limit');
  }
  const nextUndone =
    drop.liftId !== undefined
      ? [...new Set([...existingUndone, drop.liftId])].toSorted((a, b) =>
          a.localeCompare(b)
        )
      : existingUndone;
  const {
    liftId: _liftId,
    liftedAt: _liftedAt,
    lastRetrievalOpId: _lastRetrievalOpId,
    lastRetrievalBy: _lastRetrievalBy,
    lastRetrievalRev: _lastRetrievalRev,
    undoneLiftIds: _undoneLiftIds,
    ...rest
  } = drop;
  const updated: SharedDropRecord = {
    ...rest,
    ...(nextUndone.length > 0 ? { undoneLiftIds: nextUndone } : {}),
    collectedAt: null,
    catch: null,
    active: true,
    fieldRevs: { ...drop.fieldRevs, retrieval: meta.rev },
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, dropId: drop.dropId },
    { dropUpserts: [updated], rev: meta.rev }
  );
};

const applyUndoMove = (
  state: SharedConfirmedState,
  op: UndoMoveOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (
    !isValidId(op.dropId) ||
    !isValidId(op.originalOpId) ||
    !isValidId(op.moveId)
  ) {
    return invalid(state, meta.opId, 'invalid-args');
  }
  const drop = state.drops[op.dropId];
  if (!drop) return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  const moves = drop.moves ?? [];
  const prior = moves.at(-1);
  if (
    drop.deleted ||
    !drop.active ||
    !prior ||
    prior.moveId !== op.moveId ||
    drop.lastMoveId !== op.moveId ||
    drop.lastMoveOpId !== op.originalOpId ||
    drop.lastMoveBy !== meta.actorId ||
    drop.lastMoveRev === undefined ||
    drop.rev !== drop.lastMoveRev
  ) {
    return unchanged(state, { opId: meta.opId, kind: 'changed' });
  }
  const remaining = moves.slice(0, -1);
  const {
    moves: _moves,
    lastMoveId: _lastMoveId,
    lastMoveOpId: _lastMoveOpId,
    lastMoveBy: _lastMoveBy,
    lastMoveRev: _lastMoveRev,
    ...rest
  } = drop;
  const updated: SharedDropRecord = {
    ...rest,
    placedAt: prior.placedAt,
    position: prior.position,
    noPosition: prior.noPosition,
    ...(remaining.length > 0 ? { moves: remaining } : {}),
    fieldRevs: { ...drop.fieldRevs, placement: meta.rev },
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, dropId: drop.dropId },
    { dropUpserts: [updated], rev: meta.rev }
  );
};

const updateRosterGear = (
  state: SharedConfirmedState,
  existing: SharedGearRecord,
  code: string,
  codeKey: string,
  nextKind: Kind,
  inRoster: boolean,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  let counters = { nextPot: state.nextPot, nextNet: state.nextNet };
  let number = existing.number;
  let kindRev = existing.kindRev;
  if (existing.kind !== nextKind) {
    const drops = nonDeletedDropsForIds(state, new Set([existing.gearId]));
    if (drops.length > 1) return invalid(state, meta.opId, 'kind-locked');
    kindRev = meta.rev;
    if (number > 0) {
      number = nextCounter(state, nextKind);
      counters = bumpCounter(state, nextKind, number);
    }
  }
  const updated: SharedGearRecord = {
    ...existing,
    code,
    codeKey,
    kind: nextKind,
    number,
    inRoster,
    kindRev,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, gearId: updated.gearId },
    {
      gearUpserts: [updated],
      rev: meta.rev,
      rosterRev: meta.rev,
      ...counters
    }
  );
};

const applyUpsertRosterGear = (
  state: SharedConfirmedState,
  op: UpsertRosterGearOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  const code = op.code.trim();
  if (
    !isValidId(op.gearId) ||
    code.length === 0 ||
    op.code.length > SHARED_LIMITS.maxCodeChars
  ) {
    return invalid(state, meta.opId, 'invalid-args');
  }
  const codeKey = gearCodeKey(code);
  const collision = findGearByCodeKey(state, codeKey);
  if (collision && collision.gearId !== op.gearId) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'conflict',
      conflictedFields: ['code'],
      serverGear: collision
    });
  }
  const existing = state.gear[op.gearId];
  if (existing) {
    if (existing.deleted) {
      return unchanged(state, {
        opId: meta.opId,
        kind: 'deleted',
        serverGear: existing
      });
    }
    if (
      existing.inRoster &&
      existing.code === code &&
      existing.kind === op.kind
    ) {
      return unchanged(state, {
        opId: meta.opId,
        kind: 'ok',
        rev: state.rev,
        gearId: existing.gearId,
        noop: true
      });
    }
    return updateRosterGear(
      state,
      existing,
      code,
      codeKey,
      op.kind,
      true,
      meta
    );
  }
  if (state.totalGear + 1 > SHARED_LIMITS.maxGear) {
    return invalid(state, meta.opId, 'gear-limit');
  }
  const created: SharedGearRecord = {
    gearId: op.gearId,
    code,
    codeKey,
    kind: op.kind,
    number: 0,
    inRoster: true,
    deleted: false,
    kindRev: 0,
    rev: meta.rev,
    updatedBy: meta.actorId
  };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, gearId: created.gearId },
    {
      gearUpserts: [created],
      rev: meta.rev,
      rosterRev: meta.rev,
      totalGearDelta: 1
    }
  );
};

const applyRenameRosterGear = (
  state: SharedConfirmedState,
  op: RenameRosterGearOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  const code = op.code.trim();
  if (
    !isValidId(op.gearId) ||
    code.length === 0 ||
    op.code.length > SHARED_LIMITS.maxCodeChars ||
    (op.expectedRev !== undefined && !isNonNegInt(op.expectedRev))
  ) {
    return invalid(state, meta.opId, 'invalid-args');
  }
  const existing = state.gear[op.gearId];
  if (!existing)
    return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  if (existing.deleted) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'deleted',
      serverGear: existing
    });
  }
  if (op.expectedRev !== undefined && existing.rev !== op.expectedRev) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'conflict',
      conflictedFields: ['code'],
      serverGear: existing
    });
  }
  const codeKey = gearCodeKey(code);
  const collision = findGearByCodeKey(state, codeKey);
  if (collision && collision.gearId !== existing.gearId) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'conflict',
      conflictedFields: ['code'],
      serverGear: collision
    });
  }
  const nextKind = op.kind ?? existing.kind;
  if (existing.code === code && existing.kind === nextKind) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'ok',
      rev: state.rev,
      gearId: existing.gearId,
      noop: true
    });
  }
  return updateRosterGear(
    state,
    existing,
    code,
    codeKey,
    nextKind,
    existing.inRoster,
    meta
  );
};

const applyRemoveRosterGear = (
  state: SharedConfirmedState,
  op: RemoveRosterGearOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (!isValidId(op.gearId)) return invalid(state, meta.opId, 'invalid-id');
  const existing = state.gear[op.gearId];
  if (!existing)
    return unchanged(state, { opId: meta.opId, kind: 'not-found' });
  if (!existing.inRoster) {
    return unchanged(state, {
      opId: meta.opId,
      kind: 'ok',
      rev: state.rev,
      gearId: existing.gearId,
      noop: true
    });
  }
  const hasDrops = definedDrops(state).some(
    (drop) => drop.gearId === existing.gearId
  );
  const { codeKey: _codeKey, ...withoutKey } = existing;
  const updated: SharedGearRecord = hasDrops
    ? {
        ...existing,
        inRoster: false,
        rev: meta.rev,
        updatedBy: meta.actorId
      }
    : {
        ...withoutKey,
        inRoster: false,
        deleted: true,
        rev: meta.rev,
        updatedBy: meta.actorId
      };
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev, gearId: updated.gearId },
    { gearUpserts: [updated], rev: meta.rev, rosterRev: meta.rev }
  );
};

const applyEndSession = (
  state: SharedConfirmedState,
  op: EndSessionOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (!isFiniteNum(op.endedAt))
    return invalid(state, meta.opId, 'invalid-time');
  const endedAt = Math.max(state.startedAt, op.endedAt);
  return commitChanges(
    state,
    meta.opId,
    { opId: meta.opId, kind: 'ok', rev: meta.rev },
    { endedAt, rev: meta.rev }
  );
};

export const entityKeysOf = (op: SharedOp): readonly string[] => {
  switch (op.type) {
    case 'placeDrop': {
      const keys = [`drop:${op.dropId}`, `gear:${op.gearId}`];
      const code = op.code?.trim();
      if (code) keys.push(`code:${gearCodeKey(code)}`);
      return keys;
    }
    case 'editDrop':
    case 'changeKind':
    case 'collectDrop':
    case 'bringAboard':
    case 'moveDrop':
    case 'deleteDrop':
    case 'restoreDrop':
    case 'undoDrop':
    case 'undoRetrieval':
    case 'undoMove':
      return [`drop:${op.dropId}`];
    case 'reassignDrop':
      return op.swapDropId !== null
        ? [`drop:${op.dropId}`, `drop:${op.swapDropId}`]
        : [`drop:${op.dropId}`];
    case 'upsertRosterGear':
    case 'renameRosterGear':
      return [`gear:${op.gearId}`, `code:${gearCodeKey(op.code)}`];
    case 'removeRosterGear':
      return [`gear:${op.gearId}`];
    case 'endSession':
      return ['session'];
  }
};

export const applySharedOp = (
  state: SharedConfirmedState,
  op: SharedOp,
  meta: SharedOpMeta
): SharedApplyOpOutcome => {
  if (
    !isValidId(meta.opId) ||
    !isValidId(meta.actorId) ||
    !isNonNegInt(meta.rev)
  ) {
    return invalid(state, meta.opId, 'invalid-meta');
  }
  if (state.endedAt !== null) {
    return unchanged(state, { opId: meta.opId, kind: 'ended' });
  }
  switch (op.type) {
    case 'placeDrop':
      return applyPlaceDrop(state, op, meta);
    case 'editDrop':
      return applyEditDrop(state, op, meta);
    case 'changeKind':
      return applyChangeKind(state, op, meta);
    case 'reassignDrop':
      return applyReassignDrop(state, op, meta);
    case 'collectDrop':
      return applyCollectDrop(state, op, meta);
    case 'bringAboard':
      return applyBringAboard(state, op, meta);
    case 'moveDrop':
      return applyMoveDrop(state, op, meta);
    case 'deleteDrop':
      return applyDeleteDrop(state, op, meta);
    case 'restoreDrop':
      return applyRestoreDrop(state, op, meta);
    case 'undoDrop':
      return applyUndoDrop(state, op, meta);
    case 'undoRetrieval':
      return applyUndoRetrieval(state, op, meta);
    case 'undoMove':
      return applyUndoMove(state, op, meta);
    case 'upsertRosterGear':
      return applyUpsertRosterGear(state, op, meta);
    case 'renameRosterGear':
      return applyRenameRosterGear(state, op, meta);
    case 'removeRosterGear':
      return applyRemoveRosterGear(state, op, meta);
    case 'endSession':
      return applyEndSession(state, op, meta);
  }
};

export const buildConfirmedState = (
  session: SharedSnapshotSession,
  gearList: readonly SharedGearRecord[],
  dropList: readonly SharedDropRecord[]
): SharedConfirmedState => {
  const gear: Record<string, SharedGearRecord> = {};
  for (const item of gearList) gear[item.gearId] = item;
  const drops: Record<string, SharedDropRecord> = {};
  let dropCount = 0;
  for (const item of dropList) {
    drops[item.dropId] = item;
    if (!item.deleted) dropCount += 1;
  }
  const base: SharedConfirmedState = {
    sessionId: session.sessionId,
    hostUserId: session.hostUserId,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    rev: session.rev,
    rosterRev: session.rosterRev,
    nextPot: session.nextPot,
    nextNet: session.nextNet,
    dropCount,
    totalDrops: Object.keys(drops).length,
    totalGear: Object.keys(gear).length,
    approxBytes: session.approxBytes,
    gear,
    drops
  };
  return { ...base, approxBytes: estimateSessionBytes(base) };
};

const rebasedEditForReplay = (
  confirmed: SharedConfirmedState,
  state: SharedConfirmedState,
  op: EditDropOp
): EditDropOp => {
  const currentDrop = state.drops[op.dropId];
  if (!currentDrop) return op;
  const confirmedDrop = confirmed.drops[op.dropId];
  let changed = false;
  const nextBase: Record<string, number | undefined> = { ...op.baseFieldRevs };
  for (const field of EDITABLE_FIELDS) {
    if (op.patch[field] === undefined) continue;
    const baseRev = op.baseFieldRevs[field];
    const confirmedRev = confirmedDrop?.fieldRevs[field] ?? 0;
    const currentRev = currentDrop.fieldRevs[field];
    if (baseRev === confirmedRev && currentRev > confirmed.rev) {
      nextBase[field] = currentRev;
      changed = true;
    }
  }
  return changed ? { ...op, baseFieldRevs: nextBase } : op;
};

const rebasedKindForReplay = (
  confirmed: SharedConfirmedState,
  state: SharedConfirmedState,
  op: ChangeKindOp
): ChangeKindOp => {
  const currentDrop = state.drops[op.dropId];
  const currentGear = currentDrop ? state.gear[currentDrop.gearId] : undefined;
  if (!currentGear) return op;
  const confirmedGear = confirmed.gear[currentGear.gearId];
  const confirmedKindRev = confirmedGear?.kindRev ?? 0;
  if (
    op.expectedKindRev === confirmedKindRev &&
    currentGear.kindRev > confirmed.rev
  ) {
    return { ...op, expectedKindRev: currentGear.kindRev };
  }
  return op;
};

const replayOpForState = (
  confirmed: SharedConfirmedState,
  state: SharedConfirmedState,
  op: SharedOp
): SharedOp => {
  if (op.type === 'editDrop') return rebasedEditForReplay(confirmed, state, op);
  if (op.type === 'changeKind')
    return rebasedKindForReplay(confirmed, state, op);
  return op;
};

export const replaySharedState = (
  confirmed: SharedConfirmedState,
  outbox: readonly SharedOutboxOp[]
): SharedConfirmedState => {
  let state = confirmed;
  let syntheticRev = confirmed.rev;
  for (const entry of outbox) {
    if (entry.sessionId !== confirmed.sessionId) continue;
    syntheticRev += 1;
    const op = replayOpForState(confirmed, state, entry.op);
    const outcome = applySharedOp(state, op, {
      opId: entry.opId,
      actorId: entry.owner,
      rev: syntheticRev
    });
    if (outcome.mutated) state = outcome.nextState;
  }
  return state;
};

const stripSharedMove = (move: SharedMove): Placement => ({
  placedAt: move.placedAt,
  ...(move.position !== null
    ? { position: move.position, noPosition: null }
    : { position: null, noPosition: move.noPosition ?? 'no-fix' }),
  ...(move.bait !== undefined ? { bait: move.bait } : {}),
  ...(move.depthFt !== undefined ? { depthFt: move.depthFt } : {})
});

const projectSharedDrop = (drop: SharedDropRecord): Drop => {
  const located =
    drop.position !== null
      ? ({ position: drop.position, noPosition: null } as const)
      : ({ position: null, noPosition: drop.noPosition ?? 'no-fix' } as const);
  const optional = {
    ...(drop.undoneLiftIds && drop.undoneLiftIds.length > 0
      ? { undoneLiftIds: [...drop.undoneLiftIds] }
      : {}),
    ...(drop.moves && drop.moves.length > 0
      ? { moves: drop.moves.map(stripSharedMove) }
      : {})
  };
  const common = {
    id: drop.dropId,
    gearId: drop.gearId,
    placedAt: drop.placedAt,
    ...located,
    label: drop.label,
    bait: drop.bait,
    depthFt: drop.depthFt,
    notes: drop.notes,
    ...optional
  };
  if (drop.liftedAt !== undefined && drop.liftId !== undefined) {
    return {
      ...common,
      liftId: drop.liftId,
      liftedAt: drop.liftedAt,
      collectedAt: null,
      catch: null
    };
  }
  if (drop.collectedAt !== null) {
    return {
      ...common,
      collectedAt: drop.collectedAt,
      catch: drop.catch
    };
  }
  return {
    ...common,
    collectedAt: null,
    catch: null
  };
};

const projectSharedGear = (gear: SharedGearRecord): Gear => ({
  id: gear.gearId,
  ...(gear.code !== undefined ? { code: gear.code } : {}),
  kind: gear.kind,
  number: gear.number
});

export const projectSharedTrip = (state: SharedConfirmedState): Trip => {
  const drops = definedDrops(state)
    .filter((drop) => !drop.deleted)
    .toSorted(
      (a, b) =>
        a.placedAt - b.placedAt ||
        a.createdRev - b.createdRev ||
        a.dropId.localeCompare(b.dropId)
    );
  const usedGearIds = new Set(drops.map((drop) => drop.gearId));
  const gear = definedGear(state)
    .filter((item) => usedGearIds.has(item.gearId) && item.number >= 1)
    .toSorted(
      (a, b) =>
        a.kind.localeCompare(b.kind) ||
        a.number - b.number ||
        a.gearId.localeCompare(b.gearId)
    )
    .map(projectSharedGear);
  const validGearIds = new Set(gear.map((item) => item.id));
  const validDrops = drops
    .filter((drop) => validGearIds.has(drop.gearId))
    .map(projectSharedDrop);
  return {
    id: state.sessionId,
    startedAt: state.startedAt,
    endedAt: state.endedAt,
    gear,
    drops: validDrops,
    next: { pot: state.nextPot, net: state.nextNet }
  };
};

export const stripSharedArchiveTrip = (
  confirmed: SharedConfirmedState,
  archiveTripId: string,
  endedAt?: number
): Trip => {
  const projected = projectSharedTrip(confirmed);
  const resolvedEnded = Math.max(
    projected.startedAt,
    confirmed.endedAt ?? endedAt ?? projected.startedAt
  );
  return {
    ...projected,
    id: archiveTripId,
    endedAt: resolvedEnded
  };
};

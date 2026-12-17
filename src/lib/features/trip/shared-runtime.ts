import { Result } from 'effect';
import type { PlacedDrop } from './drop';
import { CannotDropAgain, SharedSessionEnded } from './failures';
import { canDropAgain, gearCodeKey } from './gear';
import { roughness } from './queries';
import { findDrop, gearName, type DropCommand } from './rules';
import {
  applySharedOp,
  buildConfirmedState,
  dropRecordBytes,
  entityKeysOf,
  estimateSessionBytes,
  firstPlacedAtOf,
  gearRecordBytes,
  isDropActive,
  isValidCatch,
  isValidDepth,
  isValidId,
  isValidLocated,
  isValidMove,
  isValidPosition,
  isValidRetrievalState,
  projectSharedTrip,
  replaySharedState,
  sameSharedOp,
  soakEndedAtOf,
  stripSharedArchiveTrip,
  utf8ByteLength
} from './shared-reducer';
import { sharedTripStore, type SharedTripStore } from './shared-store';
import {
  decodeSharedApplyResult,
  decodeSharedHead,
  decodeSharedLocalState,
  decodeSharedSnapshotPage,
  isSharedMember,
  isSharedRemoteOp,
  isSharedSnapshotOk,
  type PlaceDropOp,
  type SharedConfirmedState,
  type SharedGearRecord,
  type SharedLocalState,
  type SharedOutboxOp
} from './shared-types';
import type { SharedTargetSession, TripStorage } from './storage';
import type { Kind, Located, Trip } from './types';

const existingGearForCode = (
  state: SharedConfirmedState,
  code: string
): SharedGearRecord | undefined => {
  const key = gearCodeKey(code);
  return Object.values(state.gear).find(
    (item): item is SharedGearRecord =>
      item !== undefined && !item.deleted && item.codeKey === key
  );
};

const codeBusyOrOverlaps = (
  state: SharedConfirmedState,
  gear: SharedGearRecord,
  kind: Kind,
  at: number
): boolean => {
  if (gear.kind !== kind) return true;
  for (const drop of Object.values(state.drops)) {
    if (!drop || drop.deleted || drop.gearId !== gear.gearId) continue;
    if (drop.active) return true;
    const end = soakEndedAtOf(drop);
    if (end !== null && end > at) return true;
  }
  return false;
};

const sharedOpFromCommand = (
  current: SharedConfirmedState,
  command: DropCommand,
  where: Located
): Result.Result<PlaceDropOp, CannotDropAgain> => {
  const { target } = command;
  if ('again' in target) {
    const trip = projectSharedTrip(current);
    const source = findDrop([trip], target.again);
    if (
      !source ||
      (target.code !== undefined && source.gear.code !== target.code) ||
      !canDropAgain(source.trip, source.drop, command.tapAt)
    ) {
      return Result.fail(new CannotDropAgain({ dropId: target.again }));
    }
    const details = target.details ?? {
      label: source.drop.label,
      bait: source.drop.bait,
      depthFt: source.drop.depthFt,
      notes: ''
    };
    return Result.succeed({
      type: 'placeDrop',
      dropId: command.dropId,
      gearId: source.gear.id,
      kind: source.gear.kind,
      ...(source.gear.code !== undefined ? { code: source.gear.code } : {}),
      placedAt: command.tapAt,
      position: where.position,
      noPosition: where.noPosition,
      label: details.label,
      bait: details.bait,
      depthFt: details.depthFt,
      notes: details.notes
    });
  }

  const trimmedCode = target.code?.trim();
  const existing = trimmedCode
    ? existingGearForCode(current, trimmedCode)
    : undefined;
  if (
    existing &&
    codeBusyOrOverlaps(current, existing, target.kind, command.tapAt)
  ) {
    return Result.fail(new CannotDropAgain({ dropId: command.dropId }));
  }
  const nextNumber = target.kind === 'pot' ? current.nextPot : current.nextNet;
  const expectedNumber = trimmedCode || existing ? undefined : nextNumber;
  return Result.succeed({
    type: 'placeDrop',
    dropId: command.dropId,
    gearId: existing ? existing.gearId : target.gearId,
    kind: target.kind,
    ...(trimmedCode ? { code: trimmedCode } : {}),
    ...(expectedNumber !== undefined ? { expectedNumber } : {}),
    placedAt: command.tapAt,
    position: where.position,
    noPosition: where.noPosition,
    label: target.details.label,
    bait: target.details.bait,
    depthFt: target.details.depthFt,
    notes: target.details.notes
  });
};

const placedFromProjected = (
  trip: Trip,
  dropId: string,
  opId: string
): Result.Result<PlacedDrop, CannotDropAgain> => {
  const found = findDrop([trip], dropId);
  if (!found) return Result.fail(new CannotDropAgain({ dropId }));
  return Result.succeed({
    trip,
    drop: found.drop,
    name: gearName(found.gear),
    rough: roughness(found.drop.position),
    opId
  });
};

const placeInShared = (
  shared: SharedLocalState,
  captured: SharedTargetSession,
  command: DropCommand,
  where: Located,
  opId: string
): Result.Result<
  {
    put: Trip[];
    remove: string[];
    shared?: SharedLocalState;
    result: PlacedDrop;
  },
  CannotDropAgain | SharedSessionEnded
> => {
  if (
    shared.owner !== captured.owner ||
    shared.session === null ||
    shared.session.sessionId !== captured.sessionId ||
    shared.session.endedAt !== null ||
    shared.session.membershipGen !== captured.membershipGen ||
    shared.confirmed === null
  ) {
    return Result.fail(
      new SharedSessionEnded({ sessionId: captured.sessionId })
    );
  }
  const activeOutbox = shared.outbox.filter(
    (entry) =>
      entry.owner === captured.owner && entry.sessionId === captured.sessionId
  );
  const current = replaySharedState(shared.confirmed, activeOutbox);
  if (current.drops[command.dropId] !== undefined) {
    return Result.map(
      placedFromProjected(projectSharedTrip(current), command.dropId, opId),
      (result) => ({ put: [], remove: [], result })
    );
  }
  const built = sharedOpFromCommand(current, command, where);
  if (Result.isFailure(built)) return Result.fail(built.failure);
  const outcome = applySharedOp(current, built.success, {
    opId,
    actorId: captured.owner,
    rev: current.rev + 1
  });
  if (!outcome.mutated) {
    return Result.fail(new CannotDropAgain({ dropId: command.dropId }));
  }
  const entry: SharedOutboxOp = {
    opId,
    owner: captured.owner,
    sessionId: captured.sessionId,
    membershipGen: captured.membershipGen,
    op: built.success,
    createdAt: command.tapAt
  };
  const nextShared: SharedLocalState = {
    ...shared,
    outbox: [...shared.outbox, entry]
  };
  return Result.map(
    placedFromProjected(
      projectSharedTrip(outcome.nextState),
      command.dropId,
      opId
    ),
    (result) => ({ put: [], remove: [], shared: nextShared, result })
  );
};

const projectActive = (
  confirmed: SharedConfirmedState,
  outbox: readonly SharedOutboxOp[]
): Trip => projectSharedTrip(replaySharedState(confirmed, outbox));

export type SharedTripRuntime = {
  readonly decodeSharedLocalState: typeof decodeSharedLocalState;
  readonly decodeSharedHead: typeof decodeSharedHead;
  readonly decodeSharedSnapshotPage: typeof decodeSharedSnapshotPage;
  readonly decodeSharedApplyResult: typeof decodeSharedApplyResult;
  readonly isSharedMember: typeof isSharedMember;
  readonly isSharedRemoteOp: typeof isSharedRemoteOp;
  readonly isSharedSnapshotOk: typeof isSharedSnapshotOk;
  readonly applySharedOp: typeof applySharedOp;
  readonly buildConfirmedState: typeof buildConfirmedState;
  readonly dropRecordBytes: typeof dropRecordBytes;
  readonly entityKeysOf: typeof entityKeysOf;
  readonly estimateSessionBytes: typeof estimateSessionBytes;
  readonly firstPlacedAtOf: typeof firstPlacedAtOf;
  readonly gearRecordBytes: typeof gearRecordBytes;
  readonly isDropActive: typeof isDropActive;
  readonly isValidCatch: typeof isValidCatch;
  readonly isValidDepth: typeof isValidDepth;
  readonly isValidId: typeof isValidId;
  readonly isValidLocated: typeof isValidLocated;
  readonly isValidMove: typeof isValidMove;
  readonly isValidPosition: typeof isValidPosition;
  readonly isValidRetrievalState: typeof isValidRetrievalState;
  readonly projectSharedTrip: typeof projectSharedTrip;
  readonly replaySharedState: typeof replaySharedState;
  readonly sameSharedOp: typeof sameSharedOp;
  readonly soakEndedAtOf: typeof soakEndedAtOf;
  readonly stripSharedArchiveTrip: typeof stripSharedArchiveTrip;
  readonly utf8ByteLength: typeof utf8ByteLength;
  readonly placeInShared: typeof placeInShared;
  readonly projectActive: typeof projectActive;
  readonly createSharedStore: (storage: TripStorage) => SharedTripStore;
};

export const sharedTripRuntime: SharedTripRuntime = {
  decodeSharedLocalState,
  decodeSharedHead,
  decodeSharedSnapshotPage,
  decodeSharedApplyResult,
  isSharedMember,
  isSharedRemoteOp,
  isSharedSnapshotOk,
  applySharedOp,
  buildConfirmedState,
  dropRecordBytes,
  entityKeysOf,
  estimateSessionBytes,
  firstPlacedAtOf,
  gearRecordBytes,
  isDropActive,
  isValidCatch,
  isValidDepth,
  isValidId,
  isValidLocated,
  isValidMove,
  isValidPosition,
  isValidRetrievalState,
  projectSharedTrip,
  replaySharedState,
  sameSharedOp,
  soakEndedAtOf,
  stripSharedArchiveTrip,
  utf8ByteLength,
  placeInShared,
  projectActive,
  createSharedStore: sharedTripStore
};

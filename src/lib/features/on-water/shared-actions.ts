import { Equal, Result } from 'effect';
import type {
  SharedRemoteEvent,
  SharedSessionController
} from '#lib/features/cloud-sync/index.js';
import {
  availability,
  canChangeKind,
  checkedDetails,
  findDrop,
  gearName,
  isInWater,
  KIND_NAMES,
  ZERO_FIELD_REVS,
  type AdjustSoakOp,
  type Deletion,
  type DropEdit,
  type EditDropBaseRevs,
  type EditDropPatch,
  type Kind,
  type Move,
  type PositionSource,
  type SharedConfirmedState,
  type SharedDropRecord,
  type SharedEditableField,
  type SharedFieldRevs,
  type SharedGearRecord,
  type SharedOp,
  type SharedTripRuntime,
  type Trip
} from '#lib/features/trip/index.js';
import {
  clearSharedPrepStorage,
  type NextDrop,
  type SetupReceipt
} from './next-drop.svelte';
import type { Offer, SaveProblem, SharedEditBase } from './on-water.svelte';
import type { GearRoster } from './roster.svelte';

const UNDO_CHANGED = "Couldn't undo, gear changed";

export type SharedOnWaterHost = {
  readonly trip: () => Trip | null;
  readonly positions: PositionSource;
  readonly roster: GearRoster;
  readonly next: NextDrop;
  readonly trackSaving: <T>(ids: string[], run: () => Promise<T>) => Promise<T>;
  readonly setEnding: (value: boolean) => void;
  readonly clearUnsaved: () => void;
  readonly say: (text: string, offer?: Offer) => void;
  readonly sayPassive: (text: string) => void;
  readonly sayDrop: (
    text: string,
    receipt: SetupReceipt,
    offer?: Offer
  ) => void;
  readonly updateNoticeName: (ids: readonly string[], trip: Trip) => void;
  readonly reload: () => void;
};

export type SharedOnWaterBridge = {
  readonly active: () => boolean;
  readonly syncSharedRoster: () => void;
  readonly isSharedDrop: (dropId: string, tripId?: string) => boolean;
  readonly sharedRevOf: (dropId: string) => {
    readonly rev: number;
    readonly fieldRevs: SharedFieldRevs;
    readonly kindRev: number;
  } | null;
  readonly sharedUndoChanged: () => void;
  readonly sharedRenumbered: (dropId: string, number: number) => void;
  readonly handleSharedRemoteEvent: (event: SharedRemoteEvent) => void;
  readonly undoMove: (
    undo: Extract<Offer, { action: 'undo-move' }>
  ) => Promise<boolean>;
  readonly undoDrop: (
    undo: Extract<Offer, { action: 'undo-drop' }>
  ) => Promise<boolean>;
  readonly restoreDrop: (
    undo: Extract<Offer, { action: 'restore' }>
  ) => Promise<boolean>;
  readonly reassign: (
    dropId: string,
    code: string,
    swapId: string | null
  ) => Promise<SaveProblem | null>;
  readonly adjustSoak: (op: AdjustSoakOp) => Promise<SaveProblem | null>;
  readonly save: (
    dropId: string,
    edit: DropEdit,
    kind: Kind | null,
    sharedBase?: SharedEditBase
  ) => Promise<SaveProblem | null>;
  readonly collect: (dropId: string) => Promise<void>;
  readonly move: (dropId: string) => Promise<boolean>;
  readonly lift: (dropId: string) => Promise<boolean>;
  readonly undoRetrieval: (
    dropId: string,
    name: string,
    action: 'undo-collect' | 'undo-lift',
    opId?: string
  ) => Promise<boolean>;
  readonly remove: (dropId: string) => Promise<boolean>;
  readonly endTrip: (tripId: string) => Promise<boolean | null>;
};

const sharedGearName = (
  state: SharedConfirmedState,
  dropId: string
): string | null => {
  const drop = state.drops[dropId];
  const gear = drop ? state.gear[drop.gearId] : undefined;
  if (!gear) return null;
  return gear.code ?? `${KIND_NAMES[gear.kind]} ${String(gear.number)}`;
};

const buildEditPatch = (
  baseDrop: {
    readonly label: string;
    readonly bait: string;
    readonly depthFt: number | null;
    readonly notes: string;
    readonly catch: DropEdit['catch'];
  },
  checked: {
    readonly label: string;
    readonly bait: string;
    readonly depthFt: number | null;
    readonly notes: string;
  },
  nextCatch: DropEdit['catch'],
  confirmedRevs: SharedFieldRevs,
  captured?: SharedEditBase
): {
  readonly patch: EditDropPatch;
  readonly baseFieldRevs: EditDropBaseRevs;
} => {
  const patch: Record<string, unknown> = {};
  const baseFieldRevs: Record<string, number> = {};
  const revOf = (field: SharedEditableField) =>
    captured?.fieldRevs[field] ?? confirmedRevs[field];
  if (checked.label !== baseDrop.label.trim()) {
    patch.label = checked.label;
    baseFieldRevs.label = revOf('label');
  }
  if (checked.bait !== baseDrop.bait.trim()) {
    patch.bait = checked.bait;
    baseFieldRevs.bait = revOf('bait');
  }
  if (checked.depthFt !== baseDrop.depthFt) {
    patch.depthFt = checked.depthFt;
    baseFieldRevs.depthFt = revOf('depthFt');
  }
  if (checked.notes !== baseDrop.notes.trim()) {
    patch.notes = checked.notes;
    baseFieldRevs.notes = revOf('notes');
  }
  if (!Equal.equals(nextCatch, baseDrop.catch)) {
    patch.catch = nextCatch;
    baseFieldRevs.catch = revOf('catch');
  }
  return { patch, baseFieldRevs };
};

const canUndoSharedDrop = (
  drop: SharedDropRecord | undefined,
  owner: string | null,
  opId: string
): boolean =>
  drop !== undefined &&
  !drop.deleted &&
  drop.createdBy === owner &&
  drop.createdOpId === opId &&
  drop.rev === drop.createdRev;

const canUndoSharedRetrieval = (
  drop: SharedDropRecord | undefined,
  owner: string | null,
  opId: string | undefined
): string | null => {
  const targetOpId = opId ?? drop?.lastRetrievalOpId;
  if (
    !drop ||
    drop.deleted ||
    !targetOpId ||
    drop.lastRetrievalOpId !== targetOpId ||
    drop.lastRetrievalBy !== owner ||
    drop.lastRetrievalRev === undefined ||
    drop.rev !== drop.lastRetrievalRev
  ) {
    return null;
  }
  return targetOpId;
};

const canUndoSharedMove = (
  drop: SharedDropRecord | undefined,
  owner: string | null,
  opId: string,
  moveId: string
): boolean =>
  drop !== undefined &&
  !drop.deleted &&
  drop.active &&
  drop.lastMoveId === moveId &&
  drop.lastMoveOpId === opId &&
  drop.lastMoveBy === owner &&
  drop.lastMoveRev !== undefined &&
  drop.rev === drop.lastMoveRev;

export const createSharedOnWaterActions = (
  host: SharedOnWaterHost,
  shared: SharedSessionController,
  runtime: SharedTripRuntime
): SharedOnWaterBridge => {
  const enqueue = async (
    op: SharedOp,
    opId?: string
  ): Promise<Result.Result<string, 'not-active' | 'storage'>> => {
    if (!shared.active) return Result.fail('not-active');
    return shared.enqueueSharedOp(op, opId);
  };

  host.roster.setSharedBridge({
    active: () => shared.active,
    revOf: (gearId) => shared.confirmed?.gear[gearId]?.rev,
    upsert: async (entries) => {
      for (const entry of entries) {
        const res = await enqueue({
          type: 'upsertRosterGear',
          gearId: entry.gearId,
          code: entry.code,
          kind: entry.kind
        });
        if (Result.isFailure(res)) return false;
      }
      return true;
    },
    rename: async (gearId, code, kind, expectedRev) => {
      const rev = expectedRev ?? shared.confirmed?.gear[gearId]?.rev;
      const res = await enqueue({
        type: 'renameRosterGear',
        gearId,
        code,
        kind,
        ...(rev !== undefined ? { expectedRev: rev } : {})
      });
      return Result.isSuccess(res);
    },
    remove: async (gearId) => {
      const res = await enqueue({
        type: 'removeRosterGear',
        gearId
      });
      return Result.isSuccess(res);
    }
  });

  const sayFinalizedRemote = (
    reason: 'ended' | 'left' | 'removed' | 'expired',
    unsentCount: number
  ) => {
    if (reason === 'removed') {
      host.sayPassive(
        unsentCount > 0 ? 'Removed, unsent edits' : 'Removed from trip'
      );
      return;
    }
    if (reason === 'left') {
      host.sayPassive(
        unsentCount > 0 ? 'Left trip, unsent edits' : 'Left trip'
      );
      return;
    }
    host.sayPassive(
      unsentCount > 0 ? 'Trip ended, unsent edits' : 'Trip ended'
    );
  };

  const commitSave = async (
    dropId: string,
    patch: EditDropPatch,
    baseFieldRevs: EditDropBaseRevs,
    nextKind: Kind | null,
    expectedKindRev: number
  ): Promise<SaveProblem | null> => {
    if (Object.keys(patch).length > 0) {
      const res = await enqueue({
        type: 'editDrop',
        dropId,
        patch,
        baseFieldRevs
      });
      if (Result.isFailure(res)) {
        return res.failure === 'not-active' ? 'gone' : 'storage';
      }
    }
    if (nextKind !== null) {
      const res = await enqueue({
        type: 'changeKind',
        dropId,
        kind: nextKind,
        expectedKindRev
      });
      if (Result.isFailure(res)) {
        return res.failure === 'not-active' ? 'gone' : 'storage';
      }
    }
    return null;
  };

  return {
    active: () => shared.active,
    syncSharedRoster: () => {
      if (!shared.active || !shared.session) {
        host.next.setSharedSession(null, []);
        return;
      }
      const gearMap = shared.replayed?.gear ?? {};
      const records = Object.values(gearMap).filter(
        (item): item is SharedGearRecord => item !== undefined
      );
      host.next.setSharedSession(shared.session.sessionId, records);
    },
    isSharedDrop: (dropId, tripId) => {
      if (!shared.active || !shared.session) return false;
      const trip = host.trip();
      if (!trip || trip.id !== shared.session.sessionId) return false;
      if (tripId !== undefined && tripId !== trip.id) return false;
      return trip.drops.some((drop) => drop.id === dropId);
    },
    sharedRevOf: (dropId) => {
      if (!shared.active) return null;
      const replayed = shared.replayed;
      const confirmed = shared.confirmed;
      const repDrop = replayed?.drops[dropId];
      const confDrop = confirmed?.drops[dropId];
      const target = repDrop ?? confDrop;
      if (!target) return null;
      const confGear = confirmed?.gear[target.gearId];
      const repGear = replayed?.gear[target.gearId];
      return {
        rev: Math.max(repDrop?.rev ?? 0, repGear?.rev ?? 0),
        fieldRevs: confDrop?.fieldRevs ?? ZERO_FIELD_REVS,
        kindRev: confGear?.kindRev ?? 0
      };
    },
    sharedUndoChanged: () => {
      host.say(UNDO_CHANGED);
    },
    sharedRenumbered: (dropId, number) => {
      const replayed = shared.replayed;
      const drop = replayed?.drops[dropId];
      const gear = replayed && drop ? replayed.gear[drop.gearId] : undefined;
      const kindName = KIND_NAMES[gear?.kind ?? 'pot'];
      host.sayPassive(`Saved as ${kindName} ${String(number)}`);
    },
    handleSharedRemoteEvent: (event) => {
      if (event.kind === 'conflict') {
        host.sayPassive('Edit conflict');
        return;
      }
      if (event.kind === 'finalized') {
        clearSharedPrepStorage(event.sessionId);
        if (event.remote) sayFinalizedRemote(event.reason, event.unsentCount);
        return;
      }
      for (const remote of event.ops) {
        if (remote.op.type === 'collectDrop') {
          const name = sharedGearName(event.confirmed, remote.op.dropId);
          if (name) host.sayPassive(`${name} collected`);
        } else if (remote.op.type === 'endSession') {
          host.sayPassive('Trip ended');
        }
      }
    },
    undoMove: async (undo) => {
      if (!shared.active || !undo.opId || !undo.moveId) return false;
      const drop = shared.replayed?.drops[undo.move.dropId];
      if (!canUndoSharedMove(drop, shared.owner, undo.opId, undo.moveId)) {
        host.say(UNDO_CHANGED);
        return true;
      }
      const res = await enqueue({
        type: 'undoMove',
        dropId: undo.move.dropId,
        originalOpId: undo.opId,
        moveId: undo.moveId
      });
      if (Result.isFailure(res)) {
        host.say("Couldn't undo", undo);
        return true;
      }
      host.say(`${undo.name} moved back`);
      return true;
    },
    undoDrop: async (undo) => {
      if (!shared.active || !undo.opId) return false;
      const trip = host.trip();
      const found = trip && findDrop([trip], undo.dropId);
      const drop = shared.replayed?.drops[undo.dropId];
      if (!canUndoSharedDrop(drop, shared.owner, undo.opId)) {
        host.say(UNDO_CHANGED);
        return true;
      }
      const res = await enqueue({
        type: 'undoDrop',
        dropId: undo.dropId,
        originalOpId: undo.opId
      });
      if (Result.isFailure(res)) {
        host.say("Couldn't undo", undo);
        return true;
      }
      const receipt = host.next.undone(undo.dropId, found?.gear.code);
      host.sayDrop(`${undo.name} removed`, receipt);
      return true;
    },
    restoreDrop: async (undo) => {
      if (!shared.active || !undo.sharedDropId) return false;
      const res = await enqueue({
        type: 'restoreDrop',
        dropId: undo.sharedDropId
      });
      if (Result.isFailure(res)) {
        host.say("Couldn't undo", undo);
        return true;
      }
      host.say(`${undo.name} restored`);
      return true;
    },
    reassign: async (dropId, code, swapId) => {
      const ids = swapId === null ? [dropId] : [dropId, swapId];
      const res = await host.trackSaving(ids, () =>
        enqueue({
          type: 'reassignDrop',
          dropId,
          targetCode: code,
          swapDropId: swapId,
          newGearId: crypto.randomUUID()
        })
      );
      if (Result.isFailure(res)) return 'label';
      const trip = host.trip();
      if (trip) host.updateNoticeName(ids, trip);
      return null;
    },
    adjustSoak: async (op) => {
      const result = await host.trackSaving([op.dropId], () => enqueue(op));
      if (Result.isSuccess(result)) return null;
      return result.failure === 'storage' ? 'storage' : 'changed';
    },
    save: async (dropId, edit, kind, sharedBase) => {
      const replayed = shared.replayed;
      const confirmed = shared.confirmed;
      const currentDrop = replayed?.drops[dropId];
      const currentGear =
        replayed && currentDrop ? replayed.gear[currentDrop.gearId] : undefined;
      if (!currentDrop || currentDrop.deleted || !currentGear) return 'gone';
      const checked = checkedDetails(edit.details);
      if (Result.isFailure(checked)) return 'depth';
      if (!runtime.isValidCatch(edit.catch)) return 'catch';
      if (edit.catch !== null && currentDrop.collectedAt === null) {
        return 'uncollected';
      }
      const baseDrop = edit.expected?.drop ?? currentDrop;
      const confirmedRevs =
        confirmed?.drops[dropId]?.fieldRevs ?? ZERO_FIELD_REVS;
      const { patch, baseFieldRevs } = buildEditPatch(
        baseDrop,
        checked.success,
        edit.catch,
        confirmedRevs,
        sharedBase
      );
      const kindChanged =
        kind !== null &&
        kind !== (edit.expected?.gear.kind ?? currentGear.kind);
      const trip = host.trip();
      if (kindChanged && trip && !canChangeKind(trip, currentDrop.gearId)) {
        return 'kind';
      }
      return host.trackSaving([dropId], () =>
        commitSave(
          dropId,
          patch,
          baseFieldRevs,
          kindChanged ? kind : null,
          sharedBase?.kindRev ??
            confirmed?.gear[currentDrop.gearId]?.kindRev ??
            0
        )
      );
    },
    collect: async (dropId) => {
      const trip = host.trip();
      const found = trip && findDrop([trip], dropId);
      if (!found) {
        host.say('That drop is gone');
        return;
      }
      if (found.drop.collectedAt !== null) return;
      const opId = crypto.randomUUID();
      const res = await enqueue(
        { type: 'collectDrop', dropId, at: Date.now() },
        opId
      );
      if (Result.isFailure(res)) {
        host.say("Couldn't collect");
        return;
      }
      const name = gearName(found.gear);
      host.say(`${name} collected`, {
        action: 'undo-collect',
        dropId,
        name,
        opId
      });
    },
    move: async (dropId) => {
      const at = Date.now();
      const where = availability(
        { denied: host.positions.denied(), fix: host.positions.latest() },
        at
      );
      if (where.kind !== 'ready') {
        host.say(
          where.kind === 'denied'
            ? "Couldn't move, location off"
            : "Couldn't move, no fresh position"
        );
        return false;
      }
      const trip = host.trip();
      const found = trip && findDrop([trip], dropId);
      if (!found) {
        host.say('That drop is gone');
        return false;
      }
      if (!isInWater(found.drop)) {
        host.say('Gear no longer in water');
        return false;
      }
      const opId = crypto.randomUUID();
      const moveId = crypto.randomUUID();
      const res = await enqueue(
        {
          type: 'moveDrop',
          dropId,
          moveId,
          at,
          position: {
            lat: where.fix.lat,
            lon: where.fix.lon,
            accuracyM: where.fix.accuracyM
          }
        },
        opId
      );
      if (Result.isFailure(res)) {
        host.say("Couldn't move");
        return false;
      }
      const name = gearName(found.gear);
      const move: Move = {
        dropId,
        placementId: opId,
        placedAt: at,
        moves: (found.drop.moves?.length ?? 0) + 1
      };
      host.say(`${name} moved`, {
        action: 'undo-move',
        move,
        name,
        opId,
        moveId
      });
      return true;
    },
    lift: async (dropId) => {
      const trip = host.trip();
      const found = trip && findDrop([trip], dropId);
      if (!found) {
        host.say('That drop is gone');
        return false;
      }
      if (!isInWater(found.drop)) return false;
      const opId = crypto.randomUUID();
      const res = await host.trackSaving([dropId], () =>
        enqueue(
          {
            type: 'bringAboard',
            dropId,
            liftId: crypto.randomUUID(),
            at: Date.now()
          },
          opId
        )
      );
      if (Result.isFailure(res)) {
        host.say("Couldn't bring aboard, try again");
        return false;
      }
      const name = gearName(found.gear);
      host.say(`${name} aboard`, { action: 'undo-lift', dropId, name, opId });
      return true;
    },
    undoRetrieval: async (dropId, name, action, opId) => {
      const drop = shared.replayed?.drops[dropId];
      const targetOpId = canUndoSharedRetrieval(drop, shared.owner, opId);
      if (!targetOpId) {
        host.say(UNDO_CHANGED);
        return action === 'undo-collect';
      }
      const res = await enqueue({
        type: 'undoRetrieval',
        dropId,
        originalOpId: targetOpId
      });
      if (Result.isFailure(res)) {
        host.say("Couldn't undo", { action, dropId, name, opId: targetOpId });
        return action === 'undo-collect';
      }
      host.say(`${name} back in the water`);
      return true;
    },
    remove: async (dropId) => {
      const trip = host.trip();
      const found = trip && findDrop([trip], dropId);
      if (!found) {
        host.reload();
        return true;
      }
      const res = await enqueue({ type: 'deleteDrop', dropId });
      if (Result.isFailure(res)) {
        host.say("Couldn't delete the drop");
        return false;
      }
      const name = gearName(found.gear);
      const deletion: Deletion = {
        trip: {
          id: found.trip.id,
          startedAt: found.trip.startedAt,
          endedAt: found.trip.endedAt,
          next: found.trip.next
        },
        gear: found.gear,
        drop: found.drop
      };
      host.say(`${name} deleted`, {
        action: 'restore',
        deletion,
        name,
        sharedDropId: dropId
      });
      return true;
    },
    endTrip: async (tripId) => {
      if (!shared.active || shared.session?.sessionId !== tripId) return null;
      host.setEnding(true);
      const outcome = await shared.endSession().finally(() => {
        host.setEnding(false);
      });
      if (outcome.kind !== 'ok') {
        host.say(
          outcome.kind === 'offline'
            ? 'Offline, retry later'
            : "Couldn't end the trip"
        );
        return false;
      }
      host.clearUnsaved();
      host.say('Trip ended');
      return true;
    }
  };
};

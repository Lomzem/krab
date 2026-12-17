import { Effect, Equal, Exit, Result } from 'effect';
import type {
  SharedRemoteEvent,
  SharedSessionController
} from '#lib/features/cloud-sync/index.js';
import {
  availability,
  canChangeKind,
  checkedDetails,
  findDrop,
  gearCodeKey,
  gearName,
  isInWater,
  isValidCatch,
  KIND_NAMES,
  roughness,
  tripBook,
  ZERO_FIELD_REVS,
  type Deletion,
  type DropAttempt,
  type DropEdit,
  type DropNotSaved,
  type DropPhase,
  type DropTarget,
  type EditDropBaseRevs,
  type EditDropPatch,
  type Kind,
  type Move,
  type PlacedDrop,
  type PositionSource,
  type SharedConfirmedState,
  type SharedDropRecord,
  type SharedEditableField,
  type SharedFieldRevs,
  type SharedGearRecord,
  type SharedOp,
  type SharedTripStore,
  type Trips,
  type TripBook,
  type TripSync
} from '#lib/features/trip/index.js';
import { setupSummary, type PrepSetup } from './next-drop-prep';
import {
  clearSharedPrepStorage,
  NextDrop,
  type SetupReceipt
} from './next-drop.svelte';
import { GearRoster } from './roster.svelte';

type DropFailure = Effect.Error<DropAttempt['result']>;

export type SharedEditBase = {
  readonly fieldRevs: Partial<Record<SharedEditableField, number>>;
  readonly kindRev: number | null;
};

export type Offer =
  | { action: 'none' }
  | { action: 'undo-drop'; dropId: string; name: string; opId?: string }
  | {
      action: 'restore';
      deletion: Deletion;
      name: string;
      sharedDropId?: string;
    }
  | {
      action: 'undo-collect';
      dropId: string;
      name: string;
      opId?: string;
      failed?: true;
    }
  | { action: 'undo-lift'; dropId: string; name: string; opId?: string }
  | {
      action: 'undo-move';
      move: Move;
      name: string;
      opId?: string;
      moveId?: string;
    };

export type Undo = Exclude<Offer, { action: 'none' }>;

type UndoCollect = Extract<Offer, { action: 'undo-collect' }>;

export type Notice = { key: number; text: string; offer: Offer };

export type PendingDrop = {
  kind: Kind;
  attempt: DropAttempt;
  phase: DropPhase;
  waited: boolean;
};

export type UnsavedDrop = {
  key: number;
  name: string;
  tapAt: number;
  hasPosition: boolean;
  setup: string;
};

type Unsaved = {
  capture: UnsavedDrop;
  retry: DropNotSaved['retry'];
  target: DropTarget;
};

export type Load = 'opening' | 'ready' | 'failed';

export type SaveProblem =
  | 'changed'
  | 'label'
  | 'depth'
  | 'catch'
  | 'uncollected'
  | 'kind'
  | 'gone'
  | 'storage';

type FailureTag<
  Action extends 'saveDrop' | 'undoCollect' | 'restoreDrop' | 'undoMove'
> = Effect.Error<ReturnType<TripBook[Action]>>['_tag'];

const PROBLEMS: Record<FailureTag<'saveDrop'>, SaveProblem> = {
  DropChanged: 'changed',
  InvalidDepth: 'depth',
  InvalidCatch: 'catch',
  NotCollected: 'uncollected',
  KindLocked: 'kind',
  DropNotFound: 'gone',
  SharedSessionActive: 'changed',
  StorageFailed: 'storage'
};

const UNDO_CHANGED = "Couldn't undo, gear changed";

const droppedText = (placed: PlacedDrop) => {
  if (placed.rough) {
    return `${placed.name} dropped, rough position`;
  }
  if (!placed.drop.position) return `${placed.name} dropped, no position`;
  return `${placed.name} dropped`;
};

const droppedAgainText = (name: string) =>
  `Couldn't undo, ${name} dropped again`;

const undoCollectFailure = (
  tag: FailureTag<'undoCollect'>,
  undo: UndoCollect
): [string, Offer?] => {
  if (tag === 'DroppedAgain') return [droppedAgainText(undo.name)];
  if (tag === 'DropNotFound') return [`Couldn't undo, ${undo.name} is gone`];
  return ["Couldn't undo", { ...undo, failed: true }];
};

const restoreFailure = (
  tag: FailureTag<'restoreDrop'>,
  undo: Extract<Offer, { action: 'restore' }>
): [string, Offer?] => {
  if (tag === 'DroppedAgain') return [droppedAgainText(undo.name)];
  if (tag === 'AnotherTripActive') {
    return ["Couldn't restore, another trip active"];
  }
  return ["Couldn't undo", undo];
};

type MoveFailure = Effect.Error<ReturnType<TripBook['moveDrop']>>;

const moveFailure = (failure: MoveFailure) => {
  if (failure._tag === 'NoFreshFix') {
    return failure.reason === 'denied'
      ? "Couldn't move, location off"
      : "Couldn't move, no fresh position";
  }
  if (failure._tag === 'DropNotFound') return 'That drop is gone';
  if (failure._tag === 'NotInWater') return 'Gear no longer in water';
  return "Couldn't move";
};

const undoMoveFailure = (
  tag: FailureTag<'undoMove'>,
  undo: Extract<Offer, { action: 'undo-move' }>
): [string, Offer?] => {
  if (tag === 'MovedSince') return [`Couldn't undo, ${undo.name} changed`];
  if (tag === 'DropNotFound') return [`Couldn't undo, ${undo.name} is gone`];
  return ["Couldn't undo", undo];
};

const resultOf = <A, E>(
  effect: Effect.Effect<A, E>
): Promise<Result.Result<A, E>> => Effect.runPromise(Effect.result(effect));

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

export class OnWater {
  #trips = $state.raw<Trips>({ active: null, past: [] });
  load = $state<Load>('opening');
  #notice = $state.raw<Notice | null>(null);
  #unsaved = $state.raw<readonly Unsaved[]>([]);
  #retrying = $state(false);
  #ending = $state(false);
  localTick = $state(0);
  readonly unsaved = $derived(this.#unsaved.map(({ capture }) => capture));
  pending = $state.raw<PendingDrop | null>(null);
  readonly next = new NextDrop();
  readonly roster = new GearRoster(this.next);
  #saving = $state.raw<readonly string[][]>([]);
  readonly #book: TripBook;
  readonly #positions: PositionSource;
  #shared: SharedSessionController | null = null;
  #observers: readonly (() => void)[] = [];
  #queuedObservers: readonly ((pending: number) => void)[] = [];
  #shown = 0;
  #noticeKey = 0;

  constructor(positions: PositionSource) {
    this.#positions = positions;
    this.#book = tripBook({
      positions,
      stored: (trips) => {
        this.#trips = trips;
        this.load = 'ready';
        this.#shown += 1;
        for (const observer of this.#observers) observer();
      },
      queued: (pending) => {
        for (const observer of this.#queuedObservers) observer(pending);
      }
    });
    void this.reload();
  }

  get notice() {
    return this.#notice;
  }

  get retrying() {
    return this.#retrying;
  }

  get trip() {
    return this.#trips.active;
  }

  get past() {
    return this.#trips.past;
  }

  get sync(): TripSync {
    return this.#book.sync;
  }

  get sharedStore(): SharedTripStore {
    return this.#book.shared;
  }

  attachShared(controller: SharedSessionController | null) {
    this.#shared = controller;
    if (!controller) {
      this.roster.setSharedBridge(null);
      this.next.setSharedSession(null, []);
      return;
    }
    this.roster.setSharedBridge({
      active: () => controller.active,
      upsert: async (entries) => {
        for (const entry of entries) {
          const res = await this.#enqueueShared({
            type: 'upsertRosterGear',
            gearId: entry.gearId,
            code: entry.code,
            kind: entry.kind
          });
          if (Result.isFailure(res)) return false;
        }
        return true;
      },
      rename: async (gearId, code, kind) => {
        const expectedRev = controller.confirmed?.gear[gearId]?.rev;
        const res = await this.#enqueueShared({
          type: 'renameRosterGear',
          gearId,
          code,
          kind,
          ...(expectedRev !== undefined ? { expectedRev } : {})
        });
        return Result.isSuccess(res);
      },
      remove: async (gearId) => {
        const res = await this.#enqueueShared({
          type: 'removeRosterGear',
          gearId
        });
        return Result.isSuccess(res);
      }
    });
  }

  syncSharedRoster() {
    const shared = this.#shared;
    if (!shared?.active || !shared.session) {
      this.next.setSharedSession(null, []);
      return;
    }
    const gearMap = shared.replayed?.gear ?? {};
    const records = Object.values(gearMap).filter(
      (item): item is SharedGearRecord => item !== undefined
    );
    this.next.setSharedSession(shared.session.sessionId, records);
  }

  isSharedDrop(dropId: string): boolean {
    const shared = this.#shared;
    if (!shared?.active || !shared.session) return false;
    return (
      this.trip?.id === shared.session.sessionId &&
      this.trip.drops.some((drop) => drop.id === dropId)
    );
  }

  sharedRevOf(dropId: string): {
    readonly rev: number;
    readonly fieldRevs: SharedFieldRevs;
    readonly kindRev: number;
  } | null {
    const shared = this.#shared;
    if (!shared?.active) return null;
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
  }

  sharedUndoChanged() {
    this.#say(UNDO_CHANGED);
  }

  sharedRenumbered(dropId: string, number: number) {
    const replayed = this.#shared?.replayed;
    const drop = replayed?.drops[dropId];
    const gear = replayed && drop ? replayed.gear[drop.gearId] : undefined;
    const kindName = KIND_NAMES[gear?.kind ?? 'pot'];
    this.#sayPassive(`Saved as ${kindName} ${String(number)}`);
  }

  handleSharedRemoteEvent(event: SharedRemoteEvent) {
    if (event.kind === 'conflict') {
      this.#sayPassive('Edit conflict');
      return;
    }
    if (event.kind === 'finalized') {
      clearSharedPrepStorage(event.sessionId);
      if (event.remote)
        this.#sayFinalizedRemote(event.reason, event.unsentCount);
      return;
    }
    for (const remote of event.ops) {
      if (remote.op.type === 'collectDrop') {
        const name = sharedGearName(event.confirmed, remote.op.dropId);
        if (name) this.#sayPassive(`${name} collected`);
      } else if (remote.op.type === 'endSession') {
        this.#sayPassive('Trip ended');
      }
    }
  }

  #sayFinalizedRemote(
    reason: 'ended' | 'left' | 'removed' | 'expired',
    unsentCount: number
  ) {
    if (reason === 'removed') {
      this.#sayPassive(
        unsentCount > 0 ? 'Removed, unsent edits' : 'Removed from trip'
      );
      return;
    }
    if (reason === 'left') {
      this.#sayPassive(
        unsentCount > 0 ? 'Left trip, unsent edits' : 'Left trip'
      );
      return;
    }
    this.#sayPassive(
      unsentCount > 0 ? 'Trip ended, unsent edits' : 'Trip ended'
    );
  }

  sayPassive(text: string) {
    this.#sayPassive(text);
  }

  sayNotice(text: string) {
    this.#say(text);
  }

  observeStored(observer: () => void) {
    this.#observers = [...this.#observers, observer];
  }

  observeQueued(observer: (pending: number) => void) {
    this.#queuedObservers = [...this.#queuedObservers, observer];
  }

  drop(kind: Kind, code?: string) {
    const details =
      code === undefined ? this.next.details : this.next.detailsFor(code);
    return this.#place({ kind, details, code }, kind);
  }

  dropAgain(dropId: string) {
    const found = this.trip && findDrop([this.trip], dropId);
    if (!found) return Promise.resolve(false);
    const repeat = this.roster.repeatFor(found.gear, found.drop);
    if (!repeat) return Promise.resolve(false);
    const { code, kind } = found.gear;
    const { details, setup } = repeat;
    return this.#place(
      { again: dropId, code, details },
      kind,
      gearName(found.gear),
      setup ?? undefined
    );
  }

  placementBlocked(code?: string, again?: string) {
    if (this.pending || this.#ending || this.#retrying) return true;
    return this.#unsaved.some(
      ({ target }) =>
        (again !== undefined && 'again' in target && target.again === again) ||
        (code !== undefined &&
          target.code !== undefined &&
          gearCodeKey(target.code) === gearCodeKey(code))
    );
  }

  async #place(
    target: DropTarget,
    kind: Kind,
    name = target.code ?? (target.details?.label || KIND_NAMES[kind]),
    setup: PrepSetup | undefined = target.details
  ) {
    if (
      this.placementBlocked(
        target.code,
        'again' in target ? target.again : undefined
      )
    )
      return false;
    if (this.#shared?.active) this.localTick += 1;
    const attempt = this.#book.placeDrop(target);
    const waited = attempt.phase() === 'acquiring';
    this.pending = { kind, attempt, phase: attempt.phase(), waited };
    const unfollow = attempt.subscribe(() => {
      this.pending = { kind, attempt, phase: attempt.phase(), waited };
    });
    const outcome = await resultOf(attempt.result).finally(() => {
      unfollow();
      this.pending = null;
    });
    if (Result.isFailure(outcome))
      this.#failed(
        outcome.failure,
        target,
        name,
        setup ? setupSummary(setup) : ''
      );
    else this.#placed(outcome.success, target);
    return true;
  }

  async retry(key: number) {
    const entry = this.#unsaved.at(0);
    if (
      entry?.capture.key !== key ||
      this.pending ||
      this.#retrying ||
      this.#ending
    )
      return;
    this.#retrying = true;
    const outcome = await resultOf(entry.retry).finally(() => {
      this.#retrying = false;
    });
    if (Result.isFailure(outcome)) {
      if (outcome.failure._tag === 'SharedSessionEnded') {
        this.#unsaved = this.#unsaved.slice(1);
        this.#say('Shared trip ended');
        return;
      }
      if (outcome.failure._tag === 'SharedSessionActive') {
        this.#say('Shared trip active');
        return;
      }
      this.#say(
        outcome.failure._tag === 'CannotDropAgain'
          ? `Can't drop ${entry.capture.name} again`
          : `Couldn't save ${entry.capture.name}`
      );
      return;
    }
    this.#unsaved = this.#unsaved.slice(1);
    this.#placed(outcome.success, entry.target);
  }

  discard(key: number) {
    if (
      this.#retrying ||
      this.#ending ||
      this.#unsaved.at(0)?.capture.key !== key
    )
      return;
    this.#unsaved = this.#unsaved.slice(1);
  }

  #failed(
    failure: DropFailure,
    target: DropTarget,
    name: string,
    setup: string
  ) {
    if (failure._tag === 'DropCancelled') {
      this.#say('Drop cancelled');
      return;
    }
    if (failure._tag === 'CannotDropAgain') {
      this.#say("Couldn't drop that gear again");
      return;
    }
    if (failure._tag === 'SharedSessionEnded') {
      this.#say('Shared trip ended');
      return;
    }
    if (failure._tag === 'SharedSessionActive') {
      this.#say('Shared trip active');
      return;
    }
    this.#noticeKey += 1;
    const entry = {
      capture: {
        key: this.#noticeKey,
        name,
        tapAt: failure.tapAt,
        hasPosition: failure.hasPosition,
        setup
      },
      retry: failure.retry,
      target
    };
    this.#notice = null;
    this.#unsaved = [...this.#unsaved, entry];
  }

  #placed(placed: PlacedDrop, target: DropTarget) {
    this.localTick += 1;
    const receipt = this.next.placed(
      target.details,
      placed.drop.id,
      target.code
    );
    this.#sayDrop(droppedText(placed), receipt, {
      action: 'undo-drop',
      dropId: placed.drop.id,
      name: placed.name,
      ...(placed.opId !== undefined ? { opId: placed.opId } : {})
    });
  }

  #sayDrop(text: string, receipt: SetupReceipt, offer?: Offer) {
    this.#say(receipt.setupSaved ? text : `${text}, setup not saved`, offer);
  }

  saving(dropId: string) {
    return this.#saving.some((ids) => ids.includes(dropId));
  }

  get undoBlocked() {
    const offer = this.notice?.offer;
    return (
      (offer?.action === 'undo-collect' || offer?.action === 'undo-lift') &&
      this.saving(offer.dropId)
    );
  }

  async undo(undo: Undo) {
    if (undo.action === 'undo-lift')
      return this.undoLift(undo.dropId, undo.name, undo.opId);
    if (undo.action === 'undo-collect')
      return this.undoCollect(undo.dropId, undo.name, undo.opId);
    if (undo.action === 'undo-move') return this.#undoMove(undo);
    if (undo.action === 'undo-drop') return this.#undoDrop(undo);
    return this.#restoreDrop(undo);
  }

  async #undoMove(undo: Extract<Offer, { action: 'undo-move' }>) {
    if (this.#shared?.active && undo.opId && undo.moveId) {
      const drop = this.#shared.replayed?.drops[undo.move.dropId];
      if (
        !canUndoSharedMove(drop, this.#shared.owner, undo.opId, undo.moveId)
      ) {
        this.#say(UNDO_CHANGED);
        return true;
      }
      const res = await this.#enqueueShared({
        type: 'undoMove',
        dropId: undo.move.dropId,
        originalOpId: undo.opId,
        moveId: undo.moveId
      });
      if (Result.isFailure(res)) {
        this.#say("Couldn't undo", undo);
        return true;
      }
      this.#say(`${undo.name} moved back`);
      return true;
    }
    const back = await resultOf(this.#book.undoMove(undo.move));
    if (Result.isFailure(back)) {
      this.#say(...undoMoveFailure(back.failure._tag, undo));
      return true;
    }
    this.#say(`${back.success.name} moved back`);
    return true;
  }

  async #undoDrop(undo: Extract<Offer, { action: 'undo-drop' }>) {
    if (this.#shared?.active && undo.opId) {
      const found = this.trip && findDrop([this.trip], undo.dropId);
      const drop = this.#shared.replayed?.drops[undo.dropId];
      if (!canUndoSharedDrop(drop, this.#shared.owner, undo.opId)) {
        this.#say(UNDO_CHANGED);
        return true;
      }
      const res = await this.#enqueueShared({
        type: 'undoDrop',
        dropId: undo.dropId,
        originalOpId: undo.opId
      });
      if (Result.isFailure(res)) {
        this.#say("Couldn't undo", undo);
        return true;
      }
      const receipt = this.next.undone(undo.dropId, found?.gear.code);
      this.#sayDrop(`${undo.name} removed`, receipt);
      return true;
    }
    const found = this.trip && findDrop([this.trip], undo.dropId);
    const exit = await Effect.runPromiseExit(this.#book.undoDrop(undo.dropId));
    if (Exit.isFailure(exit)) {
      this.#say("Couldn't undo", undo);
      return true;
    }
    if (exit.value?.drops.some((drop) => drop.id === undo.dropId)) {
      this.#say(`Couldn't undo, ${undo.name} changed`);
      return true;
    }
    const receipt = this.next.undone(undo.dropId, found?.gear.code);
    this.#sayDrop(`${undo.name} removed`, receipt);
    return true;
  }

  async #restoreDrop(undo: Extract<Offer, { action: 'restore' }>) {
    if (this.#shared?.active && undo.sharedDropId) {
      const res = await this.#enqueueShared({
        type: 'restoreDrop',
        dropId: undo.sharedDropId
      });
      if (Result.isFailure(res)) {
        this.#say("Couldn't undo", undo);
        return true;
      }
      this.#say(`${undo.name} restored`);
      return true;
    }
    const restored = await resultOf(this.#book.restoreDrop(undo.deletion));
    if (Result.isFailure(restored)) {
      this.#say(...restoreFailure(restored.failure._tag, undo));
      return true;
    }
    this.#say(`${undo.name} restored`);
    return true;
  }

  async reassign(
    dropId: string,
    code: string,
    swapId: string | null
  ): Promise<SaveProblem | null> {
    if (this.isSharedDrop(dropId)) {
      return this.#reassignShared(dropId, code, swapId);
    }
    const ids = swapId === null ? [dropId] : [dropId, swapId];
    const changed = await this.#trackSave(
      ids,
      this.#book.reassign(dropId, code, swapId)
    );
    if (Result.isFailure(changed)) return 'label';
    this.#updateNoticeName(ids, changed.success.trip);
    return null;
  }

  async #reassignShared(
    dropId: string,
    code: string,
    swapId: string | null
  ): Promise<SaveProblem | null> {
    const ids = swapId === null ? [dropId] : [dropId, swapId];
    this.#saving = [...this.#saving, ids];
    const res = await this.#enqueueShared({
      type: 'reassignDrop',
      dropId,
      targetCode: code,
      swapDropId: swapId,
      newGearId: crypto.randomUUID()
    }).finally(() => {
      this.#saving = this.#saving.filter((pending) => pending !== ids);
    });
    if (Result.isFailure(res)) return 'label';
    if (this.trip) this.#updateNoticeName(ids, this.trip);
    return null;
  }

  #updateNoticeName(
    ids: readonly string[],
    trip: NonNullable<OnWater['trip']>
  ) {
    const notice = this.#notice;
    if (!notice) return;
    const { offer } = notice;
    if (offer.action !== 'undo-drop' && offer.action !== 'undo-move') return;
    const id = offer.action === 'undo-drop' ? offer.dropId : offer.move.dropId;
    if (!ids.includes(id)) return;
    const found = findDrop([trip], id);
    if (!found) return;
    const name = gearName(found.gear);
    const text =
      offer.action === 'undo-move'
        ? `${name} moved`
        : droppedText({
            ...found,
            name,
            rough: roughness(found.drop.position)
          });
    this.#notice = { ...notice, text, offer: { ...offer, name } };
  }

  #trackSave<A, E>(ids: string[], effect: Effect.Effect<A, E>) {
    this.#saving = [...this.#saving, ids];
    return resultOf(effect).finally(() => {
      this.#saving = this.#saving.filter((pending) => pending !== ids);
    });
  }

  async save(
    dropId: string,
    edit: DropEdit,
    kind: Kind | null,
    sharedBase?: SharedEditBase
  ): Promise<SaveProblem | null> {
    if (this.isSharedDrop(dropId)) {
      return this.#saveShared(dropId, edit, kind, sharedBase);
    }
    const saved = await this.#trackSave(
      [dropId],
      this.#book.saveDrop(dropId, edit, kind)
    );
    if (Result.isFailure(saved)) {
      if (saved.failure._tag === 'DropChanged') await this.reload();
      return PROBLEMS[saved.failure._tag];
    }
    if (saved.success.catchRecorded) this.#retireCollectUndo(dropId);
    return null;
  }

  async #saveShared(
    dropId: string,
    edit: DropEdit,
    kind: Kind | null,
    sharedBase?: SharedEditBase
  ): Promise<SaveProblem | null> {
    const shared = this.#shared;
    const replayed = shared?.replayed;
    const confirmed = shared?.confirmed;
    const currentDrop = replayed?.drops[dropId];
    const currentGear =
      replayed && currentDrop ? replayed.gear[currentDrop.gearId] : undefined;
    if (!shared || !currentDrop || currentDrop.deleted || !currentGear) {
      return 'gone';
    }
    const checked = checkedDetails(edit.details);
    if (Result.isFailure(checked)) return 'depth';
    if (!isValidCatch(edit.catch)) return 'catch';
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
      kind !== null && kind !== (edit.expected?.gear.kind ?? currentGear.kind);
    if (
      kindChanged &&
      this.trip &&
      !canChangeKind(this.trip, currentDrop.gearId)
    ) {
      return 'kind';
    }
    const ids = [dropId];
    this.#saving = [...this.#saving, ids];
    const problem = await this.#commitSharedSave(
      dropId,
      currentDrop.gearId,
      patch,
      baseFieldRevs,
      kindChanged ? kind : null,
      sharedBase?.kindRev ?? confirmed?.gear[currentDrop.gearId]?.kindRev ?? 0
    ).finally(() => {
      this.#saving = this.#saving.filter((pending) => pending !== ids);
    });
    if (problem === null && edit.catch !== null)
      this.#retireCollectUndo(dropId);
    return problem;
  }

  async #commitSharedSave(
    dropId: string,
    _gearId: string,
    patch: EditDropPatch,
    baseFieldRevs: EditDropBaseRevs,
    nextKind: Kind | null,
    expectedKindRev: number
  ): Promise<SaveProblem | null> {
    if (Object.keys(patch).length > 0) {
      const res = await this.#enqueueShared({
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
      const res = await this.#enqueueShared({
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
  }

  async collect(dropId: string) {
    if (this.isSharedDrop(dropId)) {
      await this.#collectShared(dropId);
      return;
    }
    const collected = await resultOf(this.#book.collect(dropId));
    if (Result.isFailure(collected)) {
      this.#say(
        collected.failure._tag === 'DropNotFound'
          ? 'That drop is gone'
          : "Couldn't collect"
      );
      return;
    }
    const { name, changed } = collected.success;
    if (changed)
      this.#say(`${name} collected`, { action: 'undo-collect', dropId, name });
  }

  async #collectShared(dropId: string) {
    const found = this.trip && findDrop([this.trip], dropId);
    if (!found) {
      this.#say('That drop is gone');
      return;
    }
    if (found.drop.collectedAt !== null) return;
    const opId = crypto.randomUUID();
    const res = await this.#enqueueShared(
      { type: 'collectDrop', dropId, at: Date.now() },
      opId
    );
    if (Result.isFailure(res)) {
      this.#say("Couldn't collect");
      return;
    }
    const name = gearName(found.gear);
    this.#say(`${name} collected`, {
      action: 'undo-collect',
      dropId,
      name,
      opId
    });
  }

  async move(dropId: string) {
    if (this.isSharedDrop(dropId)) return this.#moveShared(dropId);
    const moved = await resultOf(this.#book.moveDrop(dropId));
    if (Result.isFailure(moved)) {
      this.#say(moveFailure(moved.failure));
      return false;
    }
    const { name, move } = moved.success;
    this.#say(`${name} moved`, { action: 'undo-move', move, name });
    return true;
  }

  async #moveShared(dropId: string): Promise<boolean> {
    const at = Date.now();
    const where = availability(
      { denied: this.#positions.denied(), fix: this.#positions.latest() },
      at
    );
    if (where.kind !== 'ready') {
      this.#say(
        where.kind === 'denied'
          ? "Couldn't move, location off"
          : "Couldn't move, no fresh position"
      );
      return false;
    }
    const found = this.trip && findDrop([this.trip], dropId);
    if (!found) {
      this.#say('That drop is gone');
      return false;
    }
    if (!isInWater(found.drop)) {
      this.#say('Gear no longer in water');
      return false;
    }
    const opId = crypto.randomUUID();
    const moveId = crypto.randomUUID();
    const res = await this.#enqueueShared(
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
      this.#say("Couldn't move");
      return false;
    }
    const name = gearName(found.gear);
    const move: Move = {
      dropId,
      placedAt: at,
      moves: (found.drop.moves?.length ?? 0) + 1
    };
    this.#say(`${name} moved`, {
      action: 'undo-move',
      move,
      name,
      opId,
      moveId
    });
    return true;
  }

  async lift(dropId: string) {
    if (this.saving(dropId)) return false;
    if (this.isSharedDrop(dropId)) return this.#liftShared(dropId);
    const lifted = await this.#trackSave([dropId], this.#book.lift(dropId));
    if (Result.isFailure(lifted)) {
      this.#say(
        lifted.failure._tag === 'DropNotFound'
          ? 'That drop is gone'
          : "Couldn't bring aboard, try again"
      );
      return false;
    }
    const { name, changed } = lifted.success;
    if (changed)
      this.#say(`${name} aboard`, { action: 'undo-lift', dropId, name });
    return changed;
  }

  async #liftShared(dropId: string): Promise<boolean> {
    const found = this.trip && findDrop([this.trip], dropId);
    if (!found) {
      this.#say('That drop is gone');
      return false;
    }
    if (!isInWater(found.drop)) return false;
    const ids = [dropId];
    const opId = crypto.randomUUID();
    this.#saving = [...this.#saving, ids];
    const res = await this.#enqueueShared(
      {
        type: 'bringAboard',
        dropId,
        liftId: crypto.randomUUID(),
        at: Date.now()
      },
      opId
    ).finally(() => {
      this.#saving = this.#saving.filter((pending) => pending !== ids);
    });
    if (Result.isFailure(res)) {
      this.#say("Couldn't bring aboard, try again");
      return false;
    }
    const name = gearName(found.gear);
    this.#say(`${name} aboard`, { action: 'undo-lift', dropId, name, opId });
    return true;
  }

  async undoLift(dropId: string, name: string, opId?: string) {
    if (this.saving(dropId)) return false;
    if (this.isSharedDrop(dropId)) {
      return this.#undoSharedRetrieval(dropId, name, 'undo-lift', opId);
    }
    const undone = await this.#trackSave([dropId], this.#book.undoLift(dropId));
    if (Result.isFailure(undone)) {
      if (undone.failure._tag === 'DroppedAgain')
        this.#say(droppedAgainText(name));
      else if (undone.failure._tag === 'DropNotFound')
        this.#say(`Couldn't undo, ${name} is gone`);
      else this.#say("Couldn't undo", { action: 'undo-lift', dropId, name });
      return false;
    }
    if (undone.success.changed)
      this.#say(`${undone.success.name} back in the water`);
    return undone.success.changed;
  }

  async undoCollect(dropId: string, name: string, opId?: string) {
    if (this.saving(dropId)) return false;
    if (this.isSharedDrop(dropId)) {
      return this.#undoSharedRetrieval(dropId, name, 'undo-collect', opId);
    }
    const undone = await resultOf(this.#book.undoCollect(dropId));
    if (Result.isFailure(undone)) {
      this.#say(
        ...undoCollectFailure(undone.failure._tag, {
          action: 'undo-collect',
          dropId,
          name
        })
      );
      return true;
    }
    if (undone.success.changed) {
      this.#say(
        undone.success.catchCleared
          ? `${undone.success.name} back in, catch cleared`
          : `${undone.success.name} back in the water`
      );
      return true;
    }
    this.#retireCollectUndo(dropId);
    return true;
  }

  async #undoSharedRetrieval(
    dropId: string,
    name: string,
    action: 'undo-collect' | 'undo-lift',
    opId?: string
  ): Promise<boolean> {
    const shared = this.#shared;
    const drop = shared?.replayed?.drops[dropId];
    const targetOpId = canUndoSharedRetrieval(
      drop,
      shared?.owner ?? null,
      opId
    );
    if (!targetOpId) {
      this.#say(UNDO_CHANGED);
      return action === 'undo-collect';
    }
    const res = await this.#enqueueShared({
      type: 'undoRetrieval',
      dropId,
      originalOpId: targetOpId
    });
    if (Result.isFailure(res)) {
      this.#say("Couldn't undo", { action, dropId, name, opId: targetOpId });
      return action === 'undo-collect';
    }
    this.#say(`${name} back in the water`);
    return true;
  }

  #retireCollectUndo(dropId: string) {
    const offer = this.#notice?.offer;
    if (offer?.action === 'undo-collect' && offer.dropId === dropId) {
      this.#notice = null;
    }
  }

  async remove(dropId: string) {
    if (this.isSharedDrop(dropId)) return this.#removeShared(dropId);
    const deleted = await resultOf(this.#book.deleteDrop(dropId));
    if (Result.isFailure(deleted)) {
      const alreadyGone = deleted.failure._tag === 'DropNotFound';
      if (alreadyGone) {
        void this.reload();
        return true;
      }
      this.#say("Couldn't delete the drop");
      return false;
    }
    const { name, deletion } = deleted.success;
    this.#say(`${name} deleted`, { action: 'restore', deletion, name });
    return true;
  }

  async #removeShared(dropId: string): Promise<boolean> {
    const found = this.trip && findDrop([this.trip], dropId);
    if (!found) {
      void this.reload();
      return true;
    }
    const res = await this.#enqueueShared({ type: 'deleteDrop', dropId });
    if (Result.isFailure(res)) {
      this.#say("Couldn't delete the drop");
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
    this.#say(`${name} deleted`, {
      action: 'restore',
      deletion,
      name,
      sharedDropId: dropId
    });
    return true;
  }

  async endTrip(tripId: string, unsaved: 'keep' | 'discard' = 'keep') {
    if (this.#unsaved.length && unsaved !== 'discard') return false;
    if (this.pending || this.#ending || this.#retrying) return false;
    if (this.#shared?.active && this.#shared.session?.sessionId === tripId) {
      return this.#endSharedTrip();
    }
    this.#ending = true;
    const ended = await resultOf(this.#book.endTrip(tripId)).finally(() => {
      this.#ending = false;
    });
    if (Result.isFailure(ended) && ended.failure._tag === 'StorageFailed') {
      this.#say("Couldn't end the trip");
      return false;
    }
    if (Result.isFailure(ended)) void this.reload();
    this.#unsaved = [];
    this.#say('Trip ended');
    return true;
  }

  async #endSharedTrip(): Promise<boolean> {
    const shared = this.#shared;
    if (!shared?.active) return false;
    this.#ending = true;
    const outcome = await shared.endSession().finally(() => {
      this.#ending = false;
    });
    if (outcome.kind !== 'ok') {
      this.#say(
        outcome.kind === 'offline'
          ? 'Offline, retry later'
          : "Couldn't end the trip"
      );
      return false;
    }
    this.#unsaved = [];
    this.#say('Trip ended');
    return true;
  }

  async deleteTrip(tripId: string) {
    const deleted = await resultOf(this.#book.deleteTrip(tripId));
    if (Result.isFailure(deleted)) {
      this.#say("Couldn't delete the trip");
      return false;
    }
    this.#say('Trip deleted');
    return true;
  }

  saveLost(name: string) {
    this.#say(`Couldn't save ${name}`);
  }

  preparationCleared(code: string | null) {
    if (this.#notice && this.#notice.offer.action !== 'none') return;
    this.#say(code ? `${code} preparation cleared` : 'Preparation cleared');
  }

  dismiss(key: number) {
    if (this.#notice?.key === key) this.#notice = null;
  }

  async reload() {
    const shown = this.#shown;
    const loaded = await resultOf(this.#book.trips());
    if (Result.isFailure(loaded) && shown === this.#shown) this.load = 'failed';
  }

  async #enqueueShared(
    op: SharedOp,
    opId?: string
  ): Promise<Result.Result<string, 'not-active' | 'storage'>> {
    if (!this.#shared?.active) return Result.fail('not-active');
    this.localTick += 1;
    const res = await this.#shared.enqueueSharedOp(op, opId);
    if (Result.isSuccess(res)) this.localTick += 1;
    return res;
  }

  #sayPassive(text: string) {
    if (this.#notice && this.#notice.offer.action !== 'none') return;
    this.#say(text);
  }

  #say(text: string, offer: Offer = { action: 'none' }) {
    this.#noticeKey += 1;
    this.#notice = { key: this.#noticeKey, text, offer };
  }
}

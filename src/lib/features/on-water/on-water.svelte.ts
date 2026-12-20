import { Effect, Equal, Exit, Result } from 'effect';
import type { SharedRemoteEvent } from '#lib/features/cloud-sync/index.js';
import {
  findDrop,
  gearCodeKey,
  gearName,
  KIND_NAMES,
  roughness,
  tripBook,
  type CheckedDetails,
  type AdjustSoakOp,
  type Deletion,
  type DropAttempt,
  type DropCapture,
  type DropEdit,
  type DropPhase,
  type DropTarget,
  type Kind,
  type Move,
  type PlacedDrop,
  type PositionSource,
  type SharedEditableField,
  type SharedFieldRevs,
  type SharedTripStore,
  type Trips,
  type UnreadableRecord,
  type TripBook,
  type TripSync
} from '#lib/features/trip/index.js';
import {
  alreadyRemoved,
  forgetDrop,
  keepDrop,
  keptDrops
} from './unsaved-drops';
import { setupSummary, type PrepSetup } from './next-drop-prep';
import { NextDrop, type SetupReceipt } from './next-drop.svelte';
import { GearRoster } from './roster.svelte';
import type { SharedOnWaterBridge, SharedOnWaterHost } from './shared-actions';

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
  | { action: 'undo-end'; tripId: string; endedAt: number }
  | {
      action: 'undo-move';
      move: Move;
      name: string;
      opId?: string;
      moveId?: string;
    };

export type Undo = Exclude<Offer, { action: 'none' }>;

type UndoCollect = Extract<Offer, { action: 'undo-collect' }>;

export type Notice = {
  key: number;
  text: string;
  offer: Offer;
  dismiss: () => void;
};

export type PendingDrop = {
  kind: Kind;
  attempt: DropAttempt;
  phase: DropPhase;
  waited: boolean;
};

export type UnsavedProblem =
  | 'trip-changed'
  | 'shared-ended'
  | 'shared-active'
  | 'cannot-drop-again';

export type UnsavedDrop = {
  id: string;
  name: string;
  kind: Kind | null;
  tapAt: number;
  where: DropCapture['where'];
  setup: string;
  kept: boolean;
  problem: UnsavedProblem | null;
};

const UNSAVED_PROBLEMS: Partial<Record<DropFailure['_tag'], UnsavedProblem>> = {
  TripChanged: 'trip-changed',
  SharedSessionEnded: 'shared-ended',
  SharedSessionActive: 'shared-active',
  CannotDropAgain: 'cannot-drop-again'
};

type Unsaved = {
  capture: UnsavedDrop;
  drop: DropCapture;
  target?: DropTarget;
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

export class OnWater {
  #trips = $state.raw<Trips>({ active: null, past: [] });
  load = $state<Load>('opening');
  unreadable = $state.raw<readonly UnreadableRecord[]>([]);
  damaged = $state(false);
  blocked = $state(false);
  #notice = $state.raw<Notice | null>(null);
  #entries = $state.raw<readonly Unsaved[]>([]);
  #owner = $state<string | null>();
  readonly #unsaved = $derived(
    this.#entries.filter(({ drop, target }) =>
      this.#owner === undefined
        ? target !== undefined
        : drop.scope.owner === this.#owner
    )
  );
  #retrying = $state(false);
  #ending = $state(false);
  readonly unsaved = $derived(
    this.#unsaved.map(({ capture, drop: { command } }) =>
      capture.kind !== null || !('again' in command.target)
        ? capture
        : {
            ...capture,
            kind:
              findDrop(this.#visible, command.target.again)?.gear.kind ?? null
          }
    )
  );

  pending = $state.raw<PendingDrop | null>(null);
  readonly next = new NextDrop();
  readonly roster = new GearRoster(this.next);
  #saving = $state.raw<readonly string[][]>([]);
  readonly #book: TripBook;
  readonly #positions: PositionSource;
  #shared = $state.raw<SharedOnWaterBridge | null>(null);
  #observers: readonly (() => void)[] = [];
  #queuedObservers: readonly ((pending: number) => void)[] = [];
  #shown = 0;
  #noticeKey = 0;

  constructor(positions: PositionSource) {
    this.#positions = positions;
    this.#book = tripBook({
      positions,
      stored: (trips, recovery) => {
        this.#trips = trips;
        this.unreadable = recovery.records;
        this.#owner = this.#book.dropOwner;
        if (this.#entries.length) {
          for (const entry of this.#unsaved) {
            if (findDrop(this.#visible, entry.capture.id))
              this.#remove(entry, true);
          }
        }
        this.damaged = recovery.activeUnreadable;
        this.load = recovery.activeUnreadable ? 'failed' : 'ready';
        this.#shown += 1;
        for (const observer of this.#observers) observer();
      },
      blocked: (waiting) => {
        this.blocked = waiting;
      },
      queued: (pending) => {
        for (const observer of this.#queuedObservers) observer(pending);
      }
    });
    this.#entries = keptDrops().map(({ drop, name, setup }) =>
      this.#unsavedEntry(drop, name, setup, true)
    );
    void this.reload();
  }

  get notice() {
    return this.#notice;
  }

  get #visible() {
    const { active, past } = this.#trips;
    return active ? [active, ...past] : past;
  }

  get retrying() {
    return this.#retrying;
  }

  get unsavedKept() {
    return this.unsaved.every((capture) => capture.kept);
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

  peekGuestSummary() {
    return resultOf(this.#book.shared.peekGuestSummary());
  }

  get sharedHost(): SharedOnWaterHost {
    return {
      trip: () => this.trip,
      positions: this.#positions,
      roster: this.roster,
      next: this.next,
      trackSaving: (ids, run) => {
        this.#saving = [...this.#saving, ids];
        return run().finally(() => {
          this.#saving = this.#saving.filter((pending) => pending !== ids);
        });
      },
      setEnding: (value) => {
        this.#ending = value;
      },
      clearUnsaved: () => {
        this.#discardAll();
      },
      say: (text, offer) => {
        this.#say(text, offer);
      },
      sayPassive: (text) => {
        this.#sayPassive(text);
      },
      sayDrop: (text, receipt, offer) => {
        this.#sayDrop(text, receipt, offer);
      },
      updateNoticeName: (ids, trip) => {
        this.#updateNoticeName(ids, trip);
      },
      reload: () => {
        void this.reload();
      }
    };
  }

  attachSharedActions(actions: SharedOnWaterBridge | null) {
    this.#shared = actions;
    if (!actions) {
      this.roster.setSharedBridge(null);
      this.next.setSharedSession(null, []);
    }
  }

  syncSharedRoster() {
    if (!this.#shared) {
      this.next.setSharedSession(null, []);
      return;
    }
    this.#shared.syncSharedRoster();
  }

  isSharedDrop(dropId: string, tripId?: string): boolean {
    return this.#shared?.isSharedDrop(dropId, tripId) ?? false;
  }

  sharedRevOf(
    dropId: string,
    tripId?: string
  ): {
    readonly rev: number;
    readonly fieldRevs: SharedFieldRevs;
    readonly kindRev: number;
  } | null {
    if (tripId !== undefined && this.trip?.id !== tripId) return null;
    return this.#shared?.sharedRevOf(dropId) ?? null;
  }

  sharedUndoChanged() {
    this.#shared?.sharedUndoChanged();
  }

  sharedRenumbered(dropId: string, number: number) {
    this.#shared?.sharedRenumbered(dropId, number);
  }

  handleSharedRemoteEvent(event: SharedRemoteEvent) {
    this.#shared?.handleSharedRemoteEvent(event);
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

  drop(kind: Kind, code?: string, repeat?: CheckedDetails) {
    const details =
      code === undefined
        ? (repeat ?? this.next.details)
        : this.next.detailsFor(code);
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
      ({
        drop: {
          command: { target }
        }
      }) =>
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
        kind,
        name,
        setup ? setupSummary(setup) : ''
      );
    else this.#placed(outcome.success, target);
    return true;
  }

  async retry(id: string) {
    const entry = this.#unsaved.find(({ capture }) => capture.id === id);
    if (!entry || this.pending || this.#retrying || this.#ending) return;
    if (entry.capture.kept && alreadyRemoved(entry.drop)) {
      this.#remove(entry, true);
      void this.reload();
      return;
    }
    const { code, details } = entry.drop.command.target;
    const draft =
      code === undefined ? this.next.details : this.next.detailsFor(code);
    const target = entry.target ?? {
      code,
      details: Equal.equals(draft, details) ? draft : undefined
    };
    this.#retrying = true;
    const outcome = await resultOf(this.#book.retryDrop(entry.drop)).finally(
      () => {
        this.#retrying = false;
      }
    );
    if (Result.isFailure(outcome)) {
      this.#markProblem(id, UNSAVED_PROBLEMS[outcome.failure._tag] ?? null);
      if (outcome.failure._tag === 'TripChanged') {
        this.#say("Couldn't save, trip changed");
        return;
      }
      if (outcome.failure._tag === 'SharedSessionEnded') {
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
    this.#remove(entry, true);
    if (
      entry.drop.scope.owner === this.#owner &&
      this.trip?.id === outcome.success.trip.id
    )
      this.#placed(outcome.success, target);
  }

  discard(id: string) {
    const entry = this.#unsaved.find(({ capture }) => capture.id === id);
    if (this.#retrying || this.#ending || !entry) return;
    if (!this.#remove(entry, false)) this.#say("Couldn't discard the drop");
  }

  #markProblem(id: string, problem: UnsavedProblem | null) {
    this.#entries = this.#entries.map((entry) =>
      entry.capture.id === id
        ? { ...entry, capture: { ...entry.capture, problem } }
        : entry
    );
  }

  #discardAll() {
    for (const entry of this.#unsaved) this.#remove(entry, false);
  }

  #remove(entry: Unsaved, saved: boolean) {
    const { id } = entry.capture;
    if (!this.#entries.some(({ capture }) => capture.id === id)) return true;
    if (entry.capture.kept && !forgetDrop(entry.drop) && !saved) return false;
    this.#entries = this.#entries.filter(({ capture }) => capture.id !== id);
    return true;
  }

  #unsavedEntry(
    drop: DropCapture,
    name: string,
    setup: string,
    kept: boolean,
    target?: DropTarget,
    kind: Kind | null = null
  ): Unsaved {
    const { command, where } = drop;
    return {
      capture: {
        id: command.dropId,
        name,
        kind: 'kind' in command.target ? command.target.kind : kind,
        tapAt: command.tapAt,
        where,
        kept,
        setup,
        problem: null
      },
      drop,
      target
    };
  }

  #failed(
    failure: DropFailure,
    target: DropTarget,
    kind: Kind,
    name: string,
    setup: string
  ) {
    if (failure._tag === 'TripChanged') {
      this.#say("Couldn't save, trip changed");
      return;
    }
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
    const drop = failure.capture;
    const kept = keepDrop({ drop, name, setup });
    const entry = this.#unsavedEntry(drop, name, setup, kept, target, kind);
    this.#notice = null;
    this.#entries = [...this.#entries, entry];
  }

  #placed(placed: PlacedDrop, target: Pick<DropTarget, 'code' | 'details'>) {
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
    if (undo.action === 'undo-end') return this.#resumeTrip(undo);
    return this.#restoreDrop(undo);
  }

  async #resumeTrip(undo: Extract<Offer, { action: 'undo-end' }>) {
    const resumed = await resultOf(
      this.#book.undoEnd(undo.tripId, undo.endedAt)
    );
    if (Result.isSuccess(resumed)) this.#say('Trip resumed');
    else if (resumed.failure._tag === 'AnotherTripActive')
      this.#say("Couldn't undo, another trip active");
    else if (resumed.failure._tag === 'StorageFailed')
      this.#say("Couldn't undo", undo);
    else this.#say("Couldn't resume trip");
    return true;
  }

  async #undoMove(undo: Extract<Offer, { action: 'undo-move' }>) {
    if (this.#shared && (await this.#shared.undoMove(undo))) return true;
    const back = await resultOf(this.#book.undoMove(undo.move));
    if (Result.isFailure(back)) {
      this.#say(...undoMoveFailure(back.failure._tag, undo));
      return true;
    }
    this.#say(`${back.success.name} moved back`);
    return true;
  }

  async #undoDrop(undo: Extract<Offer, { action: 'undo-drop' }>) {
    if (this.#shared && (await this.#shared.undoDrop(undo))) return true;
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
    if (this.#shared && (await this.#shared.restoreDrop(undo))) return true;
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
    swapId: string | null,
    tripId?: string
  ): Promise<SaveProblem | null> {
    if (tripId !== undefined && this.trip?.id !== tripId) return 'gone';
    if (this.#shared?.isSharedDrop(dropId, tripId)) {
      return this.#shared.reassign(dropId, code, swapId);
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

  async adjustSoak(
    tripId: string,
    op: AdjustSoakOp
  ): Promise<SaveProblem | null> {
    if (tripId !== this.trip?.id) return 'gone';
    if (this.#shared?.isSharedDrop(op.dropId, tripId))
      return this.#shared.adjustSoak(op);
    const saved = await this.#trackSave(
      [op.dropId],
      this.#book.adjustSoak(tripId, op)
    );
    if (Result.isSuccess(saved)) return null;
    if (saved.failure._tag === 'DropChanged') await this.reload();
    return PROBLEMS[saved.failure._tag];
  }

  async save(
    dropId: string,
    edit: DropEdit,
    kind: Kind | null,
    sharedBase?: SharedEditBase,
    tripId?: string
  ): Promise<SaveProblem | null> {
    if (this.#shared?.isSharedDrop(dropId, tripId)) {
      const problem = await this.#shared.save(dropId, edit, kind, sharedBase);
      if (problem !== null) return problem;
    } else {
      const saved = await this.#trackSave(
        [dropId],
        this.#book.saveDrop(dropId, edit, kind, tripId)
      );
      if (Result.isFailure(saved)) {
        if (saved.failure._tag === 'DropChanged') await this.reload();
        return PROBLEMS[saved.failure._tag];
      }
    }
    if (edit.catch !== null) this.#retireCollectUndo(dropId);
    if (edit.expected && !Equal.equals(edit.catch, edit.expected.drop.catch)) {
      this.#sayPassive('Catch saved');
    }
    return null;
  }

  async collect(dropId: string, tripId?: string) {
    if (tripId !== undefined && this.trip?.id !== tripId) return;
    if (this.#shared?.isSharedDrop(dropId, tripId)) {
      await this.#shared.collect(dropId);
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

  async move(dropId: string, tripId?: string) {
    if (tripId !== undefined && this.trip?.id !== tripId) return false;
    if (this.#shared?.isSharedDrop(dropId, tripId)) {
      return this.#shared.move(dropId);
    }
    const moved = await resultOf(this.#book.moveDrop(dropId));
    if (Result.isFailure(moved)) {
      this.#say(moveFailure(moved.failure));
      return false;
    }
    const { name, move } = moved.success;
    this.#say(`${name} moved`, { action: 'undo-move', move, name });
    return true;
  }

  async lift(dropId: string, tripId?: string) {
    if (tripId !== undefined && this.trip?.id !== tripId) return false;
    if (this.saving(dropId)) return false;
    if (this.#shared?.isSharedDrop(dropId, tripId)) {
      return this.#shared.lift(dropId);
    }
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

  async undoLift(dropId: string, name: string, opId?: string, tripId?: string) {
    if (tripId !== undefined && this.trip?.id !== tripId) return false;
    if (this.saving(dropId)) return false;
    if (this.#shared?.isSharedDrop(dropId, tripId)) {
      return this.#shared.undoRetrieval(dropId, name, 'undo-lift', opId);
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

  async undoCollect(
    dropId: string,
    name: string,
    opId?: string,
    tripId?: string
  ) {
    if (tripId !== undefined && this.trip?.id !== tripId) return false;
    if (this.saving(dropId)) return false;
    if (this.#shared?.isSharedDrop(dropId, tripId)) {
      return this.#shared.undoRetrieval(dropId, name, 'undo-collect', opId);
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

  #retireCollectUndo(dropId: string) {
    const offer = this.#notice?.offer;
    if (offer?.action === 'undo-collect' && offer.dropId === dropId) {
      this.#notice = null;
    }
  }

  async remove(dropId: string, tripId?: string) {
    if (this.#shared?.isSharedDrop(dropId, tripId)) {
      return this.#shared.remove(dropId);
    }
    const deleted = await resultOf(this.#book.deleteDrop(dropId, tripId));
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

  async endTrip(tripId: string, unsaved: 'keep' | 'discard' = 'keep') {
    if (this.#unsaved.length && unsaved !== 'discard') return false;
    if (this.pending || this.#ending || this.#retrying) return false;
    if (this.#shared) {
      const sharedEnded = await this.#shared.endTrip(tripId);
      if (sharedEnded !== null) return sharedEnded;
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
    this.#discardAll();
    if (
      unsaved === 'keep' &&
      Result.isSuccess(ended) &&
      ended.success.endedAt !== null
    )
      this.#say('Trip ended', {
        action: 'undo-end',
        tripId,
        endedAt: ended.success.endedAt
      });
    else this.#say('Trip ended');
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

  async setAsideDamaged() {
    const ids = this.unreadable.map(({ id }) => id);
    const setAside = await resultOf(this.#book.setAsideUnreadable(ids));
    if (Result.isFailure(setAside)) {
      this.#say("Couldn't set the trip aside");
      return false;
    }
    if (setAside.success > 0) this.#say('Damaged trip set aside');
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

  clearNotice() {
    this.#notice = null;
  }

  async reload() {
    const shown = this.#shown;
    const loaded = await resultOf(this.#book.trips());
    if (Result.isFailure(loaded) && shown === this.#shown) this.load = 'failed';
  }

  #sayPassive(text: string) {
    if (this.#notice && this.#notice.offer.action !== 'none') return;
    this.#say(text);
  }

  #say(text: string, offer: Offer = { action: 'none' }) {
    const key = ++this.#noticeKey;
    this.#notice = {
      key,
      text,
      offer,
      dismiss: () => {
        this.dismiss(key);
      }
    };
  }
}

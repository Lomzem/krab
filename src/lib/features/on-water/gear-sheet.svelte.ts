import { AlarmSound } from './alarm-sound.svelte';
import { SvelteMap } from 'svelte/reactivity';
import {
  adjustment,
  type AdjustSoakOp,
  type SoakChange,
  dayOf,
  findDrop,
  gearName,
  isGuestArchiveTripId,
  isInWater,
  labelChoice,
  sameDrop,
  type Day,
  type Drop,
  type DropEdit,
  type Gear,
  type Kind,
  type SharedFieldRevs,
  type Trip
} from '#lib/features/trip/index.js';
import { compareGearNames } from './gear-order';
import { setupChoices, savedBait, type SetupChoices } from './setup-options';
import {
  catchChanged,
  catchDraftOf,
  checkDraft,
  draftChanged,
  draftOf,
  type CatchDraft,
  type DetailsDraft,
  type GearDraft,
  type InvalidField
} from './details-draft';
import type { PrepSetup } from './next-drop-prep';
import type { SaveProblem, SharedEditBase } from './on-water.svelte';

export type SheetSubject = {
  trip: Trip;
  drop: Drop;
  gear: Gear;
  name: string;
  day: Day | null;
  suggestions: SetupChoices;
};

export type SheetOrigin = {
  dropId: string;
  tripId?: string;
  from: 'list' | 'map' | 'area';
  returnFocus: () => HTMLElement | null;
};

export type LabelRoster = readonly { code: string; kind: Kind }[];
export type LabelChoice = { code: string; swapId: string | null };

type SharedRevInfo = {
  readonly rev: number;
  readonly fieldRevs: SharedFieldRevs;
  readonly kindRev: number;
};

type SheetCommands = {
  trips: () => readonly Trip[];
  prepared: () => readonly PrepSetup[];
  adjustSoak: (tripId: string, op: AdjustSoakOp) => Promise<SaveProblem | null>;
  save: (
    dropId: string,
    edit: DropEdit,
    kind: Kind | null,
    sharedBase?: SharedEditBase,
    tripId?: string
  ) => Promise<SaveProblem | null>;
  reassign: (
    dropId: string,
    code: string,
    swapId: string | null,
    tripId?: string
  ) => Promise<SaveProblem | null>;
  collect: (dropId: string, tripId?: string) => Promise<unknown>;
  lift: (dropId: string, tripId?: string) => Promise<boolean>;
  undoLift: (dropId: string, name: string, tripId?: string) => Promise<boolean>;
  move: (dropId: string, tripId?: string) => Promise<boolean>;
  remove: (dropId: string, tripId?: string) => Promise<boolean>;
  undoCollect: (
    dropId: string,
    name: string,
    tripId?: string
  ) => Promise<unknown>;
  saving: (dropId: string) => boolean;
  placementBlocked: (code: string | undefined, dropId: string) => boolean;
  observeStored: (observer: () => void) => void;
  dropAgain: (dropId: string) => void;
  saveLost: (name: string) => void;
  showOnMap: (subject: SheetSubject) => void;
  isSharedDrop?: (dropId: string, tripId?: string) => boolean;
  sharedRevOf?: (dropId: string, tripId?: string) => SharedRevInfo | null;
};

export type Loss = 'draft' | 'catch';

export type Leaving = 'left' | 'asked' | 'waiting' | 'kept';

export type Refusal = { invalid: readonly InvalidField[] };

export type SheetControl =
  | 'save'
  | 'again'
  | 'collect'
  | 'lift'
  | 'undo-lift'
  | 'move'
  | 'delete'
  | 'undo-collect';

type Operation = {
  origin: SheetOrigin;
  action: 'save' | 'close' | 'other' | LabelChoice;
  control: SheetControl | null;
  pending: boolean;
  problem: SaveProblem | null;
};

export const openerFocus = (dropId: string, opener: HTMLElement) => () =>
  opener.isConnected
    ? opener
    : opener.ownerDocument.querySelector<HTMLElement>(
        `[data-drop="${CSS.escape(dropId)}"]`
      );

const sheetSubject = (
  trips: readonly Trip[],
  prepared: readonly PrepSetup[],
  dropId: string | null,
  tripId?: string
): SheetSubject | null => {
  const found = dropId === null ? null : findDrop(trips, dropId, tripId);
  return (
    found && {
      ...found,
      name: gearName(found.gear),
      day: dayOf(found.trip, found.drop),
      suggestions: setupChoices(
        trips,
        found.trip.id,
        found.trip.endedAt === null ? prepared : [],
        found.drop.id
      )
    }
  );
};

const failedKey = (tripId: string, dropId: string) => `${tripId}:${dropId}`;

const DETAILS = ['label', 'bait', 'depth', 'notes'] as const;

const SHARED_FIELD = {
  label: 'label',
  bait: 'bait',
  depth: 'depthFt',
  notes: 'notes'
} as const;

type Recovery = {
  expected: NonNullable<DropEdit['expected']>;
  value: GearDraft;
};

export class SheetDraft {
  readonly details = {} as DetailsDraft;
  readonly recovered: boolean;
  sharedBase: SharedEditBase | undefined;
  expected: DropEdit['expected'];
  #base: () => SheetSubject;
  #edits = $state.raw<Partial<DetailsDraft>>({});
  #kind = $state.raw<Kind | null>(null);
  #typedCatch = $state.raw<{
    collectedAt: number;
    value: CatchDraft | null;
  } | null>(null);

  constructor(
    base: () => SheetSubject,
    recovery?: Recovery,
    sharedRevs?: SharedRevInfo | null
  ) {
    this.#base = base;
    this.recovered = recovery !== undefined;
    this.sharedBase = sharedRevs
      ? {
          fieldRevs: {
            label: sharedRevs.fieldRevs.label,
            bait: sharedRevs.fieldRevs.bait,
            depthFt: sharedRevs.fieldRevs.depthFt,
            notes: sharedRevs.fieldRevs.notes,
            catch: sharedRevs.fieldRevs.catch
          },
          kindRev: sharedRevs.kindRev
        }
      : undefined;
    for (const field of DETAILS) {
      Object.defineProperty(this.details, field, {
        enumerable: true,
        get: () => this.#edits[field] ?? draftOf(this.#base().drop)[field],
        set: (value: string) => {
          this.#begin();
          this.#edits = { ...this.#edits, [field]: value };
        }
      });
    }
    if (recovery) {
      this.expected = recovery.expected;
      this.#edits = recovery.value.details;
      this.#kind = recovery.value.kind;
      this.typeCatch(recovery.expected.drop, recovery.value.catch);
    }
  }

  get subject() {
    return this.#base();
  }

  get kind() {
    return this.#kind ?? this.#base().gear.kind;
  }

  set kind(kind: Kind) {
    this.#begin();
    this.#kind = kind;
  }

  catchOf(drop: Drop): CatchDraft | null {
    if (drop.collectedAt === null) return null;
    const typed = this.#typedCatch;
    return typed?.collectedAt === drop.collectedAt
      ? typed.value
      : catchDraftOf(drop.catch);
  }

  typeCatch(drop: Drop, value: CatchDraft | null) {
    if (drop.collectedAt === null) return;
    this.#begin();
    this.#typedCatch = { collectedAt: drop.collectedAt, value };
  }

  #begin() {
    const { drop, gear } = this.#base();
    if (!this.expected || !draftChanged(drop, gear.kind, this.of(drop)))
      this.expected = { drop, gear };
  }

  keepTypedFields(older: SheetDraft) {
    const typedOn = older.expected;
    const olderRevs = older.sharedBase;
    if (!typedOn || !olderRevs || !this.sharedBase) return;
    const saved = draftOf(typedOn.drop);
    const fieldRevs = { ...this.sharedBase.fieldRevs };
    let kindRev = this.sharedBase.kindRev;
    let kept = false;
    for (const field of DETAILS) {
      const value = older.#edits[field];
      if (value === undefined || value === saved[field]) continue;
      this.#edits = { ...this.#edits, [field]: value };
      fieldRevs[SHARED_FIELD[field]] = olderRevs.fieldRevs[SHARED_FIELD[field]];
      kept = true;
    }
    const typedCatch = older.#typedCatch;
    if (typedCatch && catchChanged(typedOn.drop, typedCatch.value)) {
      this.#typedCatch = typedCatch;
      fieldRevs.catch = olderRevs.fieldRevs.catch;
      kept = true;
    }
    if (older.#kind !== null && older.#kind !== typedOn.gear.kind) {
      this.#kind = older.#kind;
      kindRev = olderRevs.kindRev;
      kept = true;
    }
    if (!kept) return;
    const { drop, gear } = this.#base();
    this.expected = { drop, gear };
    this.sharedBase = { fieldRevs, kindRev };
  }

  of(drop: Drop): GearDraft {
    return {
      details: {
        ...this.details,
        bait: savedBait(
          this.details.bait,
          drop.bait,
          this.subject.suggestions.baits
        )
      },
      catch: this.catchOf(drop),
      kind: this.kind
    };
  }
}

export class GearSheetSession {
  readonly alarmSound = new AlarmSound();
  #commands: SheetCommands;
  readonly #failed = new SvelteMap<string, Recovery>();
  #origin = $state.raw<SheetOrigin | null>(null);
  #draft = $state.raw<SheetDraft | null>(null);
  #operation = $state.raw<Operation | null>(null);
  #asking = $state.raw<{ exit: () => void; loss: Loss } | null>(null);
  #refusal = $state.raw<Refusal | null>(null);
  #waiting: (() => void) | null = null;
  #returnFocus: SheetOrigin['returnFocus'] = () => null;
  #isShared = $state(false);
  #frozenSubject = $state.raw<SheetSubject | null>(null);
  #frozenRev = 0;
  #principalGen = 0;
  #remoteUpdated = $state(false);
  #remoteDeleted = $state(false);
  #liveSubject = $derived.by(() =>
    sheetSubject(
      this.#commands.trips(),
      this.#commands.prepared(),
      this.#origin?.dropId ?? null,
      this.#origin?.tripId
    )
  );
  #subject = $derived(
    this.#isShared
      ? (this.#frozenSubject ?? this.#liveSubject)
      : this.#liveSubject
  );

  constructor(commands: SheetCommands) {
    this.#commands = commands;
    commands.observeStored(() => {
      this.#syncFromStored();
    });
  }

  #syncFromStored() {
    const origin = this.#origin;
    if (!origin) return;
    if (!this.#isShared) {
      if (!this.#liveSubject) this.close();
      return;
    }
    const live = this.#liveSubject;
    if (!live) {
      if (this.dirty) {
        this.#remoteDeleted = true;
        this.#remoteUpdated = false;
      } else {
        this.close();
      }
      return;
    }
    if (this.#current?.pending) return;
    const liveRev =
      this.#commands.sharedRevOf?.(origin.dropId, live.trip.id)?.rev ?? 0;
    const changed =
      liveRev !== this.#frozenRev ||
      (this.#frozenSubject !== null && !sameDrop(live, this.#frozenSubject));
    if (changed) this.#remoteUpdated = true;
  }

  get subject() {
    return this.#subject;
  }

  get remoteUpdated() {
    return this.#remoteUpdated && !this.#remoteDeleted;
  }

  get remoteDeleted() {
    return this.#remoteDeleted;
  }

  get title() {
    const operation = this.#current;
    if (operation?.pending && typeof operation.action === 'object')
      return { name: operation.action.code, saving: true };
    return { name: this.#subject?.name ?? '', saving: false };
  }

  get open() {
    return this.#subject !== null;
  }

  get from() {
    return this.#origin?.from ?? null;
  }

  get draft() {
    return this.#draft;
  }

  get busy() {
    return this.#current?.pending ?? false;
  }

  get pendingControl() {
    const operation = this.#current;
    return operation?.pending ? operation.control : null;
  }

  get problem() {
    return this.#current?.problem ?? null;
  }

  get asking() {
    return this.#asking?.loss ?? null;
  }

  get refusal() {
    return this.#refusal;
  }

  get saving() {
    const subject = this.#subject;
    return subject !== null && this.#commands.saving(subject.drop.id);
  }

  get writing() {
    return this.busy && this.#current?.action === 'save';
  }

  get readOnly() {
    const subject = this.#subject;
    return subject !== null && isGuestArchiveTripId(subject.trip.id);
  }

  get fieldsLocked() {
    return (
      this.readOnly ||
      this.writing ||
      (this.busy && this.#current?.action === 'close')
    );
  }

  get repeatBlocked() {
    const subject = this.#subject;
    return (
      !subject ||
      this.#remoteDeleted ||
      this.busy ||
      this.saving ||
      this.#commands.placementBlocked(subject.gear.code, subject.drop.id)
    );
  }

  get dirty() {
    const subject = this.#subject;
    const draft = this.#draft;
    return (
      subject !== null &&
      draft !== null &&
      draftChanged(subject.drop, subject.gear.kind, draft.of(subject.drop))
    );
  }

  get #current() {
    const operation = this.#operation;
    return operation?.origin === this.#origin ? operation : null;
  }

  show(origin: SheetOrigin) {
    this.#origin = { ...origin };
    this.#returnFocus = origin.returnFocus;
    const live = this.#liveSubject;
    const shared =
      live !== null &&
      live.trip.endedAt === null &&
      (this.#commands.isSharedDrop?.(origin.dropId, live.trip.id) ?? false);
    this.#isShared = shared;
    this.#remoteUpdated = false;
    this.#remoteDeleted = false;
    if (shared) {
      this.#frozenSubject = live;
      this.#frozenRev =
        this.#commands.sharedRevOf?.(origin.dropId, live.trip.id)?.rev ?? 0;
    } else {
      this.#frozenSubject = null;
      this.#frozenRev = 0;
    }
    this.#restart();
  }

  close() {
    this.#origin = null;
    this.#isShared = false;
    this.#frozenSubject = null;
    this.#frozenRev = 0;
    this.#remoteUpdated = false;
    this.#remoteDeleted = false;
    this.#restart();
  }

  forceClose() {
    this.#principalGen += 1;
    this.#failed.clear();
    this.#operation = null;
    this.#origin = null;
    this.#isShared = false;
    this.#frozenSubject = null;
    this.#frozenRev = 0;
    this.#remoteUpdated = false;
    this.#remoteDeleted = false;
    this.#draft = null;
    this.#asking = null;
    this.#refusal = null;
    this.#waiting = null;
    this.#returnFocus = () => null;
  }

  refreshFromRemote() {
    const live = this.#liveSubject;
    const draft = this.#draft;
    if (!this.#isShared || !live || !draft || this.busy) return;
    const { drop } = draft.subject;
    const changedCollection =
      drop.collectedAt !== live.drop.collectedAt &&
      catchChanged(drop, draft.catchOf(drop));
    if (this.dirty && (changedCollection || !draft.sharedBase)) {
      this.leave(() => {
        this.refreshFromRemote();
      });
      return;
    }
    this.#refreshFrozen();
    this.#startDraft();
    this.#draft?.keepTypedFields(draft);
  }

  returnFocus() {
    return this.#returnFocus();
  }

  leave(exit: () => void): Leaving {
    if (this.#asking) {
      this.#asking = null;
      return 'kept';
    }
    if (this.#remoteDeleted || !this.dirty || this.writing) {
      exit();
      return 'left';
    }
    if (this.busy) {
      this.#waiting = exit;
      return 'waiting';
    }
    this.#asking = { exit, loss: 'draft' };
    return 'asked';
  }

  dismiss() {
    return this.leave(() => {
      this.close();
    });
  }

  keepEditing() {
    this.#asking = null;
  }

  discard() {
    const shown = this.#asking;
    this.#asking = null;
    if (shown?.loss === 'draft') this.#startDraft();
    shown?.exit();
  }

  labelChoices(roster: LabelRoster): LabelChoice[] {
    const subject = this.#subject;
    if (!subject) return [];
    return roster
      .flatMap(({ code, kind }) => {
        if (kind !== subject.gear.kind) return [];
        return labelChoice(subject, code) ?? [];
      })
      .toSorted((a, b) => compareGearNames(a.code, b.code));
  }

  labelLocked(swapId: string | null = null) {
    return (
      this.readOnly ||
      this.#remoteDeleted ||
      this.busy ||
      this.dirty ||
      this.saving ||
      (swapId !== null && this.#commands.saving(swapId))
    );
  }

  reassign(choice: LabelChoice) {
    const { code, swapId } = choice;
    const subject = this.#subject;
    if (!subject?.gear.code || this.labelLocked(swapId)) return;
    void this.#operate(
      choice,
      null,
      () =>
        this.#commands.reassign(subject.drop.id, code, swapId, subject.trip.id),
      (problem) => {
        if (problem === null) this.#refreshFrozen();
        return problem;
      },
      (outcome) => {
        if (outcome?.result !== null) this.#commands.saveLost(subject.name);
      }
    );
  }

  adjustSoak(change: SoakChange) {
    const subject = this.#subject;
    if (!subject || this.labelLocked() || this.remoteUpdated) return;
    const op = adjustment(subject.drop, change, Date.now());
    void this.#operate(
      'other',
      null,
      () => this.#commands.adjustSoak(subject.trip.id, op),
      (problem) => {
        if (!problem) this.#refreshFrozen();
        return problem;
      }
    );
  }

  save() {
    if (this.#remoteDeleted || this.readOnly) {
      this.close();
      return;
    }
    this.#save(false);
  }

  dropAgain() {
    if (!this.repeatBlocked && !this.readOnly) this.#save(true);
  }

  #save(repeat: boolean) {
    const subject = this.#subject;
    const draft = this.#draft;
    if (
      !subject ||
      !draft ||
      this.busy ||
      this.saving ||
      this.#remoteDeleted ||
      this.readOnly
    )
      return;
    if (!repeat && !this.dirty && !draft.recovered) {
      this.close();
      return;
    }
    const { trip, drop, gear } = subject;
    const value = draft.of(drop);
    const checked = checkDraft(value, gear.kind);
    if (!checked.valid) {
      this.#refusal = { invalid: checked.invalid };
      return;
    }
    draft.expected ??= { drop, gear };
    const edit = { ...checked.edit, expected: draft.expected };
    void this.#operate(
      'save',
      repeat ? 'again' : 'save',
      () =>
        this.#commands.save(
          drop.id,
          edit,
          checked.kind,
          draft.sharedBase,
          trip.id
        ),
      (problem) => {
        if (problem === 'changed') this.#startDraft();
        if (problem !== null) return problem;
        this.close();
        if (repeat) this.#commands.dropAgain(drop.id);
        return null;
      },
      (outcome) => {
        if (outcome?.result === null) {
          this.#rebase(edit.expected);
          return;
        }
        this.#commands.saveLost(subject.name);
        if (outcome && outcome.result !== 'storage') return;
        if (!draftChanged(drop, gear.kind, value)) return;
        const reopened =
          this.#origin?.dropId === drop.id &&
          (this.#origin.tripId === undefined ||
            this.#origin.tripId === trip.id);
        if (reopened && (this.dirty || this.busy)) return;
        this.#failed.set(failedKey(trip.id, drop.id), {
          expected: edit.expected,
          value
        });
        if (reopened) this.#startDraft();
      }
    );
  }

  collect() {
    const subject = this.#subject;
    if (!subject || this.#remoteDeleted || this.readOnly) return;
    void this.#operate(
      'other',
      'collect',
      () => this.#commands.collect(subject.drop.id, subject.trip.id),
      () => {
        this.#refreshFrozen();
        const expected = this.#draft?.expected;
        const collectedAt = this.#subject?.drop.collectedAt;
        if (
          expected &&
          isInWater(expected.drop) &&
          typeof collectedAt === 'number'
        )
          expected.drop = { ...expected.drop, collectedAt };
        return null;
      }
    );
  }

  move() {
    if (this.readOnly) return;
    this.#closeAfter('move', (dropId, _name, tripId) =>
      this.#commands.move(dropId, tripId)
    );
  }

  lift() {
    if (this.readOnly) return;
    this.#closeAfter('lift', (dropId, _name, tripId) =>
      this.#commands.lift(dropId, tripId)
    );
  }

  undoLift() {
    if (this.readOnly) return;
    this.#closeAfter('undo-lift', this.#commands.undoLift);
  }

  deleteDrop() {
    if (this.readOnly) return;
    this.#closeAfter('delete', (dropId, _name, tripId) =>
      this.#commands.remove(dropId, tripId)
    );
  }

  #closeAfter(
    control: SheetControl,
    action: (dropId: string, name: string, tripId: string) => Promise<boolean>
  ) {
    const subject = this.#subject;
    if (
      !subject ||
      this.busy ||
      this.saving ||
      this.#remoteDeleted ||
      this.readOnly
    )
      return;
    this.leave(() => {
      void this.#operate(
        'close',
        control,
        () => action(subject.drop.id, subject.name, subject.trip.id),
        (done) => {
          if (done) this.close();
          return null;
        }
      );
    });
  }

  undoCollect() {
    const subject = this.#subject;
    if (
      !subject ||
      this.busy ||
      this.saving ||
      this.#remoteDeleted ||
      this.readOnly
    )
      return;
    const putBack = () => {
      void this.#operate(
        'other',
        'undo-collect',
        () =>
          this.#commands.undoCollect(
            subject.drop.id,
            subject.name,
            subject.trip.id
          ),
        () => {
          this.#refreshFrozen();
          return null;
        }
      );
    };
    this.leave(() => {
      if (subject.drop.catch) this.#asking = { exit: putBack, loss: 'catch' };
      else putBack();
    });
  }

  showOnMap() {
    const subject = this.#subject;
    if (!subject || this.busy) return;
    this.leave(() => {
      this.#commands.showOnMap(subject);
      this.close();
    });
  }

  #refreshFrozen() {
    if (!this.#isShared || !this.#liveSubject) return;
    this.#frozenSubject = this.#liveSubject;
    this.#frozenRev =
      this.#commands.sharedRevOf?.(
        this.#liveSubject.drop.id,
        this.#liveSubject.trip.id
      )?.rev ?? 0;
    this.#remoteUpdated = false;
  }

  #rebase(replaced: NonNullable<DropEdit['expected']>) {
    const subject = this.#subject;
    const draft = this.#draft;
    const expected = draft?.expected;
    if (!subject || !expected || subject.drop.id !== replaced.drop.id) return;
    if (!sameDrop({ trip: subject.trip, ...expected }, replaced)) return;
    draft.expected = { drop: subject.drop, gear: subject.gear };
  }

  #restart() {
    this.#startDraft();
    this.#asking = null;
    this.#waiting = null;
  }

  #startDraft() {
    const subject = this.#subject;
    this.#refusal = null;
    if (!subject) {
      this.#draft = null;
      return;
    }
    const key = failedKey(subject.trip.id, subject.drop.id);
    const failed = this.#failed.get(key);
    this.#failed.delete(key);
    const sharedRevs = this.#isShared
      ? (this.#commands.sharedRevOf?.(subject.drop.id, subject.trip.id) ?? null)
      : null;
    this.#draft = new SheetDraft(
      () => this.#subject ?? subject,
      failed && sameDrop(subject, failed.expected) ? failed : undefined,
      sharedRevs
    );
  }

  async #operate<A>(
    action: Operation['action'],
    control: SheetControl | null,
    work: () => Promise<A>,
    settle: (result: A) => SaveProblem | null,
    closed: (outcome: { result: A } | null) => void = () => {}
  ) {
    const origin = this.#origin;
    if (!origin || this.busy) return;
    const gen = this.#principalGen;
    const operation: Operation = {
      origin,
      action,
      control,
      pending: true,
      problem: null
    };
    this.#operation = operation;
    this.#refusal = null;
    const outcome = await work().then(
      (result) => ({ result }),
      () => null
    );
    if (gen !== this.#principalGen) return;
    const owned = this.#operation === operation;
    if (this.#origin !== origin) {
      if (owned) this.#operation = null;
      closed(outcome);
      return;
    }
    if (!owned) return;
    const problem = outcome ? settle(outcome.result) : 'storage';
    this.#operation = { ...operation, pending: false, problem };
    const exit = this.#waiting;
    this.#waiting = null;
    if (exit && this.#origin === origin) this.leave(exit);
  }
}

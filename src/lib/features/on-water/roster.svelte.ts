import { Equal, Result } from 'effect';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import {
  checkedDetails,
  gearCodeKey,
  type ActiveGear,
  type CheckedDetails,
  type DropDetails,
  type Gear,
  type Kind
} from '#lib/features/trip/index.js';
import type { NextDrop } from './next-drop.svelte';
import { setupSummary, type PrepSetup } from './next-drop-prep';
import {
  buildGearBoard,
  gearEntry,
  type GearBoard,
  type RosterGear
} from './roster-board';

export { gearEntry };
export type { BoardSlot, GearBoard, RosterGear } from './roster-board';
export type AddRosterOutcome = 'added' | 'empty' | 'duplicate' | 'failed';
export type SaveGearInput = {
  readonly item: RosterGear;
  readonly also?: readonly RosterGear[];
  readonly code: string;
  readonly kind: Kind;
  readonly identityChanged: boolean;
  readonly details: DropDetails | null;
  readonly select: boolean;
  readonly currentSelected?: RosterGear | null;
  readonly gear: ActiveGear | null;
  readonly expectedRev?: number;
};
export type SaveGearOutcome =
  | { readonly kind: 'saved'; readonly code: string }
  | {
      readonly kind: 'rename-failed';
      readonly prepSaved?: CheckedDetails;
    }
  | {
      readonly kind: 'empty' | 'duplicate' | 'prep-failed' | 'gone';
    };

export type SharedRosterBridge = {
  readonly active: () => boolean;
  readonly revOf?: (gearId: string) => number | undefined;
  readonly upsert: (
    entries: readonly {
      readonly gearId: string;
      readonly code: string;
      readonly kind: Kind;
    }[]
  ) => Promise<boolean>;
  readonly rename: (
    gearId: string,
    code: string,
    kind: Kind,
    expectedRev?: number
  ) => Promise<boolean>;
  readonly remove: (gearId: string) => Promise<boolean>;
};

export const preparationChoices = (board: GearBoard, target: RosterGear) =>
  board.available
    .filter((slot) => slot.state === 'available' && slot.item !== target)
    .map((slot) => slot.item);

export class GearRoster {
  readonly #next: NextDrop;
  #bridge = $state.raw<SharedRosterBridge | null>(null);

  constructor(next: NextDrop) {
    this.#next = next;
  }

  setSharedBridge(bridge: SharedRosterBridge | null): void {
    this.#bridge = bridge;
  }

  get shared(): boolean {
    return this.#bridge?.active() === true;
  }

  get items(): readonly RosterGear[] {
    return [...this.#next.roster.items.values()];
  }

  sharedRevOf(gearId: string | undefined): number | undefined {
    if (!gearId) return undefined;
    return this.#bridge?.revOf?.(gearId);
  }

  snapshotOf(item: RosterGear): {
    readonly item: RosterGear;
    readonly expectedRev?: number;
  } | null {
    const current = this.findCurrent(item);
    if (!current) return null;
    return {
      item: current,
      expectedRev: this.sharedRevOf(current.gearId)
    };
  }

  findCurrent(item: RosterGear): RosterGear | null {
    if (item.gearId !== undefined) {
      for (const entry of this.#next.roster.items.values()) {
        if (entry.gearId === item.gearId) return entry;
      }
      return null;
    }
    const existing = this.#next.roster.items.get(gearCodeKey(item.code));
    return existing === item ? existing : null;
  }

  repeatFor({ code, kind }: Gear, saved: PrepSetup | null) {
    const matched =
      code !== undefined
        ? this.#next.roster.items.get(gearCodeKey(code))
        : undefined;
    if (code !== undefined && matched?.kind !== kind) return null;
    const details =
      code && this.#next.isReadyFor(code, matched?.gearId)
        ? this.#next.detailsFor(code, matched?.gearId)
        : undefined;
    const setup = details ?? saved;
    const summary = setup ? setupSummary(setup) : '';
    return {
      details,
      setup,
      summary: details ? summary || 'No bait or depth' : summary
    };
  }

  add(rawCode: string, kind: Kind): AddRosterOutcome {
    return this.addMany(rawCode, kind, null);
  }

  addMany(text: string, kind: Kind, gear: ActiveGear | null): AddRosterOutcome {
    const { names, duplicates } = gearEntry(text, this.items, gear);
    if (!names.length) return 'empty';
    if (duplicates.length) return 'duplicate';
    const items = new SvelteMap(this.#next.roster.items);
    for (const code of names) items.set(gearCodeKey(code), { code, kind });
    return this.#next.saveRoster(items) ? 'added' : 'failed';
  }

  async addManyShared(
    text: string,
    kind: Kind,
    gear: ActiveGear | null
  ): Promise<AddRosterOutcome> {
    if (!this.#bridge?.active()) return this.addMany(text, kind, gear);
    const { names, duplicates } = gearEntry(text, this.items, gear);
    if (!names.length) return 'empty';
    if (duplicates.length) return 'duplicate';
    const entries = names.map((code) => ({
      gearId: crypto.randomUUID(),
      code,
      kind
    }));
    return (await this.#bridge.upsert(entries)) ? 'added' : 'failed';
  }

  remove(code: string): boolean {
    const key = gearCodeKey(code);
    const items = new SvelteMap(this.#next.roster.items);
    return items.delete(key) && this.#next.saveRoster(items, key);
  }

  async removeShared(code: string, gearId?: string): Promise<boolean> {
    if (!this.#bridge?.active()) return this.remove(code);
    const id = gearId ?? this.#next.roster.items.get(gearCodeKey(code))?.gearId;
    if (!id) return false;
    return this.#bridge.remove(id);
  }

  select(code: string) {
    const key = gearCodeKey(code);
    return this.#next.roster.items.has(key) && this.#next.select(key);
  }

  board(gear: ActiveGear | null) {
    const { items, selected } = this.#next.roster;
    return buildGearBoard(items, selected, gear, this.#next);
  }

  async saveGear(input: SaveGearInput): Promise<SaveGearOutcome> {
    const { item, also, details } = input;
    if (also?.length) {
      const board = this.board(input.gear);
      const choices = new SvelteSet(preparationChoices(board, item));
      if (
        input.identityChanged ||
        !details ||
        !board.available.some((slot) => slot.item === item) ||
        !also.every((extra) => choices.delete(extra))
      )
        return { kind: 'prep-failed' };
      const selected = input.select ? item : (board.selected ?? item);
      return this.#next.prepareMany([item, ...also], details, selected)
        ? { kind: 'saved', code: item.code }
        : { kind: 'prep-failed' };
    }
    if (this.#bridge?.active()) return this.#saveGearShared(input);
    return this.#saveGearSolo(input);
  }

  #checkRename(
    item: RosterGear,
    rawCode: string,
    gear: ActiveGear | null
  ):
    | {
        readonly kind: 'ok';
        readonly current: RosterGear;
        readonly code: string;
        readonly key: string;
        readonly previous: string;
      }
    | { readonly kind: 'empty' | 'duplicate' | 'gone' } {
    const current = this.findCurrent(item);
    if (!current) return { kind: 'gone' };
    const code = rawCode.trim();
    const key = gearCodeKey(code);
    const previous = gearCodeKey(current.code);
    if (!key) return { kind: 'empty' };
    if (
      key !== previous &&
      (this.#next.roster.items.has(key) ||
        (!this.shared && this.#next.isReadyFor(code)) ||
        gear?.inWater.some((row) => gearCodeKey(row.name) === key))
    ) {
      return { kind: 'duplicate' };
    }
    return { kind: 'ok', current, code, key, previous };
  }

  #saveGearSolo(input: SaveGearInput): SaveGearOutcome {
    const current = this.findCurrent(input.item);
    if (!current) return { kind: 'gone' };
    const checkedIdentity = input.identityChanged
      ? this.#checkRename(input.item, input.code, input.gear)
      : null;
    if (checkedIdentity && checkedIdentity.kind !== 'ok') {
      return { kind: checkedIdentity.kind };
    }
    let desiredPrep: CheckedDetails | null = null;
    if (input.details !== null) {
      const checked = checkedDetails({ ...input.details, label: '' });
      if (Result.isFailure(checked)) return { kind: 'prep-failed' };
      desiredPrep = checked.success;
    }
    const previousKey = gearCodeKey(current.code);
    const nextCode = checkedIdentity ? checkedIdentity.code : current.code;
    const nextKey = checkedIdentity ? checkedIdentity.key : previousKey;
    if (!checkedIdentity && desiredPrep === null) {
      return { kind: 'saved', code: current.code };
    }
    let items: SvelteMap<string, RosterGear> | undefined;
    if (checkedIdentity) {
      items = new SvelteMap<string, RosterGear>();
      for (const entry of this.items) {
        if (entry === current) {
          items.set(nextKey, { code: nextCode, kind: input.kind });
        } else {
          items.set(gearCodeKey(entry.code), entry);
        }
      }
    }
    let selected: string | undefined;
    if (desiredPrep !== null) {
      if (input.select) {
        selected = nextCode;
      } else {
        const preserved =
          input.currentSelected?.code ??
          this.board(input.gear).selected?.code ??
          '';
        selected =
          gearCodeKey(preserved) === previousKey ? nextCode : preserved;
      }
    }
    const saved = this.#next.saveGear({
      items,
      previousKey,
      nextKey,
      details: desiredPrep ?? undefined,
      selected
    });
    if (!saved) {
      return { kind: desiredPrep !== null ? 'prep-failed' : 'rename-failed' };
    }
    return { kind: 'saved', code: nextCode };
  }

  async #saveGearShared(input: SaveGearInput): Promise<SaveGearOutcome> {
    const bridge = this.#bridge;
    const current = this.findCurrent(input.item);
    if (!bridge || !current?.gearId) return { kind: 'gone' };
    const checkedIdentity = input.identityChanged
      ? this.#checkRename(input.item, input.code, input.gear)
      : null;
    if (checkedIdentity && checkedIdentity.kind !== 'ok') {
      return { kind: checkedIdentity.kind };
    }
    let desiredPrep: CheckedDetails | null = null;
    if (input.details !== null) {
      const checked = checkedDetails({ ...input.details, label: '' });
      if (Result.isFailure(checked)) return { kind: 'prep-failed' };
      desiredPrep = checked.success;
    }
    let savedPrepDetails: CheckedDetails | undefined;
    if (desiredPrep !== null) {
      const alreadyReady = this.#next.isReadyFor(current.code, current.gearId);
      const storedDetails = this.#next.detailsFor(current.code, current.gearId);
      if (!alreadyReady || !Equal.equals(storedDetails, desiredPrep)) {
        const liveSelected = input.currentSelected
          ? this.findCurrent(input.currentSelected)
          : null;
        const selectedCode = input.select
          ? current.code
          : (liveSelected?.code ?? this.board(input.gear).selected?.code);
        const savedPrep = this.#next.saveFor(
          current.code,
          desiredPrep,
          selectedCode,
          current.gearId
        );
        if (!savedPrep) return { kind: 'prep-failed' };
        savedPrepDetails = desiredPrep;
      }
    }
    if (checkedIdentity) {
      const needsRename =
        checkedIdentity.code !== current.code || input.kind !== current.kind;
      if (needsRename) {
        const renamed = await bridge.rename(
          current.gearId,
          checkedIdentity.code,
          input.kind,
          input.expectedRev
        );
        if (!renamed) {
          return savedPrepDetails
            ? { kind: 'rename-failed', prepSaved: savedPrepDetails }
            : { kind: 'rename-failed' };
        }
      }
    }
    return { kind: 'saved', code: checkedIdentity?.code ?? current.code };
  }

  prepare(target: RosterGear | null, current?: RosterGear | null) {
    const next = this.#next;
    if (!target)
      return {
        details: next.details,
        prepared: next.ready,
        onsave: (details: DropDetails) => next.save(details),
        onclear: () => next.clear()
      };
    const { code, gearId } = target;
    return {
      details: next.detailsFor(code, gearId),
      prepared: next.isReadyFor(code, gearId),
      onsave: (details: DropDetails, select = true) => {
        const selected = select
          ? code
          : (current?.code ?? this.board(null).selected?.code);
        return next.saveFor(code, details, selected, gearId);
      },
      onclear: () => next.clearFor(code, gearId)
    };
  }
}

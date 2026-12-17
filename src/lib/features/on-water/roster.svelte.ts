import { SvelteMap } from 'svelte/reactivity';
import {
  gearCodeKey,
  type ActiveGear,
  type DropDetails,
  type Gear,
  type Kind
} from '#lib/features/trip/index.js';
import type { NextDrop } from './next-drop.svelte';
import { setupSummary, type PrepSetup } from './next-drop-prep';
import { buildGearBoard, gearEntry, type RosterGear } from './roster-board';

export { gearEntry };
export type { BoardSlot, GearBoard, RosterGear } from './roster-board';
export type AddRosterOutcome = 'added' | 'empty' | 'duplicate' | 'failed';
export type RenameRosterOutcome = 'empty' | 'duplicate' | 'renamed' | 'failed';

export type SharedRosterBridge = {
  readonly active: () => boolean;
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
    kind: Kind
  ) => Promise<boolean>;
  readonly remove: (gearId: string) => Promise<boolean>;
};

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

  async removeShared(code: string): Promise<boolean> {
    if (!this.#bridge?.active()) return this.remove(code);
    const item = this.#next.roster.items.get(gearCodeKey(code));
    if (!item?.gearId) return false;
    return this.#bridge.remove(item.gearId);
  }

  select(code: string) {
    const key = gearCodeKey(code);
    return this.#next.roster.items.has(key) && this.#next.select(key);
  }

  board(gear: ActiveGear | null) {
    const { items, selected } = this.#next.roster;
    return buildGearBoard(
      items,
      selected,
      gear,
      this.#next,
      (item, rawCode, kind) => this.#rename(item, rawCode, kind, gear)
    );
  }

  async renameShared(
    item: RosterGear,
    rawCode: string,
    kind: Kind,
    gear: ActiveGear | null
  ): Promise<RenameRosterOutcome> {
    if (!this.#bridge?.active()) return this.#rename(item, rawCode, kind, gear);
    const checked = this.#checkRename(item, rawCode, gear);
    if (checked.kind !== 'ok') return checked.kind;
    if (!item.gearId) return 'failed';
    return (await this.#bridge.rename(item.gearId, checked.code, kind))
      ? 'renamed'
      : 'failed';
  }

  #checkRename(
    item: RosterGear,
    rawCode: string,
    gear: ActiveGear | null
  ):
    | {
        readonly kind: 'ok';
        readonly code: string;
        readonly key: string;
        readonly previous: string;
      }
    | { readonly kind: 'empty' | 'duplicate' | 'failed' } {
    const code = rawCode.trim();
    const key = gearCodeKey(code);
    const previous = gearCodeKey(item.code);
    if (!key) return { kind: 'empty' };
    const existing = this.#next.roster.items.get(previous);
    if (
      existing !== item &&
      !(item.gearId !== undefined && existing?.gearId === item.gearId)
    ) {
      return { kind: 'failed' };
    }
    if (
      key !== previous &&
      (this.#next.roster.items.has(key) ||
        (!this.shared && this.#next.isReadyFor(code)) ||
        gear?.inWater.some((row) => gearCodeKey(row.name) === key))
    ) {
      return { kind: 'duplicate' };
    }
    return { kind: 'ok', code, key, previous };
  }

  #rename(
    item: RosterGear,
    rawCode: string,
    kind: Kind,
    gear: ActiveGear | null
  ): RenameRosterOutcome {
    const checked = this.#checkRename(item, rawCode, gear);
    if (checked.kind !== 'ok') return checked.kind;
    const items = new SvelteMap<string, RosterGear>();
    for (const entry of this.items) {
      if (entry === item) items.set(checked.key, { code: checked.code, kind });
      else items.set(gearCodeKey(entry.code), entry);
    }
    return this.#next.saveRoster(items, checked.previous, checked.key)
      ? 'renamed'
      : 'failed';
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

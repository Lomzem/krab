import { SvelteMap } from 'svelte/reactivity';
import {
  gearCodeKey,
  type ActiveGear,
  type DropDetails,
  type Gear,
  type Kind
} from '#lib/features/trip/index.js';
import type { NextDrop } from './next-drop.svelte';
import { buildGearBoard, type RosterGear } from './roster-board';

export type { BoardSlot, GearBoard, RosterGear } from './roster-board';
export type AddRosterOutcome = 'added' | 'empty' | 'duplicate' | 'failed';

export class GearRoster {
  readonly #next: NextDrop;

  constructor(next: NextDrop) {
    this.#next = next;
  }

  get items(): readonly RosterGear[] {
    return [...this.#next.roster.items.values()];
  }

  canRepeat({ code, kind }: Gear) {
    return (
      code === undefined ||
      this.#next.roster.items.get(gearCodeKey(code))?.kind === kind
    );
  }

  add(rawCode: string, kind: Kind): AddRosterOutcome {
    const code = rawCode.trim();
    const key = gearCodeKey(code);
    if (!key) return 'empty';
    const items = new SvelteMap(this.#next.roster.items);
    if (items.has(key)) return 'duplicate';
    items.set(key, { code, kind });
    return this.#next.saveRoster(items) ? 'added' : 'failed';
  }

  remove(code: string): boolean {
    const key = gearCodeKey(code);
    const items = new SvelteMap(this.#next.roster.items);
    return items.delete(key) && this.#next.saveRoster(items, key);
  }

  select(code: string) {
    const key = gearCodeKey(code);
    if (this.#next.roster.items.has(key)) this.#next.select(key);
  }

  board(gear: ActiveGear | null) {
    const { items, selected } = this.#next.roster;
    return buildGearBoard(items, selected, gear, this.#next, (item, rawCode) =>
      this.#rename(item, rawCode, gear)
    );
  }

  #rename(item: RosterGear, rawCode: string, gear: ActiveGear | null) {
    const code = rawCode.trim();
    const key = gearCodeKey(code);
    const previous = gearCodeKey(item.code);
    if (!key) return 'empty';
    if (
      key !== previous &&
      (this.#next.roster.items.has(key) ||
        gear?.inWater.some((row) => gearCodeKey(row.gear.code ?? '') === key))
    )
      return 'duplicate';

    const items = new SvelteMap<string, RosterGear>();
    for (const entry of this.items) {
      if (entry === item) items.set(key, { code, kind: item.kind });
      else items.set(gearCodeKey(entry.code), entry);
    }
    return this.#next.saveRoster(items, previous, key) ? 'renamed' : 'failed';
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
    const { code } = target;
    return {
      details: next.detailsFor(code),
      prepared: next.isReadyFor(code),
      onsave: (details: DropDetails, select = true) => {
        const selected = select
          ? code
          : (current?.code ?? this.board(null).selected?.code);
        return next.saveFor(code, details, selected);
      },
      onclear: () => next.clearFor(code)
    };
  }
}

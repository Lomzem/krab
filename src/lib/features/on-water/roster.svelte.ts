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

export class GearRoster {
  readonly #next: NextDrop;

  constructor(next: NextDrop) {
    this.#next = next;
  }

  get items(): readonly RosterGear[] {
    return [...this.#next.roster.items.values()];
  }

  repeatFor({ code, kind }: Gear, saved: PrepSetup | null) {
    if (
      code !== undefined &&
      this.#next.roster.items.get(gearCodeKey(code))?.kind !== kind
    )
      return null;
    const details =
      code && this.#next.isReadyFor(code)
        ? this.#next.detailsFor(code)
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

  remove(code: string): boolean {
    const key = gearCodeKey(code);
    const items = new SvelteMap(this.#next.roster.items);
    return items.delete(key) && this.#next.saveRoster(items, key);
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

  #rename(
    item: RosterGear,
    rawCode: string,
    kind: Kind,
    gear: ActiveGear | null
  ) {
    const code = rawCode.trim();
    const key = gearCodeKey(code);
    const previous = gearCodeKey(item.code);
    if (!key) return 'empty';
    if (this.#next.roster.items.get(previous) !== item) return 'failed';
    if (
      key !== previous &&
      (this.#next.roster.items.has(key) ||
        this.#next.isReadyFor(code) ||
        gear?.inWater.some((row) => gearCodeKey(row.name) === key))
    )
      return 'duplicate';

    const items = new SvelteMap<string, RosterGear>();
    for (const entry of this.items) {
      if (entry === item) items.set(key, { code, kind });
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

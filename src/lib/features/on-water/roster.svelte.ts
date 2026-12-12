import { Result, Schema } from 'effect';
import { SvelteMap } from 'svelte/reactivity';
import {
  gearCodeKey,
  KINDS,
  type ActiveGear,
  type DropDetails,
  type Gear,
  type Kind
} from '#lib/features/trip/index.js';
import { readSetting, writeSetting } from '#lib/shared/local-setting.js';
import type { NextDrop } from './next-drop.svelte';
import { buildGearBoard, type RosterGear } from './roster-board';

const ROSTER_KEY = 'krab.gear-roster';
const SELECTED_KEY = 'krab.drop-gear';

export type { BoardSlot, GearBoard, RosterGear } from './roster-board';
export type AddRosterOutcome = 'added' | 'empty' | 'duplicate';

const decodeRoster = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({ code: Schema.String, kind: Schema.Literals(KINDS) })
    )
  )
);

const storedRoster = () => {
  const items = new SvelteMap<string, RosterGear>();
  const parsed = decodeRoster(readSetting(ROSTER_KEY));
  if (Result.isFailure(parsed)) return items;
  for (const entry of parsed.success) {
    const code = entry.code.trim();
    const key = gearCodeKey(code);
    if (key && !items.has(key)) items.set(key, { code, kind: entry.kind });
  }
  return items;
};

export class GearRoster {
  readonly #items = storedRoster();
  #selectedKey = $state(gearCodeKey(readSetting(SELECTED_KEY) ?? ''));
  readonly #next: NextDrop;

  constructor(next: NextDrop) {
    this.#next = next;
  }

  get items(): readonly RosterGear[] {
    return [...this.#items.values()];
  }

  canRepeat({ code, kind }: Gear) {
    return (
      code === undefined || this.#items.get(gearCodeKey(code))?.kind === kind
    );
  }

  add(rawCode: string, kind: Kind): AddRosterOutcome {
    const code = rawCode.trim();
    const key = gearCodeKey(code);
    if (!key) return 'empty';
    if (this.#items.has(key)) return 'duplicate';
    this.#items.set(key, { code, kind });
    this.#saveItems();
    return 'added';
  }

  remove(code: string): boolean {
    const key = gearCodeKey(code);
    if (!this.#items.delete(key)) return false;
    this.#saveItems();
    if (this.#selectedKey === key) this.#saveSelected('');
    this.#next.clearFor(code);
    return true;
  }

  select(code: string) {
    const key = gearCodeKey(code);
    if (this.#items.has(key)) this.#saveSelected(key);
  }

  board(gear: ActiveGear | null) {
    return buildGearBoard(
      this.#items,
      this.#selectedKey,
      gear,
      this.#next,
      (item, rawCode) => this.#rename(item, rawCode, gear)
    );
  }

  #rename(item: RosterGear, rawCode: string, gear: ActiveGear | null) {
    const code = rawCode.trim();
    const key = gearCodeKey(code);
    const previous = gearCodeKey(item.code);
    if (!key) return 'empty';
    if (
      key !== previous &&
      (this.#items.has(key) ||
        gear?.inWater.some((row) => gearCodeKey(row.gear.code ?? '') === key))
    )
      return 'duplicate';

    const items = this.items;
    this.#items.clear();
    for (const entry of items) {
      if (entry === item) this.#items.set(key, { code, kind: item.kind });
      else this.#items.set(gearCodeKey(entry.code), entry);
    }
    this.#saveItems();
    if (previous !== key) {
      if (this.#selectedKey === previous) this.#saveSelected(key);
      this.#next.renameFor(previous, key);
    }
    return 'renamed';
  }

  prepare(target: RosterGear | null) {
    const next = this.#next;
    if (!target)
      return {
        details: next.details,
        prepared: next.ready,
        onsave: (details: DropDetails) => next.save(details),
        onclear: () => {
          next.clear();
        }
      };
    const { code } = target;
    return {
      details: next.detailsFor(code),
      prepared: next.isReadyFor(code),
      onsave: (details: DropDetails) => {
        if (!next.saveFor(code, details)) return false;
        this.select(code);
        return true;
      },
      onclear: () => {
        next.clearFor(code);
      }
    };
  }

  #saveItems() {
    writeSetting(ROSTER_KEY, JSON.stringify(this.items));
  }

  #saveSelected(key: string) {
    this.#selectedKey = key;
    writeSetting(SELECTED_KEY, key);
  }
}

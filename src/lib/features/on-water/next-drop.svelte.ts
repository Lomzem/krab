import { Result, Schema } from 'effect';
import { SvelteMap } from 'svelte/reactivity';
import {
  checkedDetails,
  gearCodeKey,
  hasDetails,
  KINDS,
  NO_DETAILS,
  type CheckedDetails,
  type DropDetails
} from '#lib/features/trip/index.js';
import { readSetting, writeSetting } from '#lib/shared/local-setting.js';
import { setupSummary } from './next-drop-prep';
import type { RosterGear } from './roster-board';

const KEY = 'krab.next-drop';
const ROSTER_KEY = 'krab.gear-roster';
const GENERIC = Symbol('generic');
type DraftKey = string | typeof GENERIC;
type Taken = { dropId: string; details: CheckedDetails };
type Roster = {
  readonly items: ReadonlyMap<string, RosterGear>;
  readonly selected: string;
};
type DraftChange = {
  details?: DropDetails;
  selected?: string;
};
type DraftWrite = {
  drafts: SvelteMap<DraftKey, CheckedDetails>;
  roster: Roster;
  saved: boolean;
};
export type SetupReceipt = {
  readonly tripCommitted: true;
  readonly setupSaved: boolean;
};

const committed = (setupSaved: boolean): SetupReceipt => ({
  tripCommitted: true,
  setupSaved
});

const DetailsSchema = Schema.Struct({
  label: Schema.String,
  bait: Schema.String,
  depthFt: Schema.NullOr(Schema.Number),
  notes: Schema.String
});
const Items = Schema.Array(
  Schema.Struct({ code: Schema.String, kind: Schema.Literals(KINDS) })
);
const Drafts = Schema.Record(Schema.String, DetailsSchema);
const parse = Schema.decodeUnknownResult(Schema.fromJsonString(DetailsSchema));
const parseRoster = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({ items: Items, selected: Schema.String, drafts: Drafts })
  )
);
const parseItems = Schema.decodeUnknownResult(Schema.fromJsonString(Items));
const parseDrafts = Schema.decodeUnknownResult(Schema.fromJsonString(Drafts));

const storedGear = () => {
  const raw = readSetting(ROSTER_KEY);
  const roster = parseRoster(raw);
  if (Result.isSuccess(roster)) return roster.success;
  const items = parseItems(raw);
  const drafts = parseDrafts(readSetting('krab.next-drop-gear'));
  return {
    items: Result.isSuccess(items) ? items.success : [],
    selected: readSetting('krab.drop-gear') ?? '',
    drafts: Result.isSuccess(drafts) ? drafts.success : {}
  };
};

const prepare = (
  drafts: Map<DraftKey, CheckedDetails>,
  key: DraftKey,
  details: DropDetails
) => {
  if (!key) return false;
  const checked = checkedDetails(
    key === GENERIC ? details : { ...details, label: '' }
  );
  if (Result.isFailure(checked)) return false;
  if (key === GENERIC && !hasDetails(checked.success)) drafts.delete(key);
  else drafts.set(key, checked.success);
  return true;
};

const move = <T>(map: Map<DraftKey, T>, previous: string, key: string) => {
  const value = map.get(previous);
  map.delete(previous);
  if (key && value !== undefined) map.set(key, value);
  else map.delete(key);
};

export class NextDrop {
  #roster = $state.raw<Roster>({ items: new SvelteMap(), selected: '' });
  #drafts = $state.raw(new SvelteMap<DraftKey, CheckedDetails>());
  readonly #taken = new SvelteMap<DraftKey, Taken>();

  constructor() {
    const generic = parse(readSetting(KEY));
    if (Result.isSuccess(generic))
      prepare(this.#drafts, GENERIC, generic.success);
    const stored = storedGear();
    const items = new SvelteMap<string, RosterGear>();
    for (const entry of stored.items) {
      const code = entry.code.trim();
      const key = gearCodeKey(code);
      if (key && !items.has(key)) items.set(key, { code, kind: entry.kind });
    }
    this.#roster = { items, selected: gearCodeKey(stored.selected) };
    for (const [code, details] of Object.entries(stored.drafts)) {
      prepare(this.#drafts, gearCodeKey(code), details);
    }
  }

  get roster() {
    return this.#roster;
  }

  select(selected: string) {
    this.#roster = { ...this.#roster, selected };
    return this.#writeRoster(this.#roster, this.#drafts);
  }

  saveRoster(items: Roster['items'], previous?: string, key = '') {
    const drafts = new SvelteMap(this.#drafts);
    if (previous) move(drafts, previous, key);
    const selected =
      this.#roster.selected === previous ? key : this.#roster.selected;
    const roster = { items, selected };
    if (!this.#writeRoster(roster, drafts)) return false;
    this.#roster = roster;
    this.#drafts = drafts;
    if (previous) move(this.#taken, previous, key);
    return true;
  }

  get details() {
    return this.#drafts.get(GENERIC) ?? NO_DETAILS;
  }

  get ready() {
    return this.#drafts.has(GENERIC);
  }

  detailsFor(code: string) {
    return this.#drafts.get(gearCodeKey(code)) ?? NO_DETAILS;
  }

  isReadyFor(code: string) {
    return this.#drafts.has(gearCodeKey(code));
  }

  summaryFor(code: string) {
    return setupSummary(this.detailsFor(code));
  }

  save(details: DropDetails) {
    return this.#save(GENERIC, { details });
  }

  saveFor(code: string, details: DropDetails, selected?: string) {
    return this.#save(gearCodeKey(code), { details, selected });
  }

  clear() {
    return this.#save(GENERIC);
  }

  clearFor(code: string) {
    return this.#save(gearCodeKey(code));
  }

  placed(
    used: CheckedDetails | undefined,
    dropId: string,
    code?: string
  ): SetupReceipt {
    const key = code === undefined ? GENERIC : gearCodeKey(code);
    const draft = this.#drafts.get(key);
    if (draft && draft !== used) return committed(true);
    const selected = this.#roster.selected === key;
    if (!draft && !selected) return committed(true);
    const receipt = this.#settle(key, {
      selected: selected ? '' : undefined
    });
    if (draft) this.#taken.set(key, { dropId, details: draft });
    return receipt;
  }

  undone(dropId: string, code = ''): SetupReceipt {
    const item = gearCodeKey(code);
    const selected = this.#roster.items.has(item) ? item : undefined;
    for (const [key, taken] of this.#taken) {
      if (taken.dropId !== dropId) continue;
      return this.#settle(key, { details: taken.details, selected });
    }
    return committed(selected === undefined || this.select(selected));
  }

  #save(key: DraftKey, change: DraftChange = {}) {
    const write = this.#write(key, change);
    if (!write?.saved) return false;
    this.#apply(key, write);
    return true;
  }

  #settle(key: DraftKey, change: DraftChange): SetupReceipt {
    const write = this.#write(key, change);
    if (write) this.#apply(key, write);
    return committed(write?.saved ?? false);
  }

  #write(key: DraftKey, { details, selected }: DraftChange): DraftWrite | null {
    const drafts = new SvelteMap(this.#drafts);
    if (!details) drafts.delete(key);
    else if (!prepare(drafts, key, details)) return null;
    const roster =
      selected !== undefined
        ? { ...this.#roster, selected: gearCodeKey(selected) }
        : this.#roster;
    const saved =
      key === GENERIC
        ? writeSetting(KEY, JSON.stringify(drafts.get(key) ?? NO_DETAILS))
        : this.#writeRoster(roster, drafts);
    return { drafts, roster, saved };
  }

  #apply(key: DraftKey, { drafts, roster }: DraftWrite) {
    this.#roster = roster;
    this.#drafts = drafts;
    this.#taken.delete(key);
  }

  #writeRoster(
    { items, selected }: Roster,
    drafts: Map<DraftKey, CheckedDetails>
  ) {
    return writeSetting(
      ROSTER_KEY,
      JSON.stringify({
        items: [...items.values()],
        selected,
        drafts: Object.fromEntries(drafts)
      })
    );
  }
}

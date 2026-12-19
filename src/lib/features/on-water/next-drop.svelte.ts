import { Result, Schema } from 'effect';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import {
  checkedDetails,
  gearCodeKey,
  hasDetails,
  KINDS,
  NO_DETAILS,
  type CheckedDetails,
  type DropDetails,
  type SharedGearRecord
} from '#lib/features/trip/index.js';
import {
  readSetting,
  removeSetting,
  writeSetting
} from '#lib/shared/local-setting.js';
import { setupSummary } from './next-drop-prep';
import type { RosterGear } from './roster-board';

const KEY = 'krab.next-drop';
const ROSTER_KEY = 'krab.gear-roster';
const SHARED_PREP_PREFIX = 'krab.shared-prep';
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
type SharedPrepWrite = {
  drafts: SvelteMap<DraftKey, CheckedDetails>;
  selectedGearId: string;
  saved: boolean;
};
export type SetupReceipt = { readonly setupSaved: boolean };

const committed = (setupSaved: boolean): SetupReceipt => ({ setupSaved });

const sharedPrepKey = (sessionId: string) =>
  `${SHARED_PREP_PREFIX}.${sessionId}`;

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
const SharedPrepSchema = Schema.Struct({
  selectedGearId: Schema.String,
  drafts: Drafts,
  generic: Schema.optionalKey(DetailsSchema)
});
const parse = Schema.decodeUnknownResult(Schema.fromJsonString(DetailsSchema));
const parseRoster = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({ items: Items, selected: Schema.String, drafts: Drafts })
  )
);
const parseItems = Schema.decodeUnknownResult(Schema.fromJsonString(Items));
const parseDrafts = Schema.decodeUnknownResult(Schema.fromJsonString(Drafts));
const parseSharedPrep = Schema.decodeUnknownResult(
  Schema.fromJsonString(SharedPrepSchema)
);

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

const readSharedPrep = (sessionId: string) => {
  const parsed = parseSharedPrep(readSetting(sharedPrepKey(sessionId)));
  if (Result.isFailure(parsed)) {
    return {
      selectedGearId: '',
      drafts: new SvelteMap<DraftKey, CheckedDetails>()
    };
  }
  const drafts = new SvelteMap<DraftKey, CheckedDetails>();
  if (parsed.success.generic) {
    prepare(drafts, GENERIC, parsed.success.generic);
  }
  for (const [gearId, details] of Object.entries(parsed.success.drafts)) {
    prepare(drafts, gearId, details);
  }
  return { selectedGearId: parsed.success.selectedGearId, drafts };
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

const buildSharedRosterMap = (
  records: readonly SharedGearRecord[],
  previous?: ReadonlyMap<string, RosterGear>
): SvelteMap<string, RosterGear> => {
  const items = new SvelteMap<string, RosterGear>();
  for (const record of records) {
    if (record.deleted || !record.inRoster || !record.code) continue;
    const code = record.code.trim();
    const key = gearCodeKey(code);
    if (key && !items.has(key)) {
      const prior = previous?.get(key);
      items.set(
        key,
        prior &&
          prior.gearId === record.gearId &&
          prior.code === code &&
          prior.kind === record.kind
          ? prior
          : { code, kind: record.kind, gearId: record.gearId }
      );
    }
  }
  return items;
};

export const clearSharedPrepStorage = (sessionId: string): void => {
  removeSetting(sharedPrepKey(sessionId));
};

export class NextDrop {
  #roster = $state.raw<Roster>({ items: new SvelteMap(), selected: '' });
  #drafts = $state.raw(new SvelteMap<DraftKey, CheckedDetails>());
  readonly #taken = new SvelteMap<DraftKey, Taken>();
  #sharedSessionId = $state<string | null>(null);
  #sharedItems = $state.raw<ReadonlyMap<string, RosterGear>>(new SvelteMap());
  #sharedSelectedId = $state('');
  #sharedDrafts = $state.raw(new SvelteMap<DraftKey, CheckedDetails>());
  readonly #sharedTaken = new SvelteMap<DraftKey, Taken>();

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

  get sharedMode(): boolean {
    return this.#sharedSessionId !== null;
  }

  setSharedSession(
    sessionId: string | null,
    sharedGear: readonly SharedGearRecord[]
  ): void {
    if (sessionId === null) {
      if (this.#sharedSessionId !== null) {
        this.#sharedSessionId = null;
        this.#sharedItems = new SvelteMap();
        this.#sharedSelectedId = '';
        this.#sharedDrafts = new SvelteMap();
        this.#sharedTaken.clear();
      }
      return;
    }
    const previous =
      this.#sharedSessionId === sessionId
        ? untrack(() => this.#sharedItems)
        : undefined;
    if (this.#sharedSessionId !== sessionId) {
      const loaded = readSharedPrep(sessionId);
      this.#sharedSessionId = sessionId;
      this.#sharedSelectedId = loaded.selectedGearId;
      this.#sharedDrafts = loaded.drafts;
      this.#sharedTaken.clear();
    }
    this.#sharedItems = buildSharedRosterMap(sharedGear, previous);
  }

  get roster(): Roster {
    if (this.#sharedSessionId === null) return this.#roster;
    let selected = '';
    if (this.#sharedSelectedId) {
      for (const [key, item] of this.#sharedItems) {
        if (item.gearId === this.#sharedSelectedId) {
          selected = key;
          break;
        }
      }
    }
    return { items: this.#sharedItems, selected };
  }

  select(selected: string) {
    if (this.#sharedSessionId !== null) {
      const gearId = selected
        ? (this.#sharedItems.get(selected)?.gearId ?? '')
        : '';
      this.#sharedSelectedId = gearId;
      return this.#writeSharedPrep(
        this.#sharedSessionId,
        gearId,
        this.#sharedDrafts
      );
    }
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

  prepareMany(
    items: readonly RosterGear[],
    details: DropDetails,
    selected: RosterGear
  ): boolean {
    const session = this.#sharedSessionId;
    const drafts = new SvelteMap(
      session === null ? this.#drafts : this.#sharedDrafts
    );
    const keys = items.map((item) => item.gearId ?? gearCodeKey(item.code));
    for (const key of keys) {
      if (!prepare(drafts, key, details)) return false;
    }
    if (session === null) {
      const roster = { ...this.#roster, selected: gearCodeKey(selected.code) };
      if (!this.#writeRoster(roster, drafts)) return false;
      this.#roster = roster;
      this.#drafts = drafts;
      for (const key of keys) this.#taken.delete(key);
    } else {
      if (
        !selected.gearId ||
        !this.#writeSharedPrep(session, selected.gearId, drafts)
      )
        return false;
      this.#sharedSelectedId = selected.gearId;
      this.#sharedDrafts = drafts;
      for (const key of keys) this.#sharedTaken.delete(key);
    }
    return true;
  }

  saveGear(change: {
    readonly items?: Roster['items'];
    readonly previousKey: string;
    readonly nextKey: string;
    readonly details?: DropDetails;
    readonly selected?: string;
  }): boolean {
    const drafts = new SvelteMap(this.#drafts);
    if (change.details !== undefined) {
      if (change.previousKey && change.previousKey !== change.nextKey) {
        drafts.delete(change.previousKey);
      }
      if (!prepare(drafts, change.nextKey, change.details)) return false;
    } else if (change.previousKey && change.previousKey !== change.nextKey) {
      move(drafts, change.previousKey, change.nextKey);
    }
    const items = change.items ?? this.#roster.items;
    const migrated =
      this.#roster.selected === change.previousKey
        ? change.nextKey
        : this.#roster.selected;
    const selected =
      change.selected !== undefined ? gearCodeKey(change.selected) : migrated;
    const roster = { items, selected };
    if (!this.#writeRoster(roster, drafts)) return false;
    this.#roster = roster;
    this.#drafts = drafts;
    if (change.details !== undefined) {
      this.#taken.delete(change.previousKey);
      this.#taken.delete(change.nextKey);
    } else if (change.previousKey && change.previousKey !== change.nextKey) {
      move(this.#taken, change.previousKey, change.nextKey);
    }
    return true;
  }

  get details() {
    if (this.#sharedSessionId !== null) {
      return this.#sharedDrafts.get(GENERIC) ?? NO_DETAILS;
    }
    return this.#drafts.get(GENERIC) ?? NO_DETAILS;
  }

  get ready() {
    if (this.#sharedSessionId !== null) {
      return this.#sharedDrafts.has(GENERIC);
    }
    return this.#drafts.has(GENERIC);
  }

  detailsFor(code: string, gearId?: string) {
    if (this.#sharedSessionId !== null) {
      const id = this.#sharedKeyFor(code, gearId);
      return (id ? this.#sharedDrafts.get(id) : undefined) ?? NO_DETAILS;
    }
    return this.#drafts.get(gearCodeKey(code)) ?? NO_DETAILS;
  }

  isReadyFor(code: string, gearId?: string) {
    if (this.#sharedSessionId !== null) {
      const id = this.#sharedKeyFor(code, gearId);
      return id !== '' && this.#sharedDrafts.has(id);
    }
    return this.#drafts.has(gearCodeKey(code));
  }

  summaryFor(code: string, gearId?: string) {
    return setupSummary(this.detailsFor(code, gearId));
  }

  save(details: DropDetails) {
    return this.#save(GENERIC, { details });
  }

  saveFor(
    code: string,
    details: DropDetails,
    selected?: string,
    gearId?: string
  ) {
    if (this.#sharedSessionId !== null) {
      const id = this.#sharedKeyFor(code, gearId);
      if (!id) return false;
      const selectedId =
        selected !== undefined
          ? this.#sharedKeyFor(selected, selected === code ? gearId : undefined)
          : undefined;
      return this.#saveShared(id, details, selectedId);
    }
    return this.#save(gearCodeKey(code), { details, selected });
  }

  clear() {
    return this.#save(GENERIC);
  }

  clearFor(code: string, gearId?: string) {
    if (this.#sharedSessionId !== null) {
      const id = this.#sharedKeyFor(code, gearId);
      return id !== '' && this.#saveShared(id);
    }
    return this.#save(gearCodeKey(code));
  }

  placed(
    used: CheckedDetails | undefined,
    dropId: string,
    code?: string
  ): SetupReceipt {
    if (this.#sharedSessionId !== null) {
      const key: DraftKey =
        code === undefined ? GENERIC : this.#sharedKeyFor(code);
      if (!key) return committed(true);
      const draft = this.#sharedDrafts.get(key);
      if (draft && draft !== used) return committed(true);
      const selected = key !== GENERIC && this.#sharedSelectedId === key;
      if (!draft && !selected) return committed(true);
      const receipt = this.#settleShared(
        key,
        undefined,
        selected ? '' : undefined
      );
      if (draft) this.#sharedTaken.set(key, { dropId, details: draft });
      return receipt;
    }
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
    if (this.#sharedSessionId !== null) {
      const id = code ? this.#sharedKeyFor(code) : '';
      const selected = id || undefined;
      for (const [key, taken] of this.#sharedTaken) {
        if (taken.dropId !== dropId) continue;
        return this.#settleShared(key, taken.details, selected);
      }
      if (!id) return committed(true);
      const codeKey = gearCodeKey(code);
      return committed(this.select(codeKey));
    }
    const item = gearCodeKey(code);
    const selected = this.#roster.items.has(item) ? item : undefined;
    for (const [key, taken] of this.#taken) {
      if (taken.dropId !== dropId) continue;
      return this.#settle(key, { details: taken.details, selected });
    }
    return committed(selected === undefined || this.select(selected));
  }

  #sharedKeyFor(code: string, gearId?: string): string {
    if (gearId) return gearId;
    return this.#sharedItems.get(gearCodeKey(code))?.gearId ?? '';
  }

  #saveShared(key: DraftKey, details?: DropDetails, selectedGearId?: string) {
    const write = this.#buildSharedWrite(key, details, selectedGearId);
    if (!write?.saved) return false;
    this.#sharedDrafts = write.drafts;
    this.#sharedSelectedId = write.selectedGearId;
    this.#sharedTaken.delete(key);
    return true;
  }

  #settleShared(
    key: DraftKey,
    details?: DropDetails,
    selectedGearId?: string
  ): SetupReceipt {
    const write = this.#buildSharedWrite(key, details, selectedGearId);
    if (write) {
      this.#sharedDrafts = write.drafts;
      this.#sharedSelectedId = write.selectedGearId;
      this.#sharedTaken.delete(key);
    }
    return committed(write?.saved ?? false);
  }

  #buildSharedWrite(
    key: DraftKey,
    details?: DropDetails,
    selectedGearId?: string
  ): SharedPrepWrite | null {
    const sessionId = this.#sharedSessionId;
    if (sessionId === null) return null;
    const drafts = new SvelteMap(this.#sharedDrafts);
    if (!details) drafts.delete(key);
    else if (!prepare(drafts, key, details)) return null;
    const nextSelected =
      selectedGearId !== undefined ? selectedGearId : this.#sharedSelectedId;
    const saved = this.#writeSharedPrep(sessionId, nextSelected, drafts);
    return { drafts, selectedGearId: nextSelected, saved };
  }

  #writeSharedPrep(
    sessionId: string,
    selectedGearId: string,
    drafts: Map<DraftKey, CheckedDetails>
  ) {
    const generic = drafts.get(GENERIC);
    const perGear: Record<string, CheckedDetails> = {};
    for (const [key, value] of drafts) {
      if (typeof key === 'string') perGear[key] = value;
    }
    return writeSetting(
      sharedPrepKey(sessionId),
      JSON.stringify({
        selectedGearId,
        drafts: perGear,
        ...(generic !== undefined ? { generic } : {})
      })
    );
  }

  #save(key: DraftKey, change: DraftChange = {}) {
    if (this.#sharedSessionId !== null) {
      return this.#saveShared(key, change.details);
    }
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

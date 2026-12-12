import { Result, Schema } from 'effect';
import { SvelteMap } from 'svelte/reactivity';
import {
  checkedDetails,
  gearCodeKey,
  hasDetails,
  NO_DETAILS,
  type CheckedDetails,
  type DropDetails
} from '#lib/features/trip/index.js';
import { readSetting, writeSetting } from '#lib/shared/local-setting.js';

const KEY = 'krab.next-drop';
const GEAR_KEY = 'krab.next-drop-gear';
const GENERIC = Symbol('generic');
type DraftKey = string | typeof GENERIC;

const DetailsSchema = Schema.Struct({
  label: Schema.String,
  bait: Schema.String,
  depthFt: Schema.NullOr(Schema.Number),
  notes: Schema.String
});

const parse = Schema.decodeUnknownResult(Schema.fromJsonString(DetailsSchema));
const parseByCode = Schema.decodeUnknownResult(
  Schema.fromJsonString(Schema.Record(Schema.String, DetailsSchema))
);

type Taken = { dropId: string; details: CheckedDetails };

export class NextDrop {
  readonly #drafts = new SvelteMap<DraftKey, CheckedDetails>();
  readonly #taken = new SvelteMap<DraftKey, Taken>();

  constructor() {
    const generic = parse(readSetting(KEY));
    if (Result.isSuccess(generic)) this.#prepare(GENERIC, generic.success);

    const named = parseByCode(readSetting(GEAR_KEY));
    if (Result.isFailure(named)) return;
    for (const [code, details] of Object.entries(named.success)) {
      this.#prepare(gearCodeKey(code), details);
    }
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
    const { bait, depthFt } = this.detailsFor(code);
    const parts: string[] = [];
    if (bait) parts.push(bait);
    if (depthFt !== null) parts.push(`${String(depthFt)} ft`);
    return parts.join(' · ');
  }

  save(details: DropDetails) {
    return this.#save(GENERIC, details);
  }

  saveFor(code: string, details: DropDetails) {
    return this.#save(gearCodeKey(code), details);
  }

  clear() {
    this.#save(GENERIC);
  }

  clearFor(code: string) {
    this.#save(gearCodeKey(code));
  }

  renameFor(previous: string, key: string) {
    const draft = this.#drafts.get(previous);
    const taken = this.#taken.get(previous);
    this.#drafts.delete(previous);
    this.#taken.delete(previous);
    if (draft) this.#drafts.set(key, draft);
    else this.#drafts.delete(key);
    this.#persist(key);
    if (taken) this.#taken.set(key, taken);
  }

  placed(used: CheckedDetails, dropId: string, code?: string) {
    const key = code === undefined ? GENERIC : gearCodeKey(code);
    if (this.#drafts.get(key) !== used) return;
    this.#save(key);
    this.#taken.set(key, { dropId, details: used });
  }

  undone(dropId: string) {
    for (const [key, taken] of this.#taken) {
      if (taken.dropId !== dropId) continue;
      this.#drafts.set(key, taken.details);
      this.#persist(key);
      return;
    }
  }

  #prepare(key: DraftKey, details: DropDetails) {
    if (!key) return false;
    const checked = checkedDetails(
      key === GENERIC ? details : { ...details, label: '' }
    );
    if (Result.isFailure(checked)) return false;
    if (key === GENERIC && !hasDetails(checked.success)) {
      this.#drafts.delete(key);
    } else {
      this.#drafts.set(key, checked.success);
    }
    return true;
  }

  #save(key: DraftKey, details?: DropDetails) {
    if (!details) this.#drafts.delete(key);
    else if (!this.#prepare(key, details)) return false;
    this.#persist(key);
    return true;
  }

  #persist(key: DraftKey) {
    this.#taken.delete(key);
    if (key === GENERIC) {
      writeSetting(KEY, JSON.stringify(this.details));
    } else {
      writeSetting(GEAR_KEY, JSON.stringify(Object.fromEntries(this.#drafts)));
    }
  }
}

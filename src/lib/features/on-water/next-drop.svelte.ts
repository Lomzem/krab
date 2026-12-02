import { Result, Schema } from 'effect';
import {
  checkedDetails,
  hasDetails,
  NO_DETAILS,
  type CheckedDetails,
  type DropDetails
} from '#lib/features/trip/index.js';
import { readSetting, writeSetting } from '#lib/shared/local-setting.js';

const KEY = 'krab.next-drop';

const Stored = Schema.fromJsonString(
  Schema.Struct({
    label: Schema.String,
    bait: Schema.String,
    depthFt: Schema.NullOr(Schema.Number),
    notes: Schema.String
  })
);

const parse = Schema.decodeUnknownResult(Stored);

const stored = (): CheckedDetails => {
  const text = readSetting(KEY);
  if (text === null) return NO_DETAILS;
  const details = Result.flatMap(parse(text), checkedDetails);
  return Result.isSuccess(details) ? details.success : NO_DETAILS;
};

type Taken = {
  dropId: string;
  details: CheckedDetails;
  cleared: CheckedDetails;
};

export class NextDrop {
  #details = $state.raw<CheckedDetails>(stored());
  #taken: Taken | null = null;

  get details() {
    return this.#details;
  }

  get ready() {
    return hasDetails(this.#details);
  }

  save(details: DropDetails) {
    const checked = checkedDetails(details);
    if (Result.isFailure(checked)) return false;
    this.#keep(checked.success);
    return true;
  }

  clear() {
    this.#keep({ ...NO_DETAILS });
  }

  placed(used: CheckedDetails, dropId: string) {
    if (used !== this.#details || !hasDetails(used)) return;
    const cleared = { ...NO_DETAILS };
    this.#keep(cleared);
    this.#taken = { dropId, details: used, cleared };
  }

  undone(dropId: string) {
    const taken = this.#taken;
    if (taken?.dropId !== dropId) return;
    this.#taken = null;
    if (this.#details === taken.cleared) this.#keep(taken.details);
  }

  #keep(details: CheckedDetails) {
    this.#details = details;
    writeSetting(KEY, JSON.stringify(details));
  }
}

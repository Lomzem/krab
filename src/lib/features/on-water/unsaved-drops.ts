import { Result, Schema } from 'effect';
import {
  parseDropCapture,
  type DropCapture
} from '#lib/features/trip/index.js';
import {
  readSetting,
  readSettingResult,
  settingKeys,
  removeSetting,
  writeSetting
} from '#lib/shared/local-setting.js';

const PREFIX = 'krab.unsaved-drop';
const keyOf = (drop: DropCapture) => `${PREFIX}.${drop.command.dropId}`;

type RecordOfDrop = { drop: DropCapture; name: string; setup: string };

const parse = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({
      drop: Schema.Unknown,
      name: Schema.String,
      setup: Schema.String
    })
  )
);

export const keepDrop = (record: RecordOfDrop) =>
  writeSetting(keyOf(record.drop), JSON.stringify(record));

export const forgetDrop = (drop: DropCapture) =>
  removeSetting(keyOf(drop)) || writeSetting(keyOf(drop), '');

export const alreadyRemoved = (drop: DropCapture) => {
  const stored = readSettingResult(keyOf(drop));
  return Result.isSuccess(stored) && !stored.success;
};

export const keptDrops = (): RecordOfDrop[] => {
  const keys = settingKeys();
  if (Result.isFailure(keys)) return [];
  return keys.success
    .flatMap((key) => {
      if (!key.startsWith(PREFIX)) return [];
      const parsed = parse(readSetting(key));
      if (Result.isFailure(parsed)) return [];
      const { name, setup } = parsed.success;
      const drop = parseDropCapture(parsed.success.drop);
      return drop && key === keyOf(drop) ? [{ drop, name, setup }] : [];
    })
    .sort((a, b) => a.drop.command.tapAt - b.drop.command.tapAt);
};

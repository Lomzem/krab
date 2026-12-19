import { Effect, Result } from 'effect';

export const settingKeys = () => Result.try(() => Object.keys(localStorage));

export const readSettingResult = (key: string) =>
  Result.try(() => localStorage.getItem(key));

export const readSetting = (key: string) =>
  Result.getOrNull(readSettingResult(key));

export const writeSetting = (key: string, value: string) =>
  Effect.runSync(
    Effect.orElseSucceed(
      Effect.try(() => {
        localStorage.setItem(key, value);
        return true;
      }),
      () => false
    )
  );

export const removeSetting = (key: string) =>
  Effect.runSync(
    Effect.orElseSucceed(
      Effect.try(() => {
        localStorage.removeItem(key);
        return true;
      }),
      () => false
    )
  );

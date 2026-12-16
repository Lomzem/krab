import { Effect } from 'effect';

export const readSetting = (key: string) =>
  Effect.runSync(
    Effect.orElseSucceed(
      Effect.try(() => localStorage.getItem(key)),
      () => null
    )
  );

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

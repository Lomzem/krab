import type { SharedTripRuntime } from './shared-runtime';

let cached: SharedTripRuntime | null = null;
let inflight: Promise<SharedTripRuntime> | null = null;

export const getSharedRuntime = (): SharedTripRuntime | null => cached;

export const loadSharedRuntime = (): Promise<SharedTripRuntime> => {
  if (cached !== null) return Promise.resolve(cached);
  inflight ??= import('./shared-runtime')
    .then((mod) => {
      cached = mod.sharedTripRuntime;
      return cached;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
};

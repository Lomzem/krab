import type { SharedSessionController } from './shared-controller.svelte';

let cached: typeof SharedSessionController | null = null;
let inflight: Promise<typeof SharedSessionController> | null = null;

export const loadSharedController = (): Promise<
  typeof SharedSessionController
> => {
  if (cached !== null) return Promise.resolve(cached);
  inflight ??= import('./shared-controller.svelte')
    .then((mod) => {
      cached = mod.SharedSessionController;
      return cached;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
};

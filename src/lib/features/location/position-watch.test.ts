import { afterEach, expect, it, vi } from 'vitest';
import { PositionWatch } from './position-watch.svelte';

type Settings = PermissionState | 'no permissions api';

const DENIED = {
  code: 1,
  message: 'denied',
  PERMISSION_DENIED: 1,
  POSITION_UNAVAILABLE: 2,
  TIMEOUT: 3
} as GeolocationPositionError;

const phone = (settings: Settings) => {
  const watches = new Map<number, PositionErrorCallback>();
  let next = 0;
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), { visibilityState: 'visible' })
  );
  const geolocation = {
    watchPosition: (_: PositionCallback, error: PositionErrorCallback) => {
      next += 1;
      watches.set(next, error);
      return next;
    },
    clearWatch: (id: number) => {
      watches.delete(id);
    }
  };
  vi.stubGlobal(
    'navigator',
    settings === 'no permissions api'
      ? { geolocation }
      : {
          geolocation,
          permissions: {
            query: () => Promise.resolve({ state: settings })
          }
        }
  );
  const deny = () => {
    for (const error of watches.values()) error(DENIED);
  };
  return { deny, watching: () => watches.size };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each<{ settings: Settings; outcome: string; state: string }>([
  { settings: 'granted', outcome: 'needs-fresh-page', state: 'denied' },
  { settings: 'denied', outcome: 'answered', state: 'denied' },
  { settings: 'prompt', outcome: 'answered', state: 'dismissed' },
  { settings: 'no permissions api', outcome: 'answered', state: 'denied' }
])(
  'reports the permission state and whether Try again needs a fresh page ($settings)',
  async ({ settings, outcome, state }) => {
    const { deny } = phone(settings);
    const watch = new PositionWatch();
    watch.start();

    const retried = watch.retry();
    expect(watch.off).toBeNull();
    deny();

    await expect(retried).resolves.toBe(outcome);
    expect(watch.off).toBe(state);
    watch.stop();
  }
);

it('settles a waiting Try again without a fresh page when the watch stops', async () => {
  const { deny, watching } = phone('granted');
  const watch = new PositionWatch();
  watch.start();
  const retried = watch.retry();

  watch.stop();
  deny();

  await expect(retried).resolves.toBe('answered');
  expect(watching()).toBe(0);
});

it('settles an earlier Try again without a fresh page once a newer one starts, and only the newer one asks for it', async () => {
  const { deny } = phone('granted');
  const watch = new PositionWatch();
  watch.start();

  const waiting = watch.retry();
  const superseded = watch.retry();
  await expect(waiting).resolves.toBe('answered');

  deny();
  const latest = watch.retry();
  await expect(superseded).resolves.toBe('answered');

  deny();
  await expect(latest).resolves.toBe('needs-fresh-page');
  watch.stop();
});

it('answers Try again at once when the watch never started', async () => {
  phone('granted');
  await expect(new PositionWatch().retry()).resolves.toBe('answered');
});

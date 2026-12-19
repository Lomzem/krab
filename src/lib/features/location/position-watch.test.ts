import { afterEach, expect, it, vi } from 'vitest';
import { PositionWatch } from './position-watch.svelte';

type Settings = PermissionState | 'no permissions api';

const failure = (code: 1 | 2 | 3) =>
  ({
    code,
    message: 'failed',
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3
  }) as GeolocationPositionError;

const DENIED = failure(1);

const phone = (settings: Settings) => {
  vi.useFakeTimers();
  type Request = {
    success: PositionCallback;
    error: PositionErrorCallback;
    options: PositionOptions;
  };
  const watches = new Map<number, Request>();
  const requests: Request[] = [];
  let next = 0;
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), { visibilityState: 'visible' })
  );
  const geolocation = {
    getCurrentPosition: (
      success: PositionCallback,
      error: PositionErrorCallback,
      options: PositionOptions
    ) => {
      requests.push({ success, error, options });
    },
    watchPosition: (
      success: PositionCallback,
      error: PositionErrorCallback,
      options: PositionOptions
    ) => {
      next += 1;
      watches.set(next, { success, error, options });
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
    for (const { error } of watches.values()) error(DENIED);
  };
  return {
    deny,
    watching: () => watches.size,
    current: () => watches.get(next),
    requests
  };
};

afterEach(() => {
  vi.useRealTimers();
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

const reading = (timestamp = Date.now()) =>
  ({
    timestamp,
    coords: { latitude: -47.1, longitude: -128.6, accuracy: 5 }
  }) as GeolocationPosition;

const visible = (shown: boolean) => {
  Object.assign(document, { visibilityState: shown ? 'visible' : 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
};

it('renews only after a valid fix and watch silence, before the fix expires', async () => {
  const { current, requests } = phone('granted');
  const watch = new PositionWatch();
  watch.start();
  await vi.advanceTimersByTimeAsync(8000);
  for (let n = 0; n < 8; n++) {
    current()?.success(reading());
    await vi.advanceTimersByTimeAsync(1000);
  }
  await vi.advanceTimersByTimeAsync(2499);
  expect(requests).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(501);
  expect(requests).toHaveLength(1);
  expect(requests[0]?.options).toMatchObject({
    maximumAge: 0,
    enableHighAccuracy: true
  });
  expect(requests[0]?.options.timeout).toBeLessThanOrEqual(10000);
  await vi.advanceTimersByTimeAsync(700);
  requests[0]?.success(reading());
  expect(watch.latest()?.at).toBe(Date.now());
  await vi.advanceTimersByTimeAsync(4000);
  expect(requests).toHaveLength(2);
  watch.stop();
});

it('requests a fresh position on return from a long pause and ignores old callbacks', async () => {
  const { current, requests } = phone('granted');
  const watch = new PositionWatch();
  watch.start();
  const previous = current();
  previous?.success(reading());
  const at = Date.now();
  visible(false);
  await vi.advanceTimersByTimeAsync(30000);
  expect(requests).toHaveLength(0);
  visible(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(requests).toHaveLength(1);
  previous?.success(reading());
  expect(watch.latest()?.at).toBe(at);
  requests[0]?.success(reading());
  expect(watch.latest()?.at).toBe(Date.now());
  watch.stop();
});

it('keeps a transient watch error until a new fix, then resumes renewal', async () => {
  const { current, requests } = phone('granted');
  const watch = new PositionWatch();
  watch.start();
  current()?.success(reading());
  current()?.error(failure(2));
  await vi.advanceTimersByTimeAsync(8000);
  expect(watch.off).toBe('unavailable');
  expect(requests).toHaveLength(0);
  current()?.success(reading());
  expect(watch.off).toBeNull();
  await vi.advanceTimersByTimeAsync(4000);
  expect(requests).toHaveLength(1);
  watch.stop();
});

it('keeps the newer fix and resumes renewal after a slow request without overlap', async () => {
  const { current, requests } = phone('granted');
  const watch = new PositionWatch();
  watch.start();
  current()?.success(reading());
  await vi.advanceTimersByTimeAsync(4000);
  expect(requests).toHaveLength(1);
  const older = reading();
  await vi.advanceTimersByTimeAsync(1800);
  const newer = reading();
  current()?.success(newer);
  requests[0]?.success(older);
  current()?.success(older);
  expect(watch.latest()?.at).toBe(newer.timestamp);
  await vi.advanceTimersByTimeAsync(4000);
  expect(requests).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(30000);
  expect(requests).toHaveLength(2);
  requests[1]?.success(reading());
  expect(watch.latest()?.at).toBe(newer.timestamp);
  await vi.advanceTimersByTimeAsync(4000);
  expect(requests).toHaveLength(3);
  requests[2]?.success(reading());
  expect(watch.latest()?.at).toBe(Date.now());
  watch.stop();
});

it('does not restart a stopped watch or accept a pending renewal after teardown', async () => {
  const { current, requests } = phone('granted');
  const watch = new PositionWatch();
  watch.start();
  const first = reading();
  const initial = current();
  initial?.success(first);
  await vi.advanceTimersByTimeAsync(4000);
  expect(requests).toHaveLength(1);
  watch.stop();
  initial?.success(reading());
  requests[0]?.success(reading());
  expect(watch.latest()?.at).toBe(first.timestamp);
  await vi.advanceTimersByTimeAsync(30000);
  expect(requests).toHaveLength(1);
});

it('preserves a temporary renewal failure as silence and recovers without movement', async () => {
  const { current, requests } = phone('granted');
  const watch = new PositionWatch();
  watch.start();
  const first = reading();
  current()?.success(first);
  await vi.advanceTimersByTimeAsync(4000);
  expect(requests).toHaveLength(1);
  requests[0]?.error(failure(3));
  await vi.advanceTimersByTimeAsync(1200);
  expect(requests).toHaveLength(1);
  expect(watch.latest()?.at).toBe(first.timestamp);
  expect(watch.off).toBeNull();
  await vi.advanceTimersByTimeAsync(2800);
  expect(requests).toHaveLength(2);
  requests[1]?.success(reading());
  expect(watch.latest()?.at).toBe(Date.now());
  watch.stop();
});

it('a renewal denial clears the fix and stops further requests until explicit retry', async () => {
  const { current, requests, watching } = phone('granted');
  const watch = new PositionWatch();
  watch.start();
  current()?.success(reading());
  await vi.advanceTimersByTimeAsync(4000);
  expect(requests).toHaveLength(1);
  requests[0]?.error(DENIED);
  await vi.advanceTimersByTimeAsync(0);
  expect(watch.denied()).toBe(true);
  expect(watch.latest()).toBeNull();
  visible(false);
  visible(true);
  expect(watching()).toBe(0);
  await vi.advanceTimersByTimeAsync(10000);
  expect(requests).toHaveLength(1);
  watch.stop();
});

it('stops the watch and clears the fix when permission changes to denied', async () => {
  const { current, requests, watching } = phone('denied');
  const watch = new PositionWatch();
  watch.start();
  current()?.success(reading());
  await vi.advanceTimersByTimeAsync(12000);
  expect(requests).toHaveLength(0);
  expect(watch.off).toBe('denied');
  expect(watching()).toBe(0);
  expect(watch.latest()).toBeNull();
  watch.stop();
});

it('skips renewal on prompt and keeps the same watch as the fix ages', async () => {
  const { current, requests, watching } = phone('prompt');
  const watch = new PositionWatch();
  watch.start();
  const original = current();
  const first = reading();
  original?.success(first);
  await vi.advanceTimersByTimeAsync(12000);
  expect(requests).toHaveLength(0);
  expect(watching()).toBe(1);
  expect(watch.off).toBeNull();
  expect(watch.latest()?.at).toBe(first.timestamp);
  original?.success(reading());
  expect(watch.latest()?.at).toBe(Date.now());
  watch.stop();
});

it('bounds fast GPS clocks at receipt and ignores repeated or older readings from either source', async () => {
  const { current, requests } = phone('granted');
  const watch = new PositionWatch();
  watch.start();
  const start = Date.now();
  const first = reading(start + 2000);
  current()?.success(first);
  expect(watch.latest()?.at).toBe(start);
  await vi.advanceTimersByTimeAsync(1000);
  current()?.success(first);
  current()?.success(reading(start + 1500));
  expect(watch.latest()?.at).toBe(start);

  await vi.advanceTimersByTimeAsync(3000);
  requests[0]?.success(first);
  expect(watch.latest()?.at).toBe(start);
  await vi.advanceTimersByTimeAsync(4000);
  const renewed = reading(Date.now() + 1);
  requests[1]?.success(renewed);
  expect(watch.latest()?.at).toBe(start + 8000);
  await vi.advanceTimersByTimeAsync(1000);
  current()?.success(renewed);
  expect(watch.latest()?.at).toBe(start + 8000);
  watch.stop();
});

it.each([
  { kind: 'repeated', reply: (first: GeolocationPosition) => first },
  { kind: 'nonfinite', reply: () => reading(NaN) },
  { kind: 'out of range', reply: () => reading(Date.now() + 2001) }
])('retries after a $kind timestamp without looping', async ({ reply }) => {
  const { current, requests } = phone('granted');
  const watch = new PositionWatch();
  watch.start();
  const first = reading();
  current()?.success(first);
  await vi.advanceTimersByTimeAsync(4000);
  expect(requests).toHaveLength(1);
  requests[0]?.success(reply(first));
  await vi.advanceTimersByTimeAsync(2000);
  expect(requests).toHaveLength(1);
  expect(watch.latest()?.at).toBe(first.timestamp);
  await vi.advanceTimersByTimeAsync(2000);
  expect(requests).toHaveLength(2);
  requests[1]?.success(reading());
  expect(watch.latest()?.at).toBe(Date.now());
  watch.stop();
});

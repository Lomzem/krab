import { untrack } from 'svelte';
import type { Fix, PositionSource } from '#lib/features/trip/index.js';
import { watchVisibility } from '#lib/shared/page-visibility.js';

export type LocationOff =
  | 'denied'
  | 'dismissed'
  | 'unavailable'
  | 'timeout'
  | 'unsupported';
export type RetryOutcome = 'answered' | 'needs-fresh-page';

const PERMISSION_DENIED = 1;
const MOVING_MPS = 0.5;
const POSITION_OPTIONS = { enableHighAccuracy: true, maximumAge: 0 };
const RENEW_AFTER_MS = 4000;
const MAX_CLOCK_SKEW_MS = 2000;

const geolocation = (): Geolocation | undefined => {
  const api = (navigator as Partial<Navigator>).geolocation;
  return typeof api?.watchPosition === 'function' ? api : undefined;
};

const settingNow = (): Promise<PermissionState | null> =>
  Promise.resolve()
    .then(() => navigator.permissions.query({ name: 'geolocation' }))
    .then(
      (status) => status.state,
      () => null
    );

const courseOf = ({ heading, speed }: GeolocationCoordinates) =>
  heading !== null &&
  Number.isFinite(heading) &&
  speed !== null &&
  speed >= MOVING_MPS
    ? heading
    : null;

export class PositionWatch implements PositionSource {
  fix = $state<Fix | null>(null);
  courseDeg = $state<number | null>(null);
  off = $state<LocationOff | null>(geolocation() ? null : 'unsupported');
  #watchId: number | null = null;
  #unwatch: (() => void) | null = null;
  #listeners: (() => void)[] = [];
  #answer: ((outcome: RetryOutcome) => void) | null = null;
  #revision = 0;
  #session = 0;
  #renewal: ReturnType<typeof setTimeout> | undefined;
  #nextRequestAt = 0;
  #lastSourceAt = 0;

  readonly latest = () => this.fix;

  readonly denied = () => this.off === 'denied' || this.off === 'dismissed';

  readonly subscribe = (listener: () => void) => {
    this.#listeners = [...this.#listeners, listener];
    return () => {
      this.#listeners = this.#listeners.filter((other) => other !== listener);
    };
  };

  start() {
    this.#unwatch ??= untrack(() => watchVisibility(this.#sync));
  }

  retry(): Promise<RetryOutcome> {
    if (
      this.#unwatch === null ||
      this.off === 'unsupported' ||
      document.visibilityState !== 'visible'
    )
      return Promise.resolve('answered');
    this.#release();
    this.#sync(false);
    this.off = null;
    this.#tell();
    const answered = new Promise<RetryOutcome>((resolve) => {
      this.#answer = resolve;
    });
    this.#sync(true);
    return answered;
  }

  stop() {
    this.#unwatch?.();
    this.#unwatch = null;
    this.#release();
    this.#sync(false);
  }

  #release() {
    this.#answer?.('answered');
    this.#answer = null;
  }

  readonly #sync = (watching: boolean) => {
    const api = geolocation();
    if (!watching) {
      clearTimeout(this.#renewal);
      this.#session += 1;
      this.#revision += 1;
      if (this.#watchId !== null) api?.clearWatch(this.#watchId);
      this.#watchId = null;
      return;
    }
    if (!api || this.#watchId !== null || this.denied()) return;

    const session = this.#session;
    this.#watchId = api.watchPosition(
      (position) => {
        if (session === this.#session) this.#onPosition(position);
      },
      (error) => {
        if (session === this.#session) this.#onError(error);
      },
      POSITION_OPTIONS
    );
    this.#scheduleRenewal();
  };

  #scheduleRenewal() {
    clearTimeout(this.#renewal);
    if (!this.fix || this.off || this.#watchId === null) return;
    const due = Math.max(this.fix.at + RENEW_AFTER_MS, this.#nextRequestAt);
    this.#renewal = setTimeout(
      () => {
        void this.#renew();
      },
      Math.max(0, due - Date.now())
    );
  }

  async #renew() {
    const revision = this.#revision;
    const current = () =>
      revision === this.#revision && document.visibilityState === 'visible';
    const permission = await settingNow();
    if (!current()) return;
    if (permission === 'prompt') return;
    if (permission === 'denied') {
      this.#deny(permission);
      return;
    }
    const api = geolocation();
    if (!api?.getCurrentPosition) return;
    const expires = Date.now() + RENEW_AFTER_MS;
    this.#nextRequestAt = expires;
    api.getCurrentPosition(
      (position) => {
        if (current()) this.#onPosition(position, expires);
      },
      (error) => {
        if (!current()) return;
        if (error.code === PERMISSION_DENIED) this.#onError(error);
        else this.#scheduleRenewal();
      },
      { ...POSITION_OPTIONS, timeout: RENEW_AFTER_MS }
    );
  }

  #onPosition(position: GeolocationPosition, renewalDeadline?: number) {
    const renewal = renewalDeadline !== undefined;
    const now = Date.now();
    const { timestamp } = position;
    const at = Math.min(timestamp, now);
    if (
      !Number.isFinite(timestamp) ||
      timestamp > now + MAX_CLOCK_SKEW_MS ||
      timestamp <= this.#lastSourceAt ||
      (this.fix && at < this.fix.at) ||
      (renewal && now > renewalDeadline)
    ) {
      if (renewal) this.#scheduleRenewal();
      return;
    }
    this.#revision += 1;
    this.off = null;
    this.#lastSourceAt = timestamp;
    this.fix = {
      lat: position.coords.latitude,
      lon: position.coords.longitude,
      accuracyM: position.coords.accuracy,
      at
    };
    this.courseDeg = courseOf(position.coords);
    this.#scheduleRenewal();
    this.#settle('answered');
  }

  #onError(error: GeolocationPositionError) {
    if (error.code === PERMISSION_DENIED) {
      this.#deny();
      return;
    }
    clearTimeout(this.#renewal);
    this.#revision += 1;
    this.off = error.code === error.TIMEOUT ? 'timeout' : 'unavailable';
    this.#settle('answered');
  }

  #deny(permission?: PermissionState) {
    this.#sync(false);
    this.#lastSourceAt = 0;
    this.fix = null;
    this.courseDeg = null;
    this.off = 'denied';
    const revision = this.#revision;
    void (permission ? Promise.resolve(permission) : settingNow()).then(
      (setting) => {
        if (revision !== this.#revision) return;
        this.off = setting === 'prompt' ? 'dismissed' : 'denied';
        this.#settle(setting === 'granted' ? 'needs-fresh-page' : 'answered');
      }
    );
  }

  #settle(outcome: RetryOutcome) {
    this.#answer?.(outcome);
    this.#answer = null;
    this.#tell();
  }

  #tell() {
    for (const listener of this.#listeners) listener();
  }
}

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

  readonly latest = () => this.fix;

  readonly denied = () => this.off === 'denied' || this.off === 'dismissed';

  readonly subscribe = (listener: () => void) => {
    this.#listeners = [...this.#listeners, listener];
    return () => {
      this.#listeners = this.#listeners.filter((other) => other !== listener);
    };
  };

  start() {
    this.#unwatch ??= watchVisibility(this.#sync);
  }

  retry(): Promise<RetryOutcome> {
    if (this.#unwatch === null || this.off === 'unsupported')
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
    if (!api) return;
    if (watching && this.#watchId === null) {
      this.#watchId = api.watchPosition(this.#onPosition, this.#onError, {
        enableHighAccuracy: true,
        maximumAge: 0
      });
    }
    if (!watching && this.#watchId !== null) {
      this.#revision += 1;
      api.clearWatch(this.#watchId);
      this.#watchId = null;
    }
  };

  readonly #onPosition = (position: GeolocationPosition) => {
    this.#revision += 1;
    this.off = null;
    this.fix = {
      lat: position.coords.latitude,
      lon: position.coords.longitude,
      accuracyM: position.coords.accuracy,
      at: position.timestamp
    };
    this.courseDeg = courseOf(position.coords);
    this.#settle('answered');
  };

  readonly #onError = (error: GeolocationPositionError) => {
    const revision = ++this.#revision;
    if (error.code !== PERMISSION_DENIED) {
      this.off = error.code === error.TIMEOUT ? 'timeout' : 'unavailable';
      this.#settle('answered');
      return;
    }
    this.fix = null;
    this.courseDeg = null;
    void settingNow().then((setting) => {
      if (revision !== this.#revision) return;
      this.off = setting === 'prompt' ? 'dismissed' : 'denied';
      this.#settle(setting === 'granted' ? 'needs-fresh-page' : 'answered');
    });
  };

  #settle(outcome: RetryOutcome) {
    this.#answer?.(outcome);
    this.#answer = null;
    this.#tell();
  }

  #tell() {
    for (const listener of this.#listeners) listener();
  }
}

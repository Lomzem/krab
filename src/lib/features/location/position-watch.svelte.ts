import type { Fix, PositionSource } from '#lib/features/trip/index.js';
import { watchVisibility } from '#lib/shared/page-visibility.js';

export type LocationPermission = 'prompt' | 'granted' | 'denied';
export type RetryOutcome = 'answered' | 'needs-fresh-page';

const PERMISSION_DENIED = 1;
const MOVING_MPS = 0.5;

const allowedInSettings = () =>
  navigator.permissions.query({ name: 'geolocation' }).then(
    (status) => status.state === 'granted',
    () => false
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
  permission = $state<LocationPermission>('prompt');
  #watchId: number | null = null;
  #unwatch: (() => void) | null = null;
  #listeners: (() => void)[] = [];
  #answer: ((permission: LocationPermission) => void) | null = null;

  readonly latest = () => this.fix;

  readonly denied = () => this.permission === 'denied';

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
    if (this.#unwatch === null) return Promise.resolve('answered');
    this.#sync(false);
    this.permission = 'prompt';
    this.#tell();
    const answered = new Promise<LocationPermission>((resolve) => {
      this.#answer = resolve;
    });
    this.#sync(true);
    return answered.then(async (permission) =>
      permission === 'denied' && (await allowedInSettings())
        ? 'needs-fresh-page'
        : 'answered'
    );
  }

  stop() {
    this.#unwatch?.();
    this.#unwatch = null;
    this.#sync(false);
  }

  readonly #sync = (watching: boolean) => {
    if (watching && this.#watchId === null) {
      this.#watchId = navigator.geolocation.watchPosition(
        this.#onPosition,
        this.#onError,
        { enableHighAccuracy: true, maximumAge: 0 }
      );
    }
    if (!watching && this.#watchId !== null) {
      navigator.geolocation.clearWatch(this.#watchId);
      this.#watchId = null;
    }
  };

  readonly #onPosition = (position: GeolocationPosition) => {
    this.permission = 'granted';
    this.fix = {
      lat: position.coords.latitude,
      lon: position.coords.longitude,
      accuracyM: position.coords.accuracy,
      at: position.timestamp
    };
    this.courseDeg = courseOf(position.coords);
    this.#settle();
  };

  readonly #onError = (error: GeolocationPositionError) => {
    if (error.code !== PERMISSION_DENIED) return;
    this.permission = 'denied';
    this.#settle();
  };

  #settle() {
    this.#answer?.(this.permission);
    this.#answer = null;
    this.#tell();
  }

  #tell() {
    for (const listener of this.#listeners) listener();
  }
}

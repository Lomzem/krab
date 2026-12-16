import type { Fix, PositionSource } from '#lib/features/trip/index.js';
import { watchVisibility } from '#lib/shared/page-visibility.js';

export type LocationPermission = 'prompt' | 'granted' | 'denied';

const PERMISSION_DENIED = 1;
const MOVING_MPS = 0.5;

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

  retry() {
    if (this.#unwatch === null) return;
    this.#sync(false);
    this.permission = 'prompt';
    this.#tell();
    this.#sync(true);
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
    this.#tell();
  };

  readonly #onError = (error: GeolocationPositionError) => {
    if (error.code !== PERMISSION_DENIED) return;
    this.permission = 'denied';
    this.#tell();
  };

  #tell() {
    for (const listener of this.#listeners) listener();
  }
}

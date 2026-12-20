import { untrack } from 'svelte';
import { watchVisibility } from '#lib/shared/page-visibility.js';
import {
  readBoatTrack,
  updateBoatTrack,
  roughness,
  type BoatTrack,
  type Fix
} from '#lib/features/trip/index.js';

type Scope = Parameters<typeof readBoatTrack>[0];
type Change = Parameters<typeof updateBoatTrack>[1];

export class BoatRecorder {
  track = $state.raw<BoatTrack | null>(null);
  recording = $state(false);
  busy = $state(false);
  issue = $state<string | null>(null);
  #writer = '';
  #gap = true;
  #epoch = 0;
  #scope: Scope | null = null;

  constructor(scope: () => Scope, getFix: () => Fix | null) {
    $effect(() => {
      const next = scope();
      untrack(() => {
        this.#load(next);
      });
      return () => {
        this.#epoch++;
      };
    });
    $effect(() =>
      watchVisibility((visible) => {
        if (!visible) this.#gap = true;
      })
    );
    $effect(() => {
      const fix = getFix();
      if (!this.recording) return;
      if (!fix || roughness(fix)) {
        this.#gap = true;
        return;
      }
      untrack(() => {
        this.#append(fix);
      });
    });
  }

  #load(scope: Scope) {
    const resume =
      this.recording &&
      this.#scope?.tripId === null &&
      this.#scope.identity === scope.identity;
    this.#scope = scope;
    this.track = null;
    this.recording = false;
    this.busy = false;
    this.issue = null;
    if (scope.tripId && !scope.shared)
      void this.#run(scope, { kind: 'adopt' }, resume);
    else void this.#run(scope);
  }

  async #run(scope: Scope, change?: Change, resume = false) {
    this.busy = true;
    const epoch = this.#epoch;
    const pending = change
      ? updateBoatTrack(scope, change)
      : readBoatTrack(scope);
    const next = await pending.catch(() => undefined);
    if (epoch !== this.#epoch) return;
    this.busy = false;
    if (next === undefined) {
      this.recording = false;
      this.issue = 'Track storage unavailable';
      return;
    }
    this.track = next;
    this.issue = null;
    if (!change || change.kind === 'clear') return;
    if (change.kind === 'adopt') {
      this.recording = resume && next?.writer === this.#writer;
      return;
    }
    if (next?.writer !== this.#writer) {
      this.recording = false;
      this.issue = 'Track changed elsewhere';
      return;
    }
    if (change.kind === 'start') this.recording = true;
  }

  #append(fix: Fix) {
    if (!this.#scope || this.busy || document.visibilityState !== 'visible')
      return;
    const last = this.track?.points.at(-1);
    if (last && fix.at - last.at < (this.#gap ? 1 : 10_000)) return;
    void this.#run(this.#scope, {
      kind: 'fix',
      writer: this.#writer,
      fix,
      gap: this.#gap
    });
    this.#gap = false;
  }

  start(fix: Fix | null) {
    if (!this.#scope || !fix || roughness(fix) || this.busy) return;
    this.#writer = crypto.randomUUID();
    this.#gap = (this.track?.points.at(-1)?.at ?? -Infinity) >= fix.at;
    void this.#run(this.#scope, { kind: 'start', writer: this.#writer, fix });
  }

  pause() {
    this.recording = false;
  }
  clear() {
    if (!this.#scope || this.busy) return;
    this.pause();
    void this.#run(this.#scope, { kind: 'clear' });
  }
}

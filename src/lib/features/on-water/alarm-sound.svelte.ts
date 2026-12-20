import { Result } from 'effect';

const REPEAT_MS = 60_000;

export class AlarmSound {
  #context: AudioContext | null = null;
  status = $state<'off' | 'on' | 'paused' | 'unavailable'>('off');

  enable() {
    return this.#start().catch(() => {
      this.#unavailable();
    });
  }

  #unavailable() {
    this.disable();
    this.status = 'unavailable';
  }

  async #start() {
    const context = (this.#context ??= new AudioContext());
    context.onstatechange = () => {
      if (context === this.#context)
        this.status = context.state === 'running' ? 'on' : 'paused';
    };
    await context.resume();
    if (context !== this.#context) return;
    this.status = context.state === 'running' ? 'on' : 'paused';
    this.play();
  }

  disable() {
    const context = this.#context;
    this.#context = null;
    this.status = 'off';
    if (context) void context.close().catch(() => undefined);
  }

  repeatWhileDue() {
    const notify = () => {
      if (document.visibilityState === 'visible') this.play();
    };
    notify();
    document.addEventListener('visibilitychange', notify);
    const timer = setInterval(notify, REPEAT_MS);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', notify);
    };
  }

  play() {
    const context = this.#context;
    if (context?.state !== 'running') return;
    const result = Result.try(() => {
      for (const offset of [0, 0.35]) {
        const start = context.currentTime + offset;
        const tone = context.createOscillator();
        const gain = context.createGain();
        tone.frequency.value = 740;
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.25, start + 0.015);
        gain.gain.linearRampToValueAtTime(0, start + 0.28);
        tone.connect(gain).connect(context.destination);
        tone.start(start);
        tone.stop(start + 0.3);
      }
    });
    if (Result.isFailure(result)) this.#unavailable();
  }
}

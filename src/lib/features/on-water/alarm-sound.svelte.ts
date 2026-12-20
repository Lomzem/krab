import { Result } from 'effect';
export class AlarmSound {
  #context: AudioContext | null = null;
  status = $state<'off' | 'on' | 'unavailable'>('off');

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
        this.status = context.state === 'running' ? 'on' : 'off';
    };
    await context.resume();
    if (context !== this.#context) return;
    this.status = 'on';
    this.play();
  }

  disable() {
    const context = this.#context;
    this.#context = null;
    this.status = 'off';
    if (context) void context.close().catch(() => undefined);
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

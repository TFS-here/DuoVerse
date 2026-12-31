/**
 * Gentle, zero-asset Web Audio API music-box arpeggio for the anniversary intro.
 * Uses pure sine/triangle harmonics with a warm lowpass filter and soft echo delay.
 */

const CHORD_SEQUENCE: readonly (readonly number[])[] = [
  // Fmaj7: F4, A4, C5, E5
  [349.23, 440.0, 523.25, 659.25],
  // Cmaj7: C4, E4, G4, B4
  [261.63, 329.63, 392.0, 493.88],
  // Dm7: D4, F4, A4, C5
  [293.66, 349.23, 440.0, 523.25],
  // Bbmaj7: Bb3, D4, F4, A4
  [233.08, 293.66, 349.23, 440.0],
];

const MELODY_TOP: readonly (readonly number[])[] = [
  [698.46, 659.25], // F5 -> E5
  [587.33, 523.25], // D5 -> C5
  [659.25, 523.25], // E5 -> C5
  [440.0, 523.25], // A4 -> C5
];

export class AnniversaryMusicBox {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private timer: number | null = null;
  private step = 0;
  private muted = false;
  private running = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      this.ctx = new AudioCtor();

      const master = this.ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.22;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 1850;
      filter.Q.value = 0.7;

      const delay = this.ctx.createDelay(0.6);
      delay.delayTime.value = 0.34;
      const feedback = this.ctx.createGain();
      feedback.gain.value = 0.32;
      const wet = this.ctx.createGain();
      wet.gain.value = 0.28;

      filter.connect(master);
      filter.connect(delay);
      delay.connect(feedback);
      feedback.connect(delay);
      delay.connect(wet);
      wet.connect(master);
      master.connect(this.ctx.destination);

      this.masterGain = master;
      // Store input bus on master for note routing.
      (this.masterGain as unknown as { _bus?: AudioNode })._bus = filter;
    }
    return this.ctx;
  }

  private playChime(freq: number, time: number, duration: number, volume: number) {
    const ctx = this.ctx;
    const bus = (this.masterGain as unknown as { _bus?: AudioNode } | null)?._bus;
    if (!ctx || !bus) return;

    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, time);
    overtone.type = "triangle";
    overtone.frequency.setValueAtTime(freq * 2, time);

    const overtoneGain = ctx.createGain();
    overtoneGain.gain.setValueAtTime(volume * 0.14, time);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, time + duration * 0.55);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(volume, time + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(gain);
    overtone.connect(overtoneGain);
    overtoneGain.connect(bus);
    gain.connect(bus);

    osc.start(time);
    overtone.start(time);
    osc.stop(time + duration + 0.05);
    overtone.stop(time + duration + 0.05);
  }

  private scheduleBar() {
    const ctx = this.ctx;
    if (!ctx || !this.running || this.muted || ctx.state !== "running") return;

    const chordIndex = this.step % CHORD_SEQUENCE.length;
    const chord = CHORD_SEQUENCE[chordIndex]!;
    const melody = MELODY_TOP[chordIndex]!;
    const base = ctx.currentTime + 0.04;

    // Warm soft bass root
    this.playChime(chord[0]! / 2, base, 2.7, 0.22);

    // Gentle ascending arpeggio notes
    chord.forEach((freq, i) => {
      this.playChime(freq, base + i * 0.36, 1.9, 0.16);
    });

    // Delicate singing top melody notes
    this.playChime(melody[0]!, base + 0.72, 1.85, 0.12);
    this.playChime(melody[1]!, base + 1.8, 2.1, 0.13);

    this.step++;
  }

  async start(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    this.muted = false;
    this.running = true;

    if (this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(ctx.currentTime);
      this.masterGain.gain.setTargetAtTime(0.22, ctx.currentTime, 0.08);
    }

    try {
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
    } catch {
      return false;
    }

    if (ctx.state !== "running") return false;

    if (this.timer === null) {
      this.scheduleBar();
      this.timer = window.setInterval(() => this.scheduleBar(), 2850);
    }
    return true;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (!this.ctx || !this.masterGain) return;
    this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.22, this.ctx.currentTime, 0.1);
    if (!muted) {
      void this.start();
    }
  }

  dispose() {
    this.running = false;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    if (this.ctx) {
      const ctx = this.ctx;
      if (this.masterGain) {
        try {
          this.masterGain.gain.cancelScheduledValues(ctx.currentTime);
          this.masterGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.06);
        } catch {
          // Ignore teardown errors.
        }
      }
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 200);
      this.ctx = null;
      this.masterGain = null;
    }
  }
}

"use client";

/**
 * Procedural zero-asset Web Audio synthesizer for Fruit Drop 3D.
 * - Unlocks safely on first user gesture
 * - Suspends/resumes cleanly on `visibilitychange` (per `threejs-audio`)
 * - Creates lightweight overlapping voices so rapid taps never silence each other
 */

const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5] as const;

export class FruitDropAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private lastClackMs = 0;
  private onVisibilityChange: (() => void) | null = null;

  constructor() {
    if (typeof document !== "undefined") {
      this.onVisibilityChange = () => {
        if (!this.ctx) return;
        if (document.hidden) {
          void this.ctx.suspend().catch(() => {});
        } else if (!this.muted) {
          void this.ctx.resume().catch(() => {});
        }
      };
      document.addEventListener("visibilitychange", this.onVisibilityChange);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      this.ctx = new AudioCtor();
      // 0.35s reusable white-noise buffer for whoosh, twig snap, and ice shatter
      const len = Math.floor(this.ctx.sampleRate * 0.35);
      const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i += 1) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buffer;
    }
    if (this.ctx.state === "suspended" && !this.muted) {
      void this.ctx.resume().catch(() => {});
    }
  }

  private getReadyContext(): AudioContext | null {
    if (this.muted || !this.ctx || this.ctx.state !== "running") return null;
    return this.ctx;
  }

  /** Crisp hand/tongs swoop + poke membrane pop. */
  playFlick(skin: "glove" | "tongs"): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Short band-passed whoosh or metallic click
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = skin === "tongs" ? "highpass" : "bandpass";
      filter.frequency.setValueAtTime(skin === "tongs" ? 2100 : 620, now);
      filter.frequency.exponentialRampToValueAtTime(skin === "tongs" ? 4200 : 1450, now + 0.08);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(skin === "tongs" ? 0.06 : 0.045, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      src.connect(filter).connect(gain).connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.1);
    }

    // 2. Soft organic poke thwack
    const osc = ctx.createOscillator();
    osc.type = skin === "tongs" ? "triangle" : "sine";
    osc.frequency.setValueAtTime(skin === "tongs" ? 440 : 280, now + 0.02);
    osc.frequency.exponentialRampToValueAtTime(skin === "tongs" ? 190 : 110, now + 0.1);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now + 0.02);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + 0.02);
    osc.stop(now + 0.12);
  }

  /** Velocity-throttled wooden/glass ramp clack. */
  playClack(speed: number): void {
    const nowMs = performance.now();
    if (nowMs - this.lastClackMs < 65 || speed < 1.3) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;
    this.lastClackMs = nowMs;

    const now = ctx.currentTime;
    const vol = Math.min(0.09, Math.max(0.015, speed * 0.014));
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    const pitch = 210 + Math.min(180, speed * 22) + Math.random() * 45;
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.48, now + 0.045);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  /** Ice cube shatter burst. */
  playIceShatter(): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.value = 3100;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      src.connect(filter).connect(gain).connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.19);
    }
    [2200, 3150, 3920].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.018);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.85, now + 0.12 + idx * 0.02);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.04, now + idx * 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16 + idx * 0.02);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + idx * 0.018);
      osc.stop(now + 0.18 + idx * 0.02);
    });
  }

  /** Rising pentatonic harmonic pop when two matching fruits vanish. */
  playMatch(combo: number): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const baseIdx = Math.min(PENTATONIC_HZ.length - 2, Math.max(0, combo - 1));
    const freqs = [PENTATONIC_HZ[baseIdx]!, PENTATONIC_HZ[baseIdx + 1]!];

    freqs.forEach((freq, idx) => {
      const start = now + idx * 0.055;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.16, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.32);
    });
  }

  playLevelClear(): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      const start = now + idx * 0.075;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, start);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.13, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.48);
    });
  }

  playFail(): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [330, 261.63, 196].forEach((freq, idx) => {
      const start = now + idx * 0.11;
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 900;
      osc.frequency.setValueAtTime(freq, start);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.07, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
      osc.connect(filter).connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  playOverflowTick(): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  dispose(): void {
    if (this.onVisibilityChange && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
      this.onVisibilityChange = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.noiseBuffer = null;
    }
  }
}

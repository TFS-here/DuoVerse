"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Volume2 } from "lucide-react";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { SettingsShell } from "@/features/settings/components/settings-shell";
import { isMockMode } from "@/lib/env";
import { useSettingsStore } from "@/stores/use-settings-store";
import { useUiPrefsStore } from "@/stores/use-ui-prefs-store";
import { cn } from "@/lib/utils/cn";

const MOCK_INPUT_DEVICES = [
  { id: "default-mic", label: "System default microphone (UI stub)" },
  { id: "headset-mic", label: "USB headset microphone (UI stub)" },
] as const;

const MOCK_OUTPUT_DEVICES = [
  { id: "default-speaker", label: "System default speaker (UI stub)" },
  { id: "headphones", label: "Stereo headphones (UI stub)" },
] as const;

const METER_BARS = [24, 48, 72, 56, 86, 64, 40, 28];

interface DeviceOption {
  id: string;
  label: string;
}

export function AudioSettingsView() {
  const selectedInputDevice = useSettingsStore((s) => s.selectedInputDevice);
  const selectedOutputDevice = useSettingsStore((s) => s.selectedOutputDevice);
  const gameVolume = useSettingsStore((s) => s.gameVolume);
  const setSelectedInputDevice = useSettingsStore((s) => s.setSelectedInputDevice);
  const setSelectedOutputDevice = useSettingsStore((s) => s.setSelectedOutputDevice);
  const setGameVolume = useSettingsStore((s) => s.setGameVolume);
  const reduceMotion = useUiPrefsStore((s) => s.reduceMotion);

  const [micTesting, setMicTesting] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [meterTick, setMeterTick] = useState(0);
  const [liveLevels, setLiveLevels] = useState<number[]>(() => METER_BARS.map(() => 12));
  const [inputDevices, setInputDevices] = useState<DeviceOption[]>([
    { id: "default-mic", label: "System default microphone" },
  ]);
  const [outputDevices, setOutputDevices] = useState<DeviceOption[]>([
    { id: "default-speaker", label: "System default speaker" },
  ]);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  const refreshDevices = useCallback(async () => {
    if (isMockMode || typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      return;
    }
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list
        .filter((d) => d.kind === "audioinput")
        .map((d, idx) => ({
          id: d.deviceId || `mic-${idx}`,
          label: d.label || `Microphone ${idx + 1}`,
        }));
      const outputs = list
        .filter((d) => d.kind === "audiooutput")
        .map((d, idx) => ({
          id: d.deviceId || `spk-${idx}`,
          label: d.label || `Speaker ${idx + 1}`,
        }));
      if (inputs.length > 0) setInputDevices(inputs);
      if (outputs.length > 0) setOutputDevices(outputs);
    } catch {
      // Browser denied device enumeration; keep safe defaults.
    }
  }, []);

  const stopLiveMicTest = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setLiveLevels(METER_BARS.map(() => 12));
    setMicTesting(false);
  }, []);

  // Safe device enumeration only (zero getUserMedia() on mount).
  useEffect(() => {
    if (isMockMode) return;
    const id = window.setTimeout(() => {
      void refreshDevices();
    }, 0);
    return () => window.clearTimeout(id);
  }, [refreshDevices]);

  // Cleanup any live microphone capture on unmount.
  useEffect(() => () => stopLiveMicTest(), [stopLiveMicTest]);

  // Mock-only animated preview meter.
  useEffect(() => {
    if (!isMockMode || !micTesting || reduceMotion === "on") return;
    const id = window.setInterval(() => {
      setMeterTick((t) => (t + 1) % METER_BARS.length);
    }, 320);
    return () => window.clearInterval(id);
  }, [micTesting, reduceMotion]);

  const handleToggleMicTest = async () => {
    setMicError(null);
    if (micTesting) {
      stopLiveMicTest();
      return;
    }

    if (isMockMode) {
      setMicTesting(true);
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicError("This browser does not support microphone testing.");
      return;
    }

    try {
      const audioConstraint: MediaTrackConstraints | boolean =
        selectedInputDevice && selectedInputDevice !== "default-mic"
          ? { deviceId: { ideal: selectedInputDevice } }
          : true;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint });
      streamRef.current = stream;
      void refreshDevices();

      const AudioCtx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        setMicTesting(true);
        return;
      }

      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const sample = () => {
        if (!streamRef.current) return;
        analyser.getByteFrequencyData(data);
        const nextBars = METER_BARS.map((_, idx) => {
          const val = data[idx * 2] ?? 0;
          return Math.max(12, Math.min(100, Math.round((val / 255) * 100)));
        });
        setLiveLevels(nextBars);
        rafRef.current = window.requestAnimationFrame(sample);
      };

      setMicTesting(true);
      rafRef.current = window.requestAnimationFrame(sample);
    } catch (err) {
      stopLiveMicTest();
      const name =
        err && typeof err === "object" && "name" in err && typeof err.name === "string"
          ? err.name
          : "";
      setMicError(
        name === "NotAllowedError" || name === "PermissionDeniedError"
          ? "Microphone permission was denied. Allow mic access in your browser settings to test."
          : name === "NotFoundError"
            ? "No microphone was found on this device."
            : "Couldn't start microphone test.",
      );
    }
  };

  const inputs = isMockMode ? MOCK_INPUT_DEVICES : inputDevices;
  const outputs = isMockMode ? MOCK_OUTPUT_DEVICES : outputDevices;

  return (
    <SettingsShell>
      {isMockMode && (
        <MockNotice message="Audio & microphone UI stubs only — LiveKit voice is not connected yet, and this page never requests microphone access or plays audio automatically." />
      )}

      {/* Devices */}
      <section
        aria-labelledby="audio-devices-heading"
        className="space-y-5 rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader
          id="audio-devices-heading"
          title={isMockMode ? "Voice devices (stubs)" : "Voice devices"}
        />

        <div className="max-w-[440px] space-y-1.5">
          <label
            htmlFor="audio-input-select"
            className="block text-sm font-semibold text-text-primary"
          >
            Microphone input
          </label>
          <select
            id="audio-input-select"
            value={selectedInputDevice}
            onChange={(e) => setSelectedInputDevice(e.target.value)}
            className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-border-strong bg-bg-raised px-3.5 text-sm text-text-primary focus:border-info"
          >
            {inputs.map((device) => (
              <option key={device.id} value={device.id}>
                {device.label}
              </option>
            ))}
          </select>
        </div>

        <div className="max-w-[440px] space-y-1.5">
          <label
            htmlFor="audio-output-select"
            className="block text-sm font-semibold text-text-primary"
          >
            Speaker output
          </label>
          <select
            id="audio-output-select"
            value={selectedOutputDevice}
            onChange={(e) => setSelectedOutputDevice(e.target.value)}
            className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-border-strong bg-bg-raised px-3.5 text-sm text-text-primary focus:border-info"
          >
            {outputs.map((device) => (
              <option key={device.id} value={device.id}>
                {device.label}
              </option>
            ))}
          </select>
          {!isMockMode && (
            <p className="text-xs text-text-muted">
              Device preferences apply locally in this browser.
            </p>
          )}
        </div>
      </section>

      {/* Microphone test (explicit user action only; zero getUserMedia on load) */}
      <section
        aria-labelledby="audio-mic-test-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader
          id="audio-mic-test-heading"
          title={isMockMode ? "Microphone test (UI stub)" : "Microphone test"}
        />
        <p className="max-w-[60ch] text-sm leading-6 text-text-secondary">
          {isMockMode
            ? "In production, browser microphone permission is requested only after you explicitly click Start mic test or join voice chat. In this milestone, the test runs as a local visual stub with zero audio capture."
            : "Browser microphone permission is requested only when you click Start mic test. Audio stays strictly on your device and is never recorded or uploaded."}
        </p>

        <div className="mt-4 rounded-[var(--radius-md)] border border-border-subtle bg-bg-raised p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div
                className={cn(
                  "grid h-10 w-10 place-items-center rounded-full",
                  micTesting ? "bg-info text-text-on-accent" : "bg-bg-overlay text-text-secondary",
                )}
              >
                {micTesting ? (
                  <Mic className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <MicOff className="h-5 w-5" aria-hidden="true" />
                )}
              </div>
              <div>
                <p className="text-sm font-semibold text-text-primary" role="status">
                  {micTesting
                    ? isMockMode
                      ? "Simulated mic test active (no real audio captured)"
                      : "Live microphone test active — speak to check levels"
                    : "Microphone test idle"}
                </p>
                <p className="text-xs text-text-muted">
                  {micTesting && !isMockMode
                    ? "Click Stop mic test to release your microphone."
                    : "Browser microphone permission was not requested."}
                </p>
              </div>
            </div>

            <Button
              variant={micTesting ? "secondary" : "primary"}
              onClick={() => void handleToggleMicTest()}
            >
              {micTesting ? "Stop mic test" : "Start mic test"}
            </Button>
          </div>

          {micError && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {micError}
            </p>
          )}

          <div
            aria-hidden="true"
            className="mt-4 flex h-12 items-end gap-1.5 rounded-[var(--radius-sm)] bg-bg-base px-3 py-2"
          >
            {METER_BARS.map((baseHeight, idx) => {
              const height = !micTesting
                ? 12
                : isMockMode
                  ? reduceMotion === "on"
                    ? Math.round(baseHeight * 0.65)
                    : METER_BARS[(idx + meterTick) % METER_BARS.length]
                  : (liveLevels[idx] ?? 12);
              return (
                <span
                  key={idx}
                  className={cn(
                    "flex-1 rounded-full transition-[height,background-color] duration-200 motion-reduce:transition-none",
                    micTesting ? "bg-info" : "bg-border-strong",
                  )}
                  style={{ height: `${height}%` }}
                />
              );
            })}
          </div>
        </div>
      </section>

      {/* Game volume slider */}
      <section
        aria-labelledby="audio-volume-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader
          id="audio-volume-heading"
          title={isMockMode ? "Game volume (UI stub)" : "Game volume"}
        />
        <div className="max-w-[440px] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="game-volume-range"
              className="flex items-center gap-2 text-sm font-semibold text-text-primary"
            >
              <Volume2 className="h-4 w-4 text-text-secondary" aria-hidden="true" />
              <span>Effects &amp; match alerts</span>
            </label>
            <span className="dv-mono text-sm font-semibold text-text-primary">
              {gameVolume}%
            </span>
          </div>
          <input
            id="game-volume-range"
            type="range"
            min={0}
            max={100}
            step={5}
            value={gameVolume}
            onChange={(e) => setGameVolume(Number(e.target.value))}
            className="h-11 w-full cursor-pointer accent-[var(--primary)]"
          />
          <p className="text-xs text-text-muted">
            {isMockMode
              ? "UI stub only — no sound files are loaded or played in Milestone 6."
              : "Saved locally in this browser for future match sound effects."}
          </p>
        </div>
      </section>
    </SettingsShell>
  );
}

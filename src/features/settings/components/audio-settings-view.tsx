"use client";

import { useEffect, useState } from "react";
import { Mic, MicOff, Volume2 } from "lucide-react";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { SettingsShell } from "@/features/settings/components/settings-shell";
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

export function AudioSettingsView() {
  const selectedInputDevice = useSettingsStore((s) => s.selectedInputDevice);
  const selectedOutputDevice = useSettingsStore((s) => s.selectedOutputDevice);
  const gameVolume = useSettingsStore((s) => s.gameVolume);
  const setSelectedInputDevice = useSettingsStore((s) => s.setSelectedInputDevice);
  const setSelectedOutputDevice = useSettingsStore((s) => s.setSelectedOutputDevice);
  const setGameVolume = useSettingsStore((s) => s.setGameVolume);
  const reduceMotion = useUiPrefsStore((s) => s.reduceMotion);

  // Explicit opt-in UI stub ONLY — never calls navigator.mediaDevices.getUserMedia().
  const [micTesting, setMicTesting] = useState(false);
  const [meterTick, setMeterTick] = useState(0);

  useEffect(() => {
    if (!micTesting || reduceMotion === "on") return;
    const id = setInterval(() => {
      setMeterTick((t) => (t + 1) % METER_BARS.length);
    }, 320);
    return () => clearInterval(id);
  }, [micTesting, reduceMotion]);

  return (
    <SettingsShell>
      <MockNotice message="Audio & microphone UI stubs only — LiveKit voice is not connected yet, and this page never requests microphone access or plays audio automatically." />

      {/* Devices */}
      <section
        aria-labelledby="audio-devices-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6 space-y-5"
      >
        <SectionHeader id="audio-devices-heading" title="Voice devices (stubs)" />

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
            {MOCK_INPUT_DEVICES.map((device) => (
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
            {MOCK_OUTPUT_DEVICES.map((device) => (
              <option key={device.id} value={device.id}>
                {device.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Microphone test UI stub (explicit user action only; zero getUserMedia) */}
      <section
        aria-labelledby="audio-mic-test-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader id="audio-mic-test-heading" title="Microphone test (UI stub)" />
        <p className="max-w-[60ch] text-sm leading-6 text-text-secondary">
          In production, browser microphone permission is requested only after you explicitly click
          Start mic test or join voice chat. In this milestone, the test runs as a local visual stub
          with zero audio capture.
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
                    ? "Simulated mic test active (no real audio captured)"
                    : "Microphone test idle"}
                </p>
                <p className="text-xs text-text-muted">
                  Browser microphone permission was not requested.
                </p>
              </div>
            </div>

            <Button
              variant={micTesting ? "secondary" : "primary"}
              onClick={() => setMicTesting((prev) => !prev)}
            >
              {micTesting ? "Stop mic test" : "Start mic test"}
            </Button>
          </div>

          <div
            aria-hidden="true"
            className="mt-4 flex h-12 items-end gap-1.5 rounded-[var(--radius-sm)] bg-bg-base px-3 py-2"
          >
            {METER_BARS.map((baseHeight, idx) => {
              const height = micTesting
                ? reduceMotion === "on"
                  ? Math.round(baseHeight * 0.65)
                  : METER_BARS[(idx + meterTick) % METER_BARS.length]
                : 12;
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

      {/* Game volume slider stub */}
      <section
        aria-labelledby="audio-volume-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader id="audio-volume-heading" title="Game volume (UI stub)" />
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
            UI stub only — no sound files are loaded or played in Milestone 6.
          </p>
        </div>
      </section>
    </SettingsShell>
  );
}

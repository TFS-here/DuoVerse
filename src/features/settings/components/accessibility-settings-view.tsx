"use client";

import { SectionHeader } from "@/components/shared/section-header";
import { SwitchRow } from "@/components/ui/switch";
import { SettingsShell } from "@/features/settings/components/settings-shell";
import {
  useUiPrefsStore,
  type ReduceMotionPreference,
} from "@/stores/use-ui-prefs-store";
import { useToastStore } from "@/stores/use-toast-store";
import { cn } from "@/lib/utils/cn";

const MOTION_OPTIONS: {
  value: ReduceMotionPreference;
  label: string;
  description: string;
}[] = [
  {
    value: "system",
    label: "Follow system",
    description: "Match your device's reduced-motion accessibility preference.",
  },
  {
    value: "on",
    label: "Reduce motion on",
    description: "Minimize transitions, disc drops, card flips, and meter animation.",
  },
  {
    value: "off",
    label: "Reduce motion off",
    description: "Keep full interface transitions enabled in this session.",
  },
];

export function AccessibilitySettingsView() {
  const reduceMotion = useUiPrefsStore((s) => s.reduceMotion);
  const singleKeyShortcuts = useUiPrefsStore((s) => s.singleKeyShortcuts);
  const setReduceMotion = useUiPrefsStore((s) => s.setReduceMotion);
  const setSingleKeyShortcuts = useUiPrefsStore((s) => s.setSingleKeyShortcuts);
  const pushToast = useToastStore((s) => s.push);

  return (
    <SettingsShell>
      <section
        aria-labelledby="a11y-motion-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <SectionHeader id="a11y-motion-heading" title="Motion" className="mb-0" />
          <span className="dv-mono rounded-full border border-border-strong bg-bg-raised px-2.5 py-0.5 text-xs font-medium text-text-secondary">
            Active: {reduceMotion}
          </span>
        </div>
        <p className="mb-4 text-sm text-text-secondary">
          Live-wired to Framer Motion and CSS motion rules across DuoVerse for this session.
        </p>

        <div
          role="radiogroup"
          aria-labelledby="a11y-motion-heading"
          className="grid gap-2.5 sm:grid-cols-3"
        >
          {MOTION_OPTIONS.map((option) => {
            const selected = reduceMotion === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  setReduceMotion(option.value);
                  pushToast(`Reduce motion set to ${option.label}`, "success");
                }}
                className={cn(
                  "min-h-[84px] rounded-[var(--radius-md)] border p-4 text-left transition-colors motion-reduce:transition-none",
                  selected
                    ? "border-primary bg-bg-raised shadow-[inset_0_0_0_1px_var(--primary)]"
                    : "border-border-strong bg-transparent hover:bg-bg-raised",
                )}
              >
                <b className="block text-sm font-bold text-text-primary">{option.label}</b>
                <span className="mt-1 block text-xs leading-5 text-text-muted">
                  {option.description}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section
        aria-labelledby="a11y-keyboard-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader id="a11y-keyboard-heading" title="Keyboard & controls" />
        <SwitchRow
          title="Single-key shortcuts"
          description="Allow M (mute), D (deafen) outside text inputs. Escape always closes dialogs and menus."
          badge="Live"
          checked={singleKeyShortcuts}
          onCheckedChange={(val) => {
            setSingleKeyShortcuts(val);
            pushToast(
              val ? "Single-key shortcuts enabled" : "Single-key shortcuts turned off",
              "success",
            );
          }}
        />
      </section>

      <section
        aria-labelledby="a11y-standards-heading"
        className="rounded-[var(--radius-lg)] border border-border-subtle bg-bg-raised p-5"
      >
        <h2 id="a11y-standards-heading" className="text-sm font-bold text-text-primary">
          Built-in accessibility defaults
        </h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-5 text-text-secondary">
          <li>Dark theme palette calibrated for WCAG AA contrast with dark text on accent fills.</li>
          <li>Solid cyan keyboard focus rings visible across every interactive control.</li>
          <li>Unicode and Bangla text rendered with Noto Sans Bengali font fallback.</li>
          <li>Minimum 44×44px touch targets on mobile navigation and settings controls.</li>
        </ul>
      </section>
    </SettingsShell>
  );
}

"use client";

import { Lock } from "lucide-react";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { SwitchRow } from "@/components/ui/switch";
import { SettingsShell } from "@/features/settings/components/settings-shell";
import { useSettingsStore } from "@/stores/use-settings-store";
import { useUiPrefsStore } from "@/stores/use-ui-prefs-store";
import { useToastStore } from "@/stores/use-toast-store";

export function NotificationsSettingsView() {
  const notifyRequests = useSettingsStore((s) => s.notifyRequests);
  const notifyInvites = useSettingsStore((s) => s.notifyInvites);
  const notifyMessages = useSettingsStore((s) => s.notifyMessages);
  const notifyAnnouncements = useSettingsStore((s) => s.notifyAnnouncements);
  const setNotifyRequests = useSettingsStore((s) => s.setNotifyRequests);
  const setNotifyInvites = useSettingsStore((s) => s.setNotifyInvites);
  const setNotifyMessages = useSettingsStore((s) => s.setNotifyMessages);
  const setNotifyAnnouncements = useSettingsStore((s) => s.setNotifyAnnouncements);

  const soundEffectsStub = useUiPrefsStore((s) => s.soundEffectsStub);
  const setSoundEffectsStub = useUiPrefsStore((s) => s.setSoundEffectsStub);

  const pushToast = useToastStore((s) => s.push);

  const notifySaved = (label: string) => {
    pushToast(`${label} updated (UI-only preview)`, "success");
  };

  return (
    <SettingsShell>
      <MockNotice message="UI-only notification preferences — push delivery is not connected yet, and 30-day notification retention is a future backend policy." />

      <section
        aria-labelledby="notif-types-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader id="notif-types-heading" title="Alert categories" />
        <div className="divide-y divide-border-subtle">
          <SwitchRow
            title="Friend & Duo requests"
            description="Show incoming friend and Duo partner requests."
            checked={notifyRequests}
            onCheckedChange={(val) => {
              setNotifyRequests(val);
              notifySaved("Request alerts");
            }}
          />

          <SwitchRow
            title="Game invitations"
            description="Show room invites and rematch banners from friends."
            checked={notifyInvites}
            onCheckedChange={(val) => {
              setNotifyInvites(val);
              notifySaved("Game invite alerts");
            }}
          />

          <SwitchRow
            title="Direct messages"
            description="Alert when you receive a new 1:1 message (chat ships in Milestone 8)."
            checked={notifyMessages}
            onCheckedChange={(val) => {
              setNotifyMessages(val);
              notifySaved("Message alerts");
            }}
          />

          <SwitchRow
            title="Platform announcements"
            description="Release notes, maintenance windows, and new game updates."
            checked={notifyAnnouncements}
            onCheckedChange={(val) => {
              setNotifyAnnouncements(val);
              notifySaved("Announcement alerts");
            }}
          />

          <SwitchRow
            title="Sound effects"
            description="Play subtle chime feedback for invites and turns (no sound files are played yet)."
            badge="UI stub"
            checked={soundEffectsStub}
            onCheckedChange={(val) => {
              setSoundEffectsStub(val);
              pushToast("Sound effects preference toggled (UI stub — no audio played)", "info");
            }}
          />
        </div>
      </section>

      {/* Locked-ON safety / moderation notices */}
      <section
        aria-labelledby="notif-locked-heading"
        className="rounded-[var(--radius-lg)] border border-border-subtle bg-bg-raised p-5"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="notif-locked-heading" className="text-sm font-bold text-text-primary">
                Moderation &amp; account safety notices
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-bg-surface px-2 py-0.5 text-xs font-semibold text-text-secondary">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Always on
              </span>
            </div>
            <p className="text-xs leading-5 text-text-muted">
              Important security alerts, suspension decisions, and report updates cannot be muted.
            </p>
          </div>
        </div>
      </section>
    </SettingsShell>
  );
}

"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { SwitchRow } from "@/components/ui/switch";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { SettingsShell } from "@/features/settings/components/settings-shell";
import {
  useSettingsQuery,
  useUpdateSettingsMutation,
} from "@/features/social/hooks/use-social-queries";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { useSettingsStore } from "@/stores/use-settings-store";
import { useUiPrefsStore } from "@/stores/use-ui-prefs-store";
import { useToastStore } from "@/stores/use-toast-store";

export function NotificationsSettingsView() {
  const authQuery = useAuthSession();
  const liveSettingsQuery = useSettingsQuery();
  const updateSettingsMut = useUpdateSettingsMutation();

  const mockRequests = useSettingsStore((s) => s.notifyRequests);
  const mockInvites = useSettingsStore((s) => s.notifyInvites);
  const mockMessages = useSettingsStore((s) => s.notifyMessages);
  const mockAnnouncements = useSettingsStore((s) => s.notifyAnnouncements);
  const setNotifyRequests = useSettingsStore((s) => s.setNotifyRequests);
  const setNotifyInvites = useSettingsStore((s) => s.setNotifyInvites);
  const setNotifyMessages = useSettingsStore((s) => s.setNotifyMessages);
  const setNotifyAnnouncements = useSettingsStore((s) => s.setNotifyAnnouncements);

  const soundEffectsStub = useUiPrefsStore((s) => s.soundEffectsStub);
  const setSoundEffectsStub = useUiPrefsStore((s) => s.setSoundEffectsStub);

  const pushToast = useToastStore((s) => s.push);

  const notifyRequests = isMockMode
    ? mockRequests
    : (liveSettingsQuery.data?.notifyRequests ?? true);
  const notifyInvites = isMockMode
    ? mockInvites
    : (liveSettingsQuery.data?.notifyInvites ?? true);
  const notifyMessages = isMockMode
    ? mockMessages
    : (liveSettingsQuery.data?.notifyMessages ?? true);
  const notifyAnnouncements = isMockMode
    ? mockAnnouncements
    : (liveSettingsQuery.data?.notifyAnnouncements ?? true);

  const saveLivePatch = async (
    label: string,
    patch: {
      notifyRequests?: boolean;
      notifyInvites?: boolean;
      notifyMessages?: boolean;
      notifyAnnouncements?: boolean;
    },
  ) => {
    try {
      await updateSettingsMut.mutateAsync(patch);
      pushToast(`${label} saved`, "success");
    } catch (err) {
      pushToast(
        err instanceof DuoVerseApiError ? err.message : `Could not save ${label}.`,
        "error",
      );
    }
  };

  if (!isMockMode && !authQuery.isLoading && !authQuery.data?.user) {
    return (
      <SettingsShell>
        <EmptyState
          message="Sign in to manage notification settings."
          action={
            <Button asChild>
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
          }
        />
      </SettingsShell>
    );
  }

  return (
    <SettingsShell>
      {isMockMode && (
        <MockNotice message="UI-only notification preferences — push delivery is not connected yet, and 30-day notification retention is a future backend policy." />
      )}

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
              if (isMockMode) {
                setNotifyRequests(val);
                pushToast("Request alerts updated (UI-only preview)", "success");
              } else {
                void saveLivePatch("Request alerts", { notifyRequests: val });
              }
            }}
          />

          <SwitchRow
            title="Game invitations"
            description="Show room invites and rematch banners from friends."
            checked={notifyInvites}
            onCheckedChange={(val) => {
              if (isMockMode) {
                setNotifyInvites(val);
                pushToast("Game invite alerts updated (UI-only preview)", "success");
              } else {
                void saveLivePatch("Game invite alerts", { notifyInvites: val });
              }
            }}
          />

          <SwitchRow
            title="Direct messages"
            description="Alert when you receive a new 1:1 message."
            checked={notifyMessages}
            onCheckedChange={(val) => {
              if (isMockMode) {
                setNotifyMessages(val);
                pushToast("Message alerts updated (UI-only preview)", "success");
              } else {
                void saveLivePatch("Message alerts", { notifyMessages: val });
              }
            }}
          />

          <SwitchRow
            title="Platform announcements"
            description="Release notes, maintenance windows, and new game updates."
            checked={notifyAnnouncements}
            onCheckedChange={(val) => {
              if (isMockMode) {
                setNotifyAnnouncements(val);
                pushToast("Announcement alerts updated (UI-only preview)", "success");
              } else {
                void saveLivePatch("Announcement alerts", { notifyAnnouncements: val });
              }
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

"use client";

import Link from "next/link";
import { ShieldCheck } from "lucide-react";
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
import {
  useSettingsStore,
  type FriendRequestPolicy,
} from "@/stores/use-settings-store";
import { useToastStore } from "@/stores/use-toast-store";
import { cn } from "@/lib/utils/cn";

export function PrivacySettingsView() {
  const authQuery = useAuthSession();
  const liveSettingsQuery = useSettingsQuery();
  const updateSettingsMut = useUpdateSettingsMutation();

  const mockFindable = useSettingsStore((s) => s.findableByNickname);
  const mockPolicy = useSettingsStore((s) => s.friendRequestPolicy);
  const mockOnline = useSettingsStore((s) => s.showOnlineStatus);
  const mockReadReceipts = useSettingsStore((s) => s.readReceipts);

  const setFindableByNickname = useSettingsStore((s) => s.setFindableByNickname);
  const setFriendRequestPolicy = useSettingsStore((s) => s.setFriendRequestPolicy);
  const setShowOnlineStatus = useSettingsStore((s) => s.setShowOnlineStatus);
  const setReadReceipts = useSettingsStore((s) => s.setReadReceipts);

  const pushToast = useToastStore((s) => s.push);

  const findableByNickname = isMockMode
    ? mockFindable
    : (liveSettingsQuery.data?.findableByNickname ?? true);
  const friendRequestPolicy: FriendRequestPolicy = isMockMode
    ? mockPolicy
    : (liveSettingsQuery.data?.friendRequestPolicy ?? "everyone");
  const showOnlineStatus = isMockMode
    ? mockOnline
    : (liveSettingsQuery.data?.showOnlineStatus ?? true);
  const readReceipts = isMockMode
    ? mockReadReceipts
    : (liveSettingsQuery.data?.readReceipts ?? true);

  const saveLivePatch = async (
    label: string,
    patch: {
      findableByNickname?: boolean;
      friendRequestPolicy?: FriendRequestPolicy;
      showOnlineStatus?: boolean;
      readReceipts?: boolean;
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

  const policies: { value: FriendRequestPolicy; label: string; description: string }[] = [
    {
      value: "everyone",
      label: "Everyone",
      description: "Anyone with your player ID or nickname can send a request.",
    },
    {
      value: "no_one",
      label: "No one",
      description: "Incoming friend requests are paused until you re-enable them.",
    },
  ];

  if (!isMockMode && !authQuery.isLoading && !authQuery.data?.user) {
    return (
      <SettingsShell>
        <EmptyState
          message="Sign in to manage your privacy settings."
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
        <MockNotice message="UI-only privacy preview — toggles apply to ephemeral local state only. Real player discovery, online presence filtering, and read-receipt enforcement must be enforced server-side." />
      )}

      <section
        aria-labelledby="privacy-discovery-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader id="privacy-discovery-heading" title="Discovery & visibility" />

        <div className="divide-y divide-border-subtle">
          <SwitchRow
            title="Findable by nickname"
            description="Let other players search for you by nickname in Find Friends. Your exact player ID can still be shared directly."
            badge={isMockMode ? "Preview" : undefined}
            checked={findableByNickname}
            onCheckedChange={(val) => {
              if (isMockMode) {
                setFindableByNickname(val);
                pushToast("Nickname discovery updated (UI-only preview)", "success");
              } else {
                void saveLivePatch("Nickname discovery", { findableByNickname: val });
              }
            }}
          />

          <SwitchRow
            title="Show online status"
            description="Display when you are online, in a party, or playing a match to friends."
            badge={isMockMode ? "Preview" : undefined}
            checked={showOnlineStatus}
            onCheckedChange={(val) => {
              if (isMockMode) {
                setShowOnlineStatus(val);
                pushToast("Online status updated (UI-only preview)", "success");
              } else {
                void saveLivePatch("Online status", { showOnlineStatus: val });
              }
            }}
          />

          <SwitchRow
            title="Read receipts"
            description="Let friends see when you have read their 1:1 messages (mutual privacy applies)."
            badge={isMockMode ? "Preview" : undefined}
            checked={readReceipts}
            onCheckedChange={(val) => {
              if (isMockMode) {
                setReadReceipts(val);
                pushToast("Read receipts updated (UI-only preview)", "success");
              } else {
                void saveLivePatch("Read receipts", { readReceipts: val });
              }
            }}
          />
        </div>
      </section>

      <section
        aria-labelledby="privacy-requests-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader id="privacy-requests-heading" title="Who can send friend requests" />
        <div role="radiogroup" aria-labelledby="privacy-requests-heading" className="grid gap-2.5 sm:grid-cols-2">
          {policies.map((option) => {
            const selected = friendRequestPolicy === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  if (isMockMode) {
                    setFriendRequestPolicy(option.value);
                    pushToast("Friend request policy updated (UI-only preview)", "success");
                  } else {
                    void saveLivePatch("Friend request policy", { friendRequestPolicy: option.value });
                  }
                }}
                className={cn(
                  "min-h-[64px] rounded-[var(--radius-md)] border p-4 text-left transition-colors motion-reduce:transition-none",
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
        aria-labelledby="privacy-enforced-heading"
        className="rounded-[var(--radius-lg)] border border-border-subtle bg-bg-raised p-5"
      >
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-info" aria-hidden="true" />
          <div className="space-y-1.5">
            <h2 id="privacy-enforced-heading" className="text-sm font-bold text-text-primary">
              Always server-enforced in production
            </h2>
            <p className="text-xs leading-5 text-text-secondary">
              Player bios and match statistics are restricted to accepted friends and your Duo,
              blocked players receive a generic &ldquo;Player not found&rdquo; response, and report
              identities remain confidential. None of these security guarantees rely solely on
              client-side toggles.
            </p>
          </div>
        </div>
      </section>
    </SettingsShell>
  );
}

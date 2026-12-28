"use client";

import Link from "next/link";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { SettingsShell } from "@/features/settings/components/settings-shell";
import { ROUTES } from "@/lib/constants/routes";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";

export function BlockedSettingsView() {
  const directory = useSocialStore((s) => s.directory);
  const relationships = useSocialStore((s) => s.relationships);
  const unblock = useSocialStore((s) => s.unblock);
  const pushToast = useToastStore((s) => s.push);

  const blockedProfiles = Object.values(directory).filter(
    (p) => !p.blockedMe && relationships[p.uid] === "blocked",
  );

  return (
    <SettingsShell>
      <MockNotice message="Client-side mock block list — unblocking here updates the local social preview immediately. Real block enforcement requires the backend service." />

      <section
        aria-labelledby="settings-blocked-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader
          id="settings-blocked-heading"
          title={`Blocked players (${blockedProfiles.length})`}
        />

        {blockedProfiles.length === 0 ? (
          <EmptyState
            message="You haven't blocked anyone. Players you block from Friends or their profile will appear here."
            action={
              <Button asChild variant="secondary">
                <Link href={ROUTES.friends}>Go to Friends</Link>
              </Button>
            }
          />
        ) : (
          <div className="divide-y divide-border-subtle">
            {blockedProfiles.map((person) => (
              <div
                key={person.uid}
                className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
              >
                <div className="flex items-center gap-3">
                  <Avatar
                    avatar={person.avatar}
                    label={person.nickname}
                    size={40}
                    presence="offline"
                  />
                  <div>
                    <b className="block text-sm font-bold text-text-primary">{person.nickname}</b>
                    <span className="dv-mono block text-xs text-text-muted">{person.uid}</span>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const res = unblock(person.uid);
                    if (res.ok) {
                      pushToast(`Unblocked ${person.nickname} (mock preview)`, "success");
                    }
                  }}
                >
                  Unblock
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>
    </SettingsShell>
  );
}

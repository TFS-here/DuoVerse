"use client";

import Link from "next/link";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { SettingsShell } from "@/features/settings/components/settings-shell";
import {
  useBlockedQuery,
  useUnblockPlayerMutation,
} from "@/features/social/hooks/use-social-queries";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import type { PlayerCard } from "@/types";

export function BlockedSettingsView() {
  const authQuery = useAuthSession();
  const isAuthedLive = !isMockMode && Boolean(authQuery.data?.user);
  const liveBlockedQuery = useBlockedQuery(isAuthedLive);
  const unblockMut = useUnblockPlayerMutation();

  const directory = useSocialStore((s) => s.directory);
  const relationships = useSocialStore((s) => s.relationships);
  const unblock = useSocialStore((s) => s.unblock);
  const pushToast = useToastStore((s) => s.push);

  const blockedProfiles: PlayerCard[] = isMockMode
    ? Object.values(directory).filter((p) => !p.blockedMe && relationships[p.uid] === "blocked")
    : (liveBlockedQuery.data?.items ?? []);

  return (
    <SettingsShell>
      {isMockMode && (
        <MockNotice message="Client-side mock block list — unblocking here updates the local social preview immediately. Real block enforcement requires the backend service." />
      )}

      <section
        aria-labelledby="settings-blocked-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader
          id="settings-blocked-heading"
          title={`Blocked players (${blockedProfiles.length})`}
        />

        {!isMockMode && !authQuery.isLoading && !authQuery.data?.user ? (
          <EmptyState
            message="Sign in to view your blocked players."
            action={
              <Button asChild>
                <Link href={ROUTES.login}>Log in</Link>
              </Button>
            }
          />
        ) : !isMockMode && liveBlockedQuery.isLoading ? (
          <div className="dv-skeleton h-20 rounded-[var(--radius-md)]" aria-busy="true" />
        ) : blockedProfiles.length === 0 ? (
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
                  loading={unblockMut.isPending}
                  onClick={async () => {
                    if (isMockMode) {
                      const res = unblock(person.uid);
                      if (res.ok) {
                        pushToast(`Unblocked ${person.nickname} (mock preview)`, "success");
                      }
                      return;
                    }
                    try {
                      await unblockMut.mutateAsync(person.uid);
                      pushToast(`Unblocked ${person.nickname}`, "success");
                    } catch (err) {
                      pushToast(
                        err instanceof DuoVerseApiError ? err.message : "Could not unblock player.",
                        "error",
                      );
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

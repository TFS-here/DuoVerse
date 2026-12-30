"use client";

import Link from "next/link";
import { useState } from "react";
import { Search } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { TextField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { FriendsSubnav } from "@/features/social/components/friends-subnav";
import {
  useSearchPlayersQuery,
  useSendFriendRequestMutation,
} from "@/features/social/hooks/use-social-queries";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { countGraphemes } from "@/lib/utils/unicode-text";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";

export function FindPlayersView() {
  const authQuery = useAuthSession();
  const isAuthedLive = !isMockMode && Boolean(authQuery.data?.user);

  const directory = useSocialStore((s) => s.directory);
  const relationships = useSocialStore((s) => s.relationships);
  const sendFriendReq = useSocialStore((s) => s.sendFriendReq);
  const cancelFriendReq = useSocialStore((s) => s.cancelFriendReq);
  const acceptFriendReq = useSocialStore((s) => s.acceptFriendReq);
  const sendFriendReqMut = useSendFriendRequestMutation();
  const pushToast = useToastStore((s) => s.push);

  const [query, setQuery] = useState("");
  const [sentUids, setSentUids] = useState<Record<string, boolean>>({});
  const trimmed = query.trim();
  const isUidSearch = /^DV-/i.test(trimmed);
  const meetsMinLength = isUidSearch ? trimmed.length >= 4 : countGraphemes(trimmed) >= 3;

  const liveSearchQuery = useSearchPlayersQuery(trimmed, isAuthedLive && meetsMinLength);

  if (!isMockMode && !authQuery.isLoading && !authQuery.data?.user) {
    return (
      <div className="mx-auto max-w-[1000px] space-y-6">
        <FriendsSubnav />
        <EmptyState
          message="Sign in to search players and send friend requests."
          action={
            <Button asChild>
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const searchable = isMockMode
    ? Object.values(directory).filter((person) => {
        const rel = relationships[person.uid] ?? "none";
        return !person.blockedMe && rel !== "blocked";
      })
    : [];

  const mockResults = !meetsMinLength
    ? searchable.filter((p) => (relationships[p.uid] ?? "none") !== "duo")
    : searchable.filter((person) => {
        const lower = trimmed.toLowerCase();
        return (
          person.uid.toLowerCase().includes(lower) ||
          person.nickname.toLowerCase().includes(lower)
        );
      });

  const liveResults = !isMockMode && meetsMinLength ? (liveSearchQuery.data?.items ?? []) : [];

  return (
    <div className="mx-auto max-w-[1000px] space-y-6">
      <FriendsSubnav />

      {isMockMode && (
        <MockNotice message="Mock player directory — search by UID (e.g. DV-8F3K-5WLP) or nickname (3+ characters, Bangla or English). Blocked players never appear as interaction targets." />
      )}

      <div className="rounded-[var(--radius-lg)] bg-bg-surface p-4 sm:p-5">
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              label="Search by UID or nickname"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. DV-AATU-5LXG or nickname"
              helperText={
                trimmed && !meetsMinLength
                  ? "Type at least 3 characters (or DV- prefix) to search."
                  : isMockMode
                    ? "Showing sample players from the local mock directory."
                    : "Search players by immutable UID or nickname (privacy settings apply)."
              }
            />
          </div>
          <span
            aria-hidden="true"
            className="mb-[26px] hidden h-11 w-11 shrink-0 place-items-center rounded-[var(--radius-md)] bg-bg-raised text-text-muted sm:grid"
          >
            <Search className="h-5 w-5" />
          </span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {isMockMode && (
            <>
              <Button size="sm" variant="secondary" onClick={() => setQuery("Farhana")}>
                Try Farhana
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setQuery("তানভীর")}>
                Try তানভীর
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setQuery("DV-4HXD-2MRT")}>
                Try UID
              </Button>
            </>
          )}
          {query && (
            <Button size="sm" variant="ghost" onClick={() => setQuery("")}>
              Clear
            </Button>
          )}
        </div>
      </div>

      {!isMockMode ? (
        !meetsMinLength ? (
          <EmptyState message="Enter at least 3 characters or a DV- UID to search players." />
        ) : liveSearchQuery.isLoading ? (
          <div className="dv-skeleton h-20 rounded-[var(--radius-lg)]" aria-busy="true" />
        ) : liveResults.length === 0 ? (
          <EmptyState message="No player found. Check the UID or nickname." />
        ) : (
          <div className="space-y-3">
            {liveResults.map((person) => {
              const isSelf = person.uid === authQuery.data?.user?.uid;
              const requested = Boolean(sentUids[person.uid]);
              return (
                <div
                  key={person.uid}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-bg-surface p-4"
                >
                  <Link
                    href={ROUTES.playerProfile(person.uid)}
                    className="flex min-w-0 flex-1 items-center gap-3"
                  >
                    <Avatar
                      avatar={person.avatar}
                      label={person.nickname}
                      size={40}
                      presence={person.presence}
                    />
                    <div className="min-w-0">
                      <b className="block truncate text-base font-bold text-text-primary">
                        {person.nickname}
                      </b>
                      <span className="dv-mono block text-xs text-text-muted">
                        {person.uid} · Level {person.level}
                      </span>
                    </div>
                  </Link>

                  <div className="flex flex-wrap gap-2">
                    {!isSelf && !requested && (
                      <Button
                        size="sm"
                        loading={sendFriendReqMut.isPending}
                        onClick={async () => {
                          try {
                            await sendFriendReqMut.mutateAsync(person.uid);
                            setSentUids((prev) => ({ ...prev, [person.uid]: true }));
                            pushToast(`Friend request sent to ${person.nickname}`, "success");
                          } catch (err) {
                            pushToast(
                              err instanceof DuoVerseApiError
                                ? err.message
                                : "Could not send friend request.",
                              "error",
                            );
                          }
                        }}
                      >
                        Add friend
                      </Button>
                    )}
                    {requested && (
                      <span className="inline-flex min-h-[32px] items-center rounded-full bg-bg-raised px-3 text-xs font-semibold text-text-secondary">
                        Request sent
                      </span>
                    )}
                    <Button asChild size="sm" variant="ghost">
                      <Link href={ROUTES.playerProfile(person.uid)}>Profile</Link>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : mockResults.length === 0 ? (
        <EmptyState message="No player found. Check the UID." />
      ) : (
        <div className="space-y-3">
          {mockResults.map((person) => {
            const rel = relationships[person.uid] ?? "none";

            return (
              <div
                key={person.uid}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-bg-surface p-4"
              >
                <Link
                  href={ROUTES.playerProfile(person.uid)}
                  className="flex min-w-0 flex-1 items-center gap-3"
                >
                  <Avatar
                    avatar={person.avatar}
                    label={person.nickname}
                    size={40}
                    presence={person.presence}
                  />
                  <div className="min-w-0">
                    <b className="block truncate text-base font-bold text-text-primary">
                      {person.nickname}
                    </b>
                    <span className="dv-mono block text-xs text-text-muted">
                      {person.uid} · Level {person.level}
                    </span>
                  </div>
                </Link>

                <div className="flex flex-wrap gap-2">
                  {rel === "none" && (
                    <Button
                      size="sm"
                      onClick={() => {
                        const res = sendFriendReq(person.uid);
                        if (res.ok) {
                          pushToast(`Friend request sent to ${person.nickname} (mock preview)`, "success");
                        } else {
                          pushToast(res.reason, "error");
                        }
                      }}
                    >
                      Add friend
                    </Button>
                  )}
                  {rel === "request_sent" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const res = cancelFriendReq(person.uid);
                        if (res.ok) pushToast(`Cancelled request to ${person.nickname} (mock preview)`, "info");
                      }}
                    >
                      Cancel request
                    </Button>
                  )}
                  {rel === "request_received" && (
                    <Button
                      size="sm"
                      onClick={() => {
                        const res = acceptFriendReq(person.uid);
                        if (res.ok) pushToast(`You are now friends with ${person.nickname} (mock preview)`, "success");
                      }}
                    >
                      Accept request
                    </Button>
                  )}
                  {(rel === "friend" || rel === "duo_sent" || rel === "duo_received" || rel === "duo") && (
                    <span className="inline-flex min-h-[32px] items-center rounded-full bg-bg-raised px-3 text-xs font-semibold text-text-secondary">
                      {rel === "duo" ? "Duo" : "Friend"}
                    </span>
                  )}

                  <Button asChild size="sm" variant="ghost">
                    <Link href={ROUTES.playerProfile(person.uid)}>Profile</Link>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { Search } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { TextField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import { FriendsSubnav } from "@/features/social/components/friends-subnav";
import { ROUTES } from "@/lib/constants/routes";
import { countGraphemes } from "@/lib/utils/unicode-text";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";

export function FindPlayersView() {
  const directory = useSocialStore((s) => s.directory);
  const relationships = useSocialStore((s) => s.relationships);
  const sendFriendReq = useSocialStore((s) => s.sendFriendReq);
  const cancelFriendReq = useSocialStore((s) => s.cancelFriendReq);
  const acceptFriendReq = useSocialStore((s) => s.acceptFriendReq);
  const pushToast = useToastStore((s) => s.push);

  const [query, setQuery] = useState("");
  const trimmed = query.trim();
  const isUidSearch = /^DV-/i.test(trimmed);
  const meetsMinLength = isUidSearch ? trimmed.length >= 4 : countGraphemes(trimmed) >= 3;

  // Exclude players who blocked us AND players we blocked (not available interaction targets).
  const searchable = Object.values(directory).filter((person) => {
    const rel = relationships[person.uid] ?? "none";
    return !person.blockedMe && rel !== "blocked";
  });

  const results = !meetsMinLength
    ? searchable.filter((p) => (relationships[p.uid] ?? "none") !== "duo")
    : searchable.filter((person) => {
        const lower = trimmed.toLowerCase();
        return (
          person.uid.toLowerCase().includes(lower) ||
          person.nickname.toLowerCase().includes(lower)
        );
      });

  return (
    <div className="mx-auto max-w-[1000px] space-y-6">
      <FriendsSubnav />

      <MockNotice message="Mock player directory — search by UID (e.g. DV-8F3K-5WLP) or nickname (3+ characters, Bangla or English). Blocked players never appear as interaction targets." />

      <div className="rounded-[var(--radius-lg)] bg-bg-surface p-4 sm:p-5">
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              label="Search by UID or nickname"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. DV-8F3K-5WLP or তানভীর"
              helperText={
                trimmed && !meetsMinLength
                  ? "Type at least 3 characters to filter by nickname."
                  : "Showing sample players from the local mock directory."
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
          <Button size="sm" variant="secondary" onClick={() => setQuery("Farhana")}>
            Try Farhana
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setQuery("তানভীর")}>
            Try তানভীর
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setQuery("DV-4HXD-2MRT")}>
            Try UID
          </Button>
          {query && (
            <Button size="sm" variant="ghost" onClick={() => setQuery("")}>
              Clear
            </Button>
          )}
        </div>
      </div>

      {results.length === 0 ? (
        <EmptyState message="No player found. Check the UID." />
      ) : (
        <div className="space-y-3">
          {results.map((person) => {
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

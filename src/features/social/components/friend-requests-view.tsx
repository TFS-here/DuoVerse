"use client";

import Link from "next/link";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { FriendsSubnav } from "@/features/social/components/friends-subnav";
import { ROUTES } from "@/lib/constants/routes";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";

export function FriendRequestsView() {
  const directory = useSocialStore((s) => s.directory);
  const relationships = useSocialStore((s) => s.relationships);
  const acceptFriendReq = useSocialStore((s) => s.acceptFriendReq);
  const declineFriendReq = useSocialStore((s) => s.declineFriendReq);
  const cancelFriendReq = useSocialStore((s) => s.cancelFriendReq);
  const pushToast = useToastStore((s) => s.push);

  const profiles = Object.values(directory).filter((p) => !p.blockedMe);
  const received = profiles.filter((p) => relationships[p.uid] === "request_received");
  const sent = profiles.filter((p) => relationships[p.uid] === "request_sent");

  return (
    <div className="mx-auto max-w-[1000px] space-y-6">
      <FriendsSubnav />

      <MockNotice message="Mock friend requests only. Declining sends no notice to the requester (per Stage 5). Duo requests are handled separately on each friend's profile." />

      <section aria-labelledby="received-requests-heading" className="space-y-3">
        <SectionHeader id="received-requests-heading" title={`Received (${received.length})`} />
        {received.length === 0 ? (
          <EmptyState message="No pending requests." />
        ) : (
          received.map((person) => (
            <div
              key={person.uid}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-bg-surface p-4"
            >
              <Link
                href={ROUTES.playerProfile(person.uid)}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                <Avatar avatar={person.avatar} label={person.nickname} size={40} />
                <div className="min-w-0">
                  <b className="block truncate text-base font-bold text-text-primary">
                    {person.nickname}
                  </b>
                  <span className="dv-mono block text-xs text-text-muted">
                    {person.uid} · Pending
                  </span>
                </div>
              </Link>

              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    const res = acceptFriendReq(person.uid);
                    if (res.ok) {
                      pushToast(`Accepted ${person.nickname}’s friend request (mock preview)`, "success");
                    } else {
                      pushToast(res.reason, "error");
                    }
                  }}
                >
                  Accept
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const res = declineFriendReq(person.uid);
                    if (res.ok) {
                      pushToast("Request declined (mock preview)", "info");
                    }
                  }}
                >
                  Decline
                </Button>
              </div>
            </div>
          ))
        )}
      </section>

      <section aria-labelledby="sent-requests-heading" className="space-y-3">
        <SectionHeader id="sent-requests-heading" title={`Sent (${sent.length})`} />
        {sent.length === 0 ? (
          <EmptyState
            message="No outgoing friend requests."
            action={
              <Button asChild variant="secondary">
                <Link href={ROUTES.friendsFind}>Find friends</Link>
              </Button>
            }
          />
        ) : (
          sent.map((person) => (
            <div
              key={person.uid}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-bg-surface p-4"
            >
              <Link
                href={ROUTES.playerProfile(person.uid)}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                <Avatar avatar={person.avatar} label={person.nickname} size={40} />
                <div className="min-w-0">
                  <b className="block truncate text-base font-bold text-text-primary">
                    {person.nickname}
                  </b>
                  <span className="dv-mono block text-xs text-text-muted">
                    {person.uid} · Pending
                  </span>
                </div>
              </Link>

              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const res = cancelFriendReq(person.uid);
                  if (res.ok) {
                    pushToast(`Cancelled request to ${person.nickname} (mock preview)`, "info");
                  }
                }}
              >
                Cancel
              </Button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

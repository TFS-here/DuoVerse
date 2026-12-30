"use client";

import Link from "next/link";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { FriendsSubnav } from "@/features/social/components/friends-subnav";
import {
  useAcceptFriendRequestMutation,
  useCancelFriendRequestMutation,
  useDeclineFriendRequestMutation,
  useFriendRequestsQuery,
} from "@/features/social/hooks/use-social-queries";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";

export function FriendRequestsView() {
  const authQuery = useAuthSession();
  const isAuthedLive = !isMockMode && Boolean(authQuery.data?.user);

  const incomingQuery = useFriendRequestsQuery("incoming", isAuthedLive);
  const outgoingQuery = useFriendRequestsQuery("outgoing", isAuthedLive);
  const acceptMut = useAcceptFriendRequestMutation();
  const declineMut = useDeclineFriendRequestMutation();
  const cancelMut = useCancelFriendRequestMutation();

  const directory = useSocialStore((s) => s.directory);
  const relationships = useSocialStore((s) => s.relationships);
  const acceptFriendReq = useSocialStore((s) => s.acceptFriendReq);
  const declineFriendReq = useSocialStore((s) => s.declineFriendReq);
  const cancelFriendReq = useSocialStore((s) => s.cancelFriendReq);
  const pushToast = useToastStore((s) => s.push);

  if (!isMockMode && !authQuery.isLoading && !authQuery.data?.user) {
    return (
      <div className="mx-auto max-w-[1000px] space-y-6">
        <FriendsSubnav />
        <EmptyState
          message="Sign in to view your friend requests."
          action={
            <Button asChild>
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const profiles = Object.values(directory).filter((p) => !p.blockedMe);
  const mockReceived = isMockMode
    ? profiles.filter((p) => relationships[p.uid] === "request_received")
    : [];
  const mockSent = isMockMode
    ? profiles.filter((p) => relationships[p.uid] === "request_sent")
    : [];

  const liveReceived = !isMockMode ? (incomingQuery.data?.items ?? []) : [];
  const liveSent = !isMockMode ? (outgoingQuery.data?.items ?? []) : [];

  const receivedCount = isMockMode ? mockReceived.length : liveReceived.length;
  const sentCount = isMockMode ? mockSent.length : liveSent.length;

  return (
    <div className="mx-auto max-w-[1000px] space-y-6">
      <FriendsSubnav />

      {isMockMode && (
        <MockNotice message="Mock friend requests only. Declining sends no notice to the requester (per Stage 5). Duo requests are handled separately on each friend's profile." />
      )}

      <section aria-labelledby="received-requests-heading" className="space-y-3">
        <SectionHeader id="received-requests-heading" title={`Received (${receivedCount})`} />
        {!isMockMode && incomingQuery.isLoading ? (
          <div className="dv-skeleton h-20 rounded-[var(--radius-lg)]" aria-busy="true" />
        ) : receivedCount === 0 ? (
          <EmptyState message="No pending requests." />
        ) : isMockMode ? (
          mockReceived.map((person) => (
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
        ) : (
          liveReceived.map((req) => (
            <div
              key={req.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-bg-surface p-4"
            >
              <Link
                href={ROUTES.playerProfile(req.from.uid)}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                <Avatar avatar={req.from.avatar} label={req.from.nickname} size={40} />
                <div className="min-w-0">
                  <b className="block truncate text-base font-bold text-text-primary">
                    {req.from.nickname}
                  </b>
                  <span className="dv-mono block text-xs text-text-muted">
                    {req.from.uid} · Pending
                  </span>
                </div>
              </Link>

              <div className="flex gap-2">
                <Button
                  size="sm"
                  loading={acceptMut.isPending}
                  onClick={async () => {
                    try {
                      await acceptMut.mutateAsync(req.id);
                      pushToast(`Accepted ${req.from.nickname}’s friend request`, "success");
                    } catch (err) {
                      pushToast(
                        err instanceof DuoVerseApiError ? err.message : "Could not accept request.",
                        "error",
                      );
                    }
                  }}
                >
                  Accept
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={declineMut.isPending}
                  onClick={async () => {
                    try {
                      await declineMut.mutateAsync(req.id);
                      pushToast("Request declined", "info");
                    } catch (err) {
                      pushToast(
                        err instanceof DuoVerseApiError ? err.message : "Could not decline request.",
                        "error",
                      );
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
        <SectionHeader id="sent-requests-heading" title={`Sent (${sentCount})`} />
        {!isMockMode && outgoingQuery.isLoading ? (
          <div className="dv-skeleton h-20 rounded-[var(--radius-lg)]" aria-busy="true" />
        ) : sentCount === 0 ? (
          <EmptyState
            message="No outgoing friend requests."
            action={
              <Button asChild variant="secondary">
                <Link href={ROUTES.friendsFind}>Find friends</Link>
              </Button>
            }
          />
        ) : isMockMode ? (
          mockSent.map((person) => (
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
        ) : (
          liveSent.map((req) => (
            <div
              key={req.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-bg-surface p-4"
            >
              <Link
                href={ROUTES.playerProfile(req.toUid)}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                <Avatar avatar={req.from.avatar} label={req.toUid} size={40} />
                <div className="min-w-0">
                  <b className="dv-mono block truncate text-base font-bold text-text-primary">
                    {req.toUid}
                  </b>
                  <span className="dv-mono block text-xs text-text-muted">Pending</span>
                </div>
              </Link>

              <Button
                size="sm"
                variant="secondary"
                loading={cancelMut.isPending}
                onClick={async () => {
                  try {
                    await cancelMut.mutateAsync(req.id);
                    pushToast("Cancelled friend request", "info");
                  } catch (err) {
                    pushToast(
                      err instanceof DuoVerseApiError ? err.message : "Could not cancel request.",
                      "error",
                    );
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

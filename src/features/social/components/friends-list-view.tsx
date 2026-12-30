"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Ban, Flag, Gamepad2, MessageSquare, UserMinus, User } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { ReportDialog } from "@/components/shared/report-dialog";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { FriendsSubnav } from "@/features/social/components/friends-subnav";
import { InviteFriendDialog } from "@/features/social/components/invite-friend-dialog";
import { useOpenConversationMutation } from "@/features/messaging/hooks/use-messaging-queries";
import { formatPresenceLabel, mapMessagingError } from "@/features/messaging/messaging-logic";
import {
  useBlockedQuery,
  useBlockPlayerMutation,
  useEndDuoMutation,
  useFriendsQuery,
  useSubmitReportMutation,
  useUnblockPlayerMutation,
  useUnfriendMutation,
} from "@/features/social/hooks/use-social-queries";
import { DuoVerseApiError } from "@/lib/api/client";
import { createLiveRoom, sendLiveRoomInvite } from "@/lib/api/games";
import { GAME_REGISTRY } from "@/games/registry";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { generatePreviewRoomCode } from "@/lib/utils/room-code";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useRoomSessionStore } from "@/stores/use-room-session-store";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import type { GameId, PlayerCard, Relationship } from "@/types";

interface FriendRowModel extends PlayerCard {
  note: string;
  isDuo?: boolean;
  duoStreakDays?: number;
  relationship: Relationship;
}

export function FriendsListView() {
  const router = useRouter();
  const authQuery = useAuthSession();
  const isAuthedLive = !isMockMode && Boolean(authQuery.data?.user);

  const openConversation = useOpenConversationMutation();
  const liveFriendsQuery = useFriendsQuery(isAuthedLive);
  const liveBlockedQuery = useBlockedQuery(isAuthedLive);
  const unfriendMut = useUnfriendMutation();
  const endDuoMut = useEndDuoMutation();
  const blockMut = useBlockPlayerMutation();
  const unblockMut = useUnblockPlayerMutation();
  const submitReportMut = useSubmitReportMutation();

  const directory = useSocialStore((s) => s.directory);
  const relationships = useSocialStore((s) => s.relationships);
  const duoStreakDays = useSocialStore((s) => s.duoStreakDays);
  const unfriendPlayer = useSocialStore((s) => s.unfriendPlayer);
  const endActiveDuo = useSocialStore((s) => s.endActiveDuo);
  const block = useSocialStore((s) => s.block);
  const unblock = useSocialStore((s) => s.unblock);
  const submitReport = useSocialStore((s) => s.submitReport);

  const invitedUids = useInviteBannerStore((s) => s.invitedUids);
  const toggleFriendInvite = useInviteBannerStore((s) => s.toggleFriendInvite);
  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const initRoom = useRoomSessionStore((s) => s.initRoom);
  const pushToast = useToastStore((s) => s.push);

  const [inviteTarget, setInviteTarget] = useState<FriendRowModel | null>(null);
  const [confirmUnfriend, setConfirmUnfriend] = useState<FriendRowModel | null>(null);
  const [confirmBlock, setConfirmBlock] = useState<FriendRowModel | null>(null);
  const [confirmEndDuo, setConfirmEndDuo] = useState<FriendRowModel | null>(null);
  const [reportTarget, setReportTarget] = useState<FriendRowModel | null>(null);
  const [showBlocked, setShowBlocked] = useState(false);

  if (!isMockMode && !authQuery.isLoading && !authQuery.data?.user) {
    return (
      <div className="mx-auto max-w-[1000px] space-y-6">
        <FriendsSubnav />
        <EmptyState
          message="Sign in to view your friends list."
          action={
            <Button asChild>
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const friendProfiles: FriendRowModel[] = isMockMode
    ? Object.values(directory)
        .filter((p) => {
          const rel = relationships[p.uid];
          return (
            !p.blockedMe &&
            (rel === "friend" || rel === "duo" || rel === "duo_sent" || rel === "duo_received")
          );
        })
        .map((p) => ({
          ...p,
          note: p.note,
          isDuo: relationships[p.uid] === "duo",
          duoStreakDays: relationships[p.uid] === "duo" ? duoStreakDays : undefined,
          relationship: relationships[p.uid] ?? "friend",
        }))
    : (liveFriendsQuery.data?.items ?? []).map((item) => ({
        uid: item.uid,
        nickname: item.nickname,
        avatar: item.avatar,
        level: item.level,
        presence: item.presence,
        note: item.note,
        isDuo: item.isDuo || item.relationship === "duo",
        duoStreakDays: item.duoStreakDays,
        relationship: item.relationship,
      }));

  const blockedProfiles: PlayerCard[] = isMockMode
    ? Object.values(directory).filter((p) => !p.blockedMe && relationships[p.uid] === "blocked")
    : (liveBlockedQuery.data?.items ?? []);

  const duoProfile = friendProfiles.find((p) => p.isDuo) ?? null;
  const nonDuoFriends = friendProfiles.filter((p) => p.uid !== duoProfile?.uid);
  const onlineFriends = nonDuoFriends.filter((p) => p.presence !== "offline");
  const offlineFriends = nonDuoFriends.filter((p) => p.presence === "offline");

  const handleSendInvite = async (friend: PlayerCard, gameId: GameId) => {
    if (isMockMode) {
      const code = generatePreviewRoomCode();
      setActiveRoom({ code, gameId });
      initRoom(code, gameId);
      if (!invitedUids[friend.uid]) {
        toggleFriendInvite(friend.uid);
      }
      setInviteTarget(null);
      pushToast(
        `Invited ${friend.nickname} to ${GAME_REGISTRY[gameId].name} room ${code} (mock preview)`,
        "success",
      );
      return;
    }
    try {
      const room = await createLiveRoom(gameId);
      await sendLiveRoomInvite(room.code, friend.uid);
      useRealtimeStore.getState().applyRoomState(room);
      setActiveRoom({ code: room.code, gameId: room.gameId });
      setInviteTarget(null);
      pushToast(
        `Invited ${friend.nickname} to ${GAME_REGISTRY[gameId].name} room ${room.code}`,
        "success",
      );
      router.push(ROUTES.room(room.code));
    } catch (err) {
      pushToast(
        err instanceof DuoVerseApiError ? err.message : "Could not send invite.",
        "error",
      );
    }
  };

  const renderFriendRow = (person: FriendRowModel, isDuo = false) => {
    const rel = person.relationship;
    const isInvited = Boolean(invitedUids[person.uid]);
    const isOffline = person.presence === "offline";
    const isInMatch = person.presence === "in_match";
    const streak = person.duoStreakDays ?? 0;

    return (
      <div
        key={person.uid}
        className={
          isDuo
            ? "rounded-[var(--radius-lg)] border border-duo bg-bg-surface p-4"
            : "rounded-[var(--radius-lg)] bg-bg-surface p-4"
        }
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <Link
            href={ROUTES.playerProfile(person.uid)}
            className="flex min-w-0 items-center gap-3 rounded-[var(--radius-md)] sm:flex-1"
          >
            <Avatar
              avatar={person.avatar}
              label={
                person.presence
                  ? `${person.nickname} (${formatPresenceLabel(person.presence)})`
                  : person.nickname
              }
              size={isDuo ? 56 : 40}
              presence={person.presence}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <b className="truncate text-base font-bold text-text-primary">{person.nickname}</b>
                {isDuo && (
                  <span className="rounded-full bg-duo px-2 py-0.5 text-xs font-bold leading-4 text-text-on-accent">
                    Duo
                  </span>
                )}
                {rel === "duo_sent" && (
                  <span className="rounded-full border border-duo px-2 py-0.5 text-xs font-semibold leading-4 text-duo">
                    Duo request sent
                  </span>
                )}
              </div>
              <span className="block text-xs font-medium text-text-muted">
                {person.note}
                {isDuo ? ` · ${streak}-day streak together` : ""} ·{" "}
                <span className="dv-mono">{person.uid}</span>
              </span>
            </div>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            {!isOffline && !isInMatch && (
              <Button
                size="sm"
                className={
                  isDuo
                    ? "border border-duo bg-duo text-text-on-accent hover:opacity-90"
                    : undefined
                }
                variant={isDuo ? "primary" : "secondary"}
                onClick={() => setInviteTarget(person)}
              >
                <Gamepad2 className="h-4 w-4" aria-hidden="true" />
                {isInvited ? "Invited" : "Invite"}
              </Button>
            )}

            <Button asChild size="sm" variant="ghost">
              <Link href={ROUTES.playerProfile(person.uid)}>
                <User className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Profile</span>
              </Link>
            </Button>

            <Button
              size="sm"
              variant="ghost"
              aria-label={`Message ${person.nickname}`}
              loading={openConversation.isPending}
              onClick={async () => {
                try {
                  const detail = await openConversation.mutateAsync(person.uid);
                  router.push(ROUTES.conversation(detail.id));
                } catch (err) {
                  const mapped =
                    err instanceof DuoVerseApiError
                      ? mapMessagingError(err.details)
                      : mapMessagingError({});
                  pushToast(mapped.message, "error");
                }
              }}
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
            </Button>

            <Button
              size="sm"
              variant="ghost"
              aria-label={`Report ${person.nickname}`}
              onClick={() => setReportTarget(person)}
            >
              <Flag className="h-4 w-4" aria-hidden="true" />
            </Button>

            <Button
              size="sm"
              variant="ghost"
              aria-label={`Unfriend ${person.nickname}`}
              onClick={() => setConfirmUnfriend(person)}
            >
              <UserMinus className="h-4 w-4 text-text-secondary" aria-hidden="true" />
            </Button>

            <Button
              size="sm"
              variant="ghost"
              aria-label={`Block ${person.nickname}`}
              onClick={() => setConfirmBlock(person)}
              className="text-danger hover:bg-bg-raised"
            >
              <Ban className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {isDuo && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3 text-xs text-text-muted">
            <span>Mutual Duo partner (separate from ordinary friend requests).</span>
            <button
              type="button"
              onClick={() => setConfirmEndDuo(person)}
              className="font-semibold text-danger hover:underline"
            >
              End Duo
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-[1000px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FriendsSubnav />
        <Button size="sm" variant="ghost" onClick={() => setShowBlocked((prev) => !prev)}>
          Blocked ({blockedProfiles.length})
        </Button>
      </div>

      {isMockMode && (
        <MockNotice message="Mock social graph — friendships, Duo status, blocks, and reports run locally only. Client-side blocking is for UI preview and does not provide real security." />
      )}

      {showBlocked && (
        <section
          aria-labelledby="blocked-list-heading"
          className="rounded-[var(--radius-lg)] border border-border-subtle bg-bg-surface p-4 sm:p-5"
        >
          <SectionHeader id="blocked-list-heading" title="Blocked players" />
          {blockedProfiles.length === 0 ? (
            <p className="text-sm text-text-secondary">You haven&apos;t blocked anyone.</p>
          ) : (
            <div className="space-y-2">
              {blockedProfiles.map((person) => (
                <div
                  key={person.uid}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] bg-bg-raised p-3"
                >
                  <div className="flex items-center gap-3">
                    <Avatar avatar={person.avatar} label={person.nickname} size={40} presence="offline" />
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
      )}

      {!isMockMode && liveFriendsQuery.isLoading ? (
        <div className="dv-skeleton h-28 rounded-[var(--radius-lg)]" aria-busy="true" />
      ) : friendProfiles.length === 0 ? (
        <EmptyState
          message="No friends yet. Add someone by their player ID or nickname."
          action={
            <Button asChild>
              <Link href={ROUTES.friendsFind}>Find friends</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          {duoProfile && (
            <section aria-labelledby="duo-section-heading" className="space-y-3">
              <SectionHeader id="duo-section-heading" title="Your Duo" />
              {renderFriendRow(duoProfile, true)}
            </section>
          )}

          {onlineFriends.length > 0 && (
            <section aria-labelledby="online-friends-heading" className="space-y-3">
              <SectionHeader
                id="online-friends-heading"
                title={`Online, ${onlineFriends.length}`}
              />
              {onlineFriends.map((p) => renderFriendRow(p))}
            </section>
          )}

          {offlineFriends.length > 0 && (
            <section aria-labelledby="offline-friends-heading" className="space-y-3">
              <SectionHeader
                id="offline-friends-heading"
                title={`Offline, ${offlineFriends.length}`}
              />
              {offlineFriends.map((p) => renderFriendRow(p))}
            </section>
          )}
        </div>
      )}

      <InviteFriendDialog
        open={Boolean(inviteTarget)}
        friend={inviteTarget}
        onClose={() => setInviteTarget(null)}
        onSendInvite={handleSendInvite}
      />

      <ConfirmDialog
        open={Boolean(confirmUnfriend)}
        title={`Unfriend ${confirmUnfriend?.nickname ?? ""}?`}
        description="Ends any Duo; chat becomes read-only."
        confirmLabel="Unfriend"
        cancelLabel="Cancel"
        onConfirm={async () => {
          if (confirmUnfriend) {
            if (isMockMode) {
              const res = unfriendPlayer(confirmUnfriend.uid);
              if (res.ok) pushToast(`Removed ${confirmUnfriend.nickname} from friends (mock preview)`, "info");
            } else {
              try {
                await unfriendMut.mutateAsync(confirmUnfriend.uid);
                pushToast(`Removed ${confirmUnfriend.nickname} from friends`, "info");
              } catch (err) {
                pushToast(
                  err instanceof DuoVerseApiError ? err.message : "Could not unfriend player.",
                  "error",
                );
              }
            }
          }
          setConfirmUnfriend(null);
        }}
        onCancel={() => setConfirmUnfriend(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmEndDuo)}
        title="End Duo?"
        description="Your streak and Duo stats reset, while match history stays. You remain ordinary friends."
        confirmLabel="End Duo"
        cancelLabel="Keep Duo"
        onConfirm={async () => {
          if (confirmEndDuo) {
            if (isMockMode) {
              const res = endActiveDuo(confirmEndDuo.uid);
              if (res.ok) pushToast(`Ended Duo with ${confirmEndDuo.nickname} (mock preview)`, "info");
            } else {
              try {
                await endDuoMut.mutateAsync();
                pushToast(`Ended Duo with ${confirmEndDuo.nickname}`, "info");
              } catch (err) {
                pushToast(
                  err instanceof DuoVerseApiError ? err.message : "Could not end Duo.",
                  "error",
                );
              }
            }
          }
          setConfirmEndDuo(null);
        }}
        onCancel={() => setConfirmEndDuo(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmBlock)}
        title={`Block ${confirmBlock?.nickname ?? ""}?`}
        description="Removes friendship and Duo, and hides the chat."
        confirmLabel="Block player"
        cancelLabel="Cancel"
        onConfirm={async () => {
          if (confirmBlock) {
            if (isMockMode) {
              const res = block(confirmBlock.uid);
              if (res.ok) pushToast(`Blocked ${confirmBlock.nickname} (mock preview)`, "info");
            } else {
              try {
                await blockMut.mutateAsync(confirmBlock.uid);
                pushToast(`Blocked ${confirmBlock.nickname}`, "info");
              } catch (err) {
                pushToast(
                  err instanceof DuoVerseApiError ? err.message : "Could not block player.",
                  "error",
                );
              }
            }
          }
          setConfirmBlock(null);
        }}
        onCancel={() => setConfirmBlock(null)}
      />

      {reportTarget && (
        <ReportDialog
          open={Boolean(reportTarget)}
          targetName={reportTarget.nickname}
          targetUid={reportTarget.uid}
          onClose={() => setReportTarget(null)}
          onSubmit={async ({ reason, note, alsoBlock }) => {
            if (isMockMode) {
              submitReport({ targetUid: reportTarget.uid, reason, note, alsoBlock });
              pushToast(
                alsoBlock
                  ? `Report sent and ${reportTarget.nickname} blocked (mock preview)`
                  : "Report sent (mock preview)",
                "success",
              );
              setReportTarget(null);
              return;
            }
            try {
              await submitReportMut.mutateAsync({
                targetUid: reportTarget.uid,
                reason,
                note,
                alsoBlock,
              });
              pushToast(
                alsoBlock
                  ? `Report sent and ${reportTarget.nickname} blocked`
                  : "Report sent",
                "success",
              );
              setReportTarget(null);
            } catch (err) {
              pushToast(
                err instanceof DuoVerseApiError ? err.message : "Could not send report.",
                "error",
              );
            }
          }}
        />
      )}
    </div>
  );
}

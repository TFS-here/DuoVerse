"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Flame, Gamepad2, HeartHandshake, MessageSquare, Mic, MicOff, Swords, User } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { CountUp } from "@/components/shared/count-up";
import { DuoMedallion3DDynamic } from "@/components/shared/dynamic-3d";
import { MockNotice } from "@/components/shared/mock-notice";
import { ScrambleTicket } from "@/components/shared/scramble-ticket";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { FriendsSubnav } from "@/features/social/components/friends-subnav";
import { InviteFriendDialog } from "@/features/social/components/invite-friend-dialog";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { useOpenConversationMutation } from "@/features/messaging/hooks/use-messaging-queries";
import { mapMessagingError } from "@/features/messaging/messaging-logic";
import {
  useAcceptDuoRequestMutation,
  useCancelDuoRequestMutation,
  useDeclineDuoRequestMutation,
  useDuoQuery,
  useEndDuoMutation,
} from "@/features/social/hooks/use-social-queries";
import { DuoVerseApiError } from "@/lib/api/client";
import { createLiveRoom, sendLiveRoomInvite } from "@/lib/api/games";
import { isMockMode } from "@/lib/env";
import { GAME_REGISTRY } from "@/games/registry";
import { ROUTES } from "@/lib/constants/routes";
import { generatePreviewRoomCode } from "@/lib/utils/room-code";
import { useVoiceSession } from "@/providers/voice-provider";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useRoomSessionStore } from "@/stores/use-room-session-store";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import { useVoiceStore } from "@/stores/use-voice-store";
import type { GameId, PlayerCard } from "@/types";

interface HeadToHeadRow {
  gameId: GameId;
  myWins: number;
  draws: number;
  partnerWins: number;
}

const MOCK_HEAD_TO_HEAD: HeadToHeadRow[] = [
  { gameId: "four-in-a-row", myWins: 6, draws: 1, partnerWins: 5 },
  { gameId: "tic-tac-toe", myWins: 8, draws: 4, partnerWins: 7 },
  { gameId: "memory-match", myWins: 4, draws: 0, partnerWins: 6 },
];

export function DuoView() {
  const router = useRouter();
  const openConversation = useOpenConversationMutation();
  const authQuery = useAuthSession();
  const duoQuery = useDuoQuery(isMockMode ? false : Boolean(authQuery.data?.user));
  const acceptDuoMut = useAcceptDuoRequestMutation();
  const declineDuoMut = useDeclineDuoRequestMutation();
  const cancelDuoMut = useCancelDuoRequestMutation();
  const endDuoMut = useEndDuoMutation();

  const { joinParty, leaveParty } = useVoiceSession();
  const voiceInParty = useVoiceStore((s) => s.inParty);
  const voicePartyId = useVoiceStore((s) => s.partyId);
  const voiceConnectionState = useVoiceStore((s) => s.connectionState);

  const mockNickname = useMockAccountStore((s) => s.nickname);
  const mockAvatar = useMockAccountStore((s) => s.avatar);
  const mockUid = useMockAccountStore((s) => s.uid);

  const directory = useSocialStore((s) => s.directory);
  const relationships = useSocialStore((s) => s.relationships);
  const duoStreakDays = useSocialStore((s) => s.duoStreakDays);
  const endActiveDuo = useSocialStore((s) => s.endActiveDuo);
  const acceptDuoReq = useSocialStore((s) => s.acceptDuoReq);
  const declineDuoReq = useSocialStore((s) => s.declineDuoReq);
  const cancelDuoReq = useSocialStore((s) => s.cancelDuoReq);

  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const invitedUids = useInviteBannerStore((s) => s.invitedUids);
  const toggleFriendInvite = useInviteBannerStore((s) => s.toggleFriendInvite);
  const initRoom = useRoomSessionStore((s) => s.initRoom);
  const pushToast = useToastStore((s) => s.push);

  const [previewEmpty, setPreviewEmpty] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);

  const myUid = isMockMode ? mockUid : (authQuery.data?.user?.uid ?? "");
  const myNickname = isMockMode ? mockNickname : (authQuery.data?.user?.nickname ?? "You");
  const myAvatar = isMockMode ? mockAvatar : (authQuery.data?.user?.avatar ?? mockAvatar);

  const allProfiles = Object.values(directory).filter((p) => !p.blockedMe);
  const liveActiveDuo = !isMockMode ? (duoQuery.data?.active ?? null) : null;
  const activeDuoProfile = isMockMode
    ? (allProfiles.find((p) => relationships[p.uid] === "duo") ?? null)
    : liveActiveDuo
      ? {
          ...liveActiveDuo.partner,
          note: liveActiveDuo.partner.presence === "online" ? "Online" : "Duo partner",
          blockedMe: false,
        }
      : null;

  const activeDuoId = liveActiveDuo?.duoId ?? null;
  const isInThisDuoVoice =
    Boolean(activeDuoId) && voiceInParty && voicePartyId === `duo:${activeDuoId}`;
  const isConnectingThisDuoVoice = isInThisDuoVoice && voiceConnectionState === "connecting";

  const mockIncoming = isMockMode
    ? allProfiles.filter((p) => relationships[p.uid] === "duo_received")
    : [];
  const mockOutgoing = isMockMode
    ? allProfiles.filter((p) => relationships[p.uid] === "duo_sent")
    : [];

  const liveIncoming = !isMockMode
    ? (duoQuery.data?.pendingRequests ?? []).filter((r) => r.direction === "incoming")
    : [];
  const liveOutgoing = !isMockMode
    ? (duoQuery.data?.pendingRequests ?? []).filter((r) => r.direction === "outgoing")
    : [];

  const cooldownUntilIso = !isMockMode ? (duoQuery.data?.cooldownUntilIso ?? null) : null;
  const showActiveDuo = Boolean(activeDuoProfile) && !(isMockMode && previewEmpty);

  const headToHeadRows: HeadToHeadRow[] = isMockMode
    ? MOCK_HEAD_TO_HEAD
    : (liveActiveDuo?.headToHead ?? []);
  const displayStreakDays = isMockMode ? duoStreakDays : (liveActiveDuo?.streakDays ?? 0);

  const totals = headToHeadRows.reduce(
    (acc, row) => ({
      matches: acc.matches + row.myWins + row.draws + row.partnerWins,
      myWins: acc.myWins + row.myWins,
      draws: acc.draws + row.draws,
      partnerWins: acc.partnerWins + row.partnerWins,
    }),
    { matches: 0, myWins: 0, draws: 0, partnerWins: 0 },
  );

  const handleSendInvite = async (friend: PlayerCard, gameId: GameId) => {
    if (isMockMode) {
      const code = generatePreviewRoomCode();
      setActiveRoom({ code, gameId });
      initRoom(code, gameId);
      if (!invitedUids[friend.uid]) {
        toggleFriendInvite(friend.uid);
      }
      setInviteOpen(false);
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
      setInviteOpen(false);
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

  if (!isMockMode && !authQuery.isLoading && !authQuery.data?.user) {
    return (
      <div className="mx-auto max-w-[920px] space-y-6">
        <FriendsSubnav />
        <section className="rounded-[var(--radius-xl)] border border-border-subtle bg-bg-surface p-8 text-center">
          <HeartHandshake className="mx-auto h-10 w-10 text-duo" aria-hidden="true" />
          <h2 className="mt-4 text-xl font-bold text-text-primary">Sign in to view your Duo</h2>
          <p className="mt-2 text-sm text-text-secondary">
            Log in to see your Duo partner, daily streak, and join live party voice.
          </p>
          <Button asChild className="mt-5">
            <Link href={ROUTES.login}>Log in</Link>
          </Button>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[920px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FriendsSubnav />

        {isMockMode && activeDuoProfile && (
          <Button size="sm" variant="ghost" onClick={() => setPreviewEmpty((prev) => !prev)}>
            {previewEmpty ? "Dev: Show active Duo" : "Dev: Preview empty Duo"}
          </Button>
        )}
      </div>

      {isMockMode && (
        <MockNotice message="Mock Duo preview — streak counts, head-to-head stats, and the 24-hour cooldown after ending a Duo are simulated locally. In production, the backend enforces mutual Duo exclusivity and daily UTC streak rules." />
      )}

      {!isMockMode && duoQuery.isLoading ? (
        <div className="dv-skeleton h-[260px] rounded-[var(--radius-xl)]" aria-busy="true" />
      ) : showActiveDuo && activeDuoProfile ? (
        <div className="space-y-6">
          <section
            aria-labelledby="duo-partner-heading"
            className="dv-surface dv-enter rounded-[var(--radius-xl)] border-[rgb(238_138_142_/_0.32)] p-5 sm:p-6"
          >
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <div className="flex items-center -space-x-3">
                  <div className="shrink-0 rounded-full ring-2 ring-bg-surface">
                    <Avatar avatar={myAvatar} label={`${myNickname} (you)`} size={56} />
                  </div>
                  <div className="shrink-0 rounded-full ring-2 ring-duo">
                    <Avatar
                      avatar={activeDuoProfile.avatar}
                      label={`${activeDuoProfile.nickname} (${activeDuoProfile.presence ?? "online"})`}
                      size={64}
                      presence={activeDuoProfile.presence}
                    />
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      id="duo-partner-heading"
                      className="truncate text-xl font-bold leading-7 text-text-primary"
                    >
                      {myNickname} &amp; {activeDuoProfile.nickname}
                    </h2>
                    <span className="rounded-full border border-[rgb(238_138_142_/_0.35)] bg-[rgb(238_138_142_/_0.12)] px-2.5 py-0.5 text-xs font-medium leading-4 text-duo">
                      Duo
                    </span>
                  </div>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text-secondary">
                    <span>{activeDuoProfile.note}</span>
                    <span aria-hidden="true" className="text-text-muted">·</span>
                    <span className="dv-ticket whitespace-nowrap rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] text-text-secondary">
                      <ScrambleTicket value={activeDuoProfile.uid} />
                    </span>
                  </p>
                </div>
                <div className="hidden sm:block">
                  <DuoMedallion3DDynamic streakDays={displayStreakDays} size={76} />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!isMockMode && activeDuoId && (
                  <Button
                    variant={isInThisDuoVoice ? "secondary" : "primary"}
                    loading={isConnectingThisDuoVoice}
                    onClick={() => {
                      if (isInThisDuoVoice) {
                        void leaveParty();
                      } else {
                        void joinParty({
                          partyId: `duo:${activeDuoId}`,
                          roomType: "duo",
                          peerFallback: liveActiveDuo?.partner ?? null,
                        });
                      }
                    }}
                  >
                    {isInThisDuoVoice ? (
                      <>
                        <MicOff className="h-4 w-4" aria-hidden="true" />
                        Leave voice
                      </>
                    ) : (
                      <>
                        <Mic className="h-4 w-4" aria-hidden="true" />
                        Join voice
                      </>
                    )}
                  </Button>
                )}
                <Button
                  className="bg-duo text-text-on-accent hover:opacity-90"
                  onClick={() => setInviteOpen(true)}
                >
                  <Gamepad2 className="h-4 w-4" aria-hidden="true" />
                  Invite to play
                </Button>
                <Button
                  variant="secondary"
                  loading={openConversation.isPending}
                  onClick={async () => {
                    try {
                      const detail = await openConversation.mutateAsync(activeDuoProfile.uid);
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
                  Message
                </Button>
                <Button asChild variant="secondary">
                  <Link href={ROUTES.playerProfile(activeDuoProfile.uid)}>
                    <User className="h-4 w-4" aria-hidden="true" />
                    Profile
                  </Link>
                </Button>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="dv-surface-raised rounded-[var(--radius-lg)] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-duo">
                  <Flame className="h-4 w-4" aria-hidden="true" />
                  <span>Day streak</span>
                </div>
                <p className="dv-mono mt-1.5 text-2xl font-semibold tracking-[-0.01em] text-text-primary">
                  <CountUp value={displayStreakDays} /> {displayStreakDays === 1 ? "day" : "days"}
                </p>
                <p className="mt-1 text-xs leading-4 text-text-muted">
                  Play 1 match each UTC day to keep it active.
                </p>
              </div>

              <div className="dv-surface-raised rounded-[var(--radius-lg)] p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-text-secondary">
                  <Swords className="h-4 w-4 text-info" aria-hidden="true" />
                  <span>Matches together</span>
                </div>
                <p className="dv-mono mt-1.5 text-2xl font-semibold text-text-primary">
                  <CountUp value={liveActiveDuo ? liveActiveDuo.matchesTogether : totals.matches} />
                </p>
                <p className="mt-1 text-xs leading-4 text-text-muted">
                  {liveActiveDuo ? "Across all playable games." : "Sample count across all playable games."}
                </p>
              </div>

              <div className="dv-surface-raised rounded-[var(--radius-lg)] p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-text-secondary">
                  <HeartHandshake className="h-4 w-4 text-duo" aria-hidden="true" />
                  <span>Head-to-head</span>
                </div>
                <p className="dv-mono mt-1.5 text-2xl font-bold text-text-primary">
                  {totals.myWins}–{totals.draws}–{totals.partnerWins}
                </p>
                <p className="mt-1 text-xs leading-4 text-text-muted">
                  Wins, draws, and {activeDuoProfile.nickname}&apos;s wins.
                </p>
              </div>
            </div>
          </section>

          <section
            aria-labelledby="duo-breakdown-heading"
            className="dv-surface rounded-[var(--radius-lg)] p-5"
          >
            <SectionHeader
              id="duo-breakdown-heading"
              title={liveActiveDuo ? "By game" : "By game (sample)"}
            />
            {headToHeadRows.length === 0 ? (
              <p className="text-sm text-text-muted">No matches played together yet.</p>
            ) : (
              <div className="divide-y divide-border-subtle">
                {headToHeadRows.map((row) => {
                  const game = GAME_REGISTRY[row.gameId];
                  const total = row.myWins + row.draws + row.partnerWins;
                  return (
                    <div
                      key={row.gameId}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div>
                        <b className="block text-sm font-bold text-text-primary">{game.name}</b>
                        <span className="text-xs text-text-muted">{total} matches played</span>
                      </div>
                      <div className="dv-mono flex items-center gap-3 text-sm font-semibold">
                        <span className="text-info">{row.myWins}W</span>
                        <span className="text-text-muted">{row.draws}D</span>
                        <span className="text-duo">{row.partnerWins}L</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section
            aria-labelledby="duo-manage-heading"
            className="rounded-[var(--radius-lg)] border border-border-subtle bg-bg-surface p-5"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 id="duo-manage-heading" className="text-base font-bold text-text-primary">
                  Manage Duo
                </h2>
                <p className="mt-1 text-xs leading-5 text-text-muted">
                  Ending a Duo resets your shared streak and stats (match history stays). You remain
                  ordinary friends. A 24-hour cooldown applies before starting a new Duo.
                </p>
              </div>
              <Button
                variant="secondary"
                className="border-danger text-danger hover:bg-bg-raised"
                onClick={() => setConfirmEndOpen(true)}
              >
                End Duo
              </Button>
            </div>
          </section>

          <InviteFriendDialog
            open={inviteOpen}
            friend={activeDuoProfile}
            onClose={() => setInviteOpen(false)}
            onSendInvite={handleSendInvite}
          />

          <ConfirmDialog
            open={confirmEndOpen}
            title={`End Duo with ${activeDuoProfile.nickname}?`}
            description="Your shared streak and Duo stats reset immediately, while match history stays. You remain ordinary friends. A 24-hour cooldown applies before choosing another Duo."
            confirmLabel="End Duo"
            cancelLabel="Keep Duo"
            onConfirm={async () => {
              if (isMockMode) {
                const res = endActiveDuo(activeDuoProfile.uid);
                if (res.ok) {
                  pushToast(
                    `Ended Duo with ${activeDuoProfile.nickname} (mock preview — streak reset)`,
                    "info",
                  );
                }
              } else {
                try {
                  if (isInThisDuoVoice) await leaveParty();
                  await endDuoMut.mutateAsync();
                  pushToast(`Ended Duo with ${activeDuoProfile.nickname}.`, "info");
                } catch (err) {
                  pushToast(
                    err instanceof DuoVerseApiError ? err.message : "Could not end Duo.",
                    "error",
                  );
                }
              }
              setConfirmEndOpen(false);
            }}
            onCancel={() => setConfirmEndOpen(false)}
          />
        </div>
      ) : (
        <section
          aria-labelledby="no-duo-heading"
          className="rounded-[var(--radius-xl)] border border-border-subtle bg-bg-surface p-6 text-center sm:p-10"
        >
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-bg-raised text-duo">
            <HeartHandshake className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 id="no-duo-heading" className="mt-4 text-xl font-bold text-text-primary">
            No Duo yet
          </h2>
          <p className="mx-auto mt-2 max-w-[44ch] text-sm leading-6 text-text-secondary">
            Pick one close friend as your Duo to track daily UTC play streaks and head-to-head
            results together. Duo invitations are separate from ordinary friend requests.
          </p>
          {cooldownUntilIso && (
            <p className="mt-2 text-xs font-medium text-warning">
              Duo cooldown active until {new Date(cooldownUntilIso).toLocaleString()}.
            </p>
          )}
          <p className="dv-mono mt-2 text-xs text-text-muted">Your ID: {myUid}</p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Button asChild className="bg-duo text-text-on-accent hover:opacity-90">
              <Link href={ROUTES.friends}>Choose a friend</Link>
            </Button>
            {isMockMode && previewEmpty && activeDuoProfile && (
              <Button variant="secondary" onClick={() => setPreviewEmpty(false)}>
                Return to active Duo preview
              </Button>
            )}
          </div>
        </section>
      )}

      {(mockIncoming.length > 0 ||
        mockOutgoing.length > 0 ||
        liveIncoming.length > 0 ||
        liveOutgoing.length > 0) && (
        <section
          aria-labelledby="pending-duo-heading"
          className="space-y-3 rounded-[var(--radius-lg)] bg-bg-surface p-5"
        >
          <SectionHeader id="pending-duo-heading" title="Pending Duo requests" />
          {liveIncoming.map((req) => (
            <div
              key={req.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-duo bg-bg-raised p-3"
            >
              <div className="flex items-center gap-3">
                <Avatar
                  avatar={req.from.avatar}
                  label={req.from.nickname}
                  size={40}
                  presence={req.from.presence}
                />
                <div>
                  <b className="block text-sm font-bold text-text-primary">{req.from.nickname}</b>
                  <span className="text-xs text-text-muted">Invited you to be their Duo</span>
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  className="bg-duo text-text-on-accent hover:opacity-90"
                  loading={acceptDuoMut.isPending}
                  onClick={async () => {
                    try {
                      await acceptDuoMut.mutateAsync(req.id);
                      pushToast(`${req.from.nickname} is now your Duo!`, "success");
                    } catch (err) {
                      pushToast(
                        err instanceof DuoVerseApiError ? err.message : "Could not accept Duo.",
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
                  loading={declineDuoMut.isPending}
                  onClick={async () => {
                    try {
                      await declineDuoMut.mutateAsync(req.id);
                      pushToast("Duo request declined.", "info");
                    } catch (err) {
                      pushToast(
                        err instanceof DuoVerseApiError ? err.message : "Could not decline Duo.",
                        "error",
                      );
                    }
                  }}
                >
                  Decline
                </Button>
              </div>
            </div>
          ))}

          {liveOutgoing.map((req) => (
            <div
              key={req.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] bg-bg-raised p-3"
            >
              <div className="flex items-center gap-3">
                <Avatar
                  avatar={req.from.avatar}
                  label={req.toUid}
                  size={40}
                  presence={req.from.presence}
                />
                <div>
                  <b className="dv-mono block text-sm font-bold text-text-primary">{req.toUid}</b>
                  <span className="text-xs text-text-muted">Waiting for Duo reply</span>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                loading={cancelDuoMut.isPending}
                onClick={async () => {
                  try {
                    await cancelDuoMut.mutateAsync(req.id);
                    pushToast("Cancelled Duo request.", "info");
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
          ))}

          {mockIncoming.map((person) => (
            <div
              key={person.uid}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-duo bg-bg-raised p-3"
            >
              <div className="flex items-center gap-3">
                <Avatar avatar={person.avatar} label={person.nickname} size={40} presence={person.presence} />
                <div>
                  <b className="block text-sm font-bold text-text-primary">{person.nickname}</b>
                  <span className="text-xs text-text-muted">Invited you to be their Duo</span>
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  className="bg-duo text-text-on-accent hover:opacity-90"
                  onClick={() => {
                    const res = acceptDuoReq(person.uid);
                    if (res.ok) {
                      setPreviewEmpty(false);
                      pushToast(`${person.nickname} is now your Duo (mock preview)`, "success");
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
                    const res = declineDuoReq(person.uid);
                    if (res.ok) pushToast("Duo request declined (mock preview)", "info");
                  }}
                >
                  Decline
                </Button>
              </div>
            </div>
          ))}

          {mockOutgoing.map((person) => (
            <div
              key={person.uid}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] bg-bg-raised p-3"
            >
              <div className="flex items-center gap-3">
                <Avatar avatar={person.avatar} label={person.nickname} size={40} presence={person.presence} />
                <div>
                  <b className="block text-sm font-bold text-text-primary">{person.nickname}</b>
                  <span className="text-xs text-text-muted">Waiting for Duo reply</span>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const res = cancelDuoReq(person.uid);
                  if (res.ok) pushToast("Cancelled Duo request (mock preview)", "info");
                }}
              >
                Cancel
              </Button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

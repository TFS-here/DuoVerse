"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Ban, Flag, Gamepad2, HeartHandshake, Lock, MessageSquare, UserMinus } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { MockNotice } from "@/components/shared/mock-notice";
import { ReportDialog } from "@/components/shared/report-dialog";
import { SectionHeader } from "@/components/shared/section-header";
import { StatusView } from "@/components/shared/status-view";
import { Button } from "@/components/ui/button";
import { canViewProfileBioAndStats } from "@/features/social/relationship";
import { InviteFriendDialog } from "@/features/social/components/invite-friend-dialog";
import { useOpenConversationMutation } from "@/features/messaging/hooks/use-messaging-queries";
import { mapMessagingError } from "@/features/messaging/messaging-logic";
import { DuoVerseApiError } from "@/lib/api/client";
import { GAME_REGISTRY } from "@/games/registry";
import { ROUTES } from "@/lib/constants/routes";
import { generatePreviewRoomCode } from "@/lib/utils/room-code";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useRoomSessionStore } from "@/stores/use-room-session-store";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import type { GameId, PlayerCard } from "@/types";

interface PlayerProfileByUidViewProps {
  uid: string;
}

export function PlayerProfileByUidView({ uid }: PlayerProfileByUidViewProps) {
  const router = useRouter();
  const openConversation = useOpenConversationMutation();
  const normalizedUid = decodeURIComponent(uid).toUpperCase();
  const selfUid = useMockAccountStore((s) => s.uid);

  const directory = useSocialStore((s) => s.directory);
  const relationships = useSocialStore((s) => s.relationships);
  const hasActiveDuo = useSocialStore((s) => s.hasActiveDuo);
  const sendFriendReq = useSocialStore((s) => s.sendFriendReq);
  const acceptFriendReq = useSocialStore((s) => s.acceptFriendReq);
  const declineFriendReq = useSocialStore((s) => s.declineFriendReq);
  const cancelFriendReq = useSocialStore((s) => s.cancelFriendReq);
  const unfriendPlayer = useSocialStore((s) => s.unfriendPlayer);
  const sendDuoReq = useSocialStore((s) => s.sendDuoReq);
  const cancelDuoReq = useSocialStore((s) => s.cancelDuoReq);
  const acceptDuoReq = useSocialStore((s) => s.acceptDuoReq);
  const declineDuoReq = useSocialStore((s) => s.declineDuoReq);
  const endActiveDuo = useSocialStore((s) => s.endActiveDuo);
  const block = useSocialStore((s) => s.block);
  const unblock = useSocialStore((s) => s.unblock);
  const submitReport = useSocialStore((s) => s.submitReport);

  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const initRoom = useRoomSessionStore((s) => s.initRoom);
  const pushToast = useToastStore((s) => s.push);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [confirmUnfriend, setConfirmUnfriend] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [confirmEndDuo, setConfirmEndDuo] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  if (normalizedUid === selfUid.toUpperCase()) {
    return (
      <StatusView
        headingLevel="h2"
        title="This is your profile"
        description="View and edit your bio, cover, and avatar from your profile screen."
        actionHref={ROUTES.me}
        actionLabel="Go to My profile"
      />
    );
  }

  const profile = directory[normalizedUid];

  // Stage 2 privacy rule: if player does not exist OR they blocked you, show "Player not found".
  if (!profile || profile.blockedMe) {
    return (
      <StatusView
        headingLevel="h2"
        code="404"
        title="Player not found"
        description="This profile isn’t available."
        actionHref={ROUTES.friendsFind}
        actionLabel="Find players"
      />
    );
  }

  const relationship = relationships[profile.uid] ?? "none";
  const showBioAndStats = canViewProfileBioAndStats(relationship);
  const selfHasDuo = hasActiveDuo();
  const canAskDuo = relationship === "friend" && !selfHasDuo && !profile.hasOtherDuo;

  const handleSendInvite = (friend: PlayerCard, gameId: GameId) => {
    const code = generatePreviewRoomCode();
    setActiveRoom({ code, gameId });
    initRoom(code, gameId);
    setInviteOpen(false);
    pushToast(
      `Invited ${friend.nickname} to ${GAME_REGISTRY[gameId].name} room ${code} (mock preview)`,
      "success",
    );
  };

  return (
    <div className="mx-auto max-w-[900px] space-y-6">
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link href={ROUTES.friends}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Friends
          </Link>
        </Button>
      </div>

      <MockNotice message="Relationship-aware privacy preview — bio and stats are hidden from non-friends, and match history is never shown on other players’ profiles. Real privacy enforcement requires the backend." />

      <section className="rounded-[var(--radius-xl)] bg-bg-surface p-6">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar
            avatar={profile.avatar}
            label={profile.nickname}
            size={64}
            presence={relationship === "blocked" ? "offline" : profile.presence}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[22px] font-bold leading-7 text-text-primary">
                {profile.nickname}
              </h2>
              {relationship === "duo" && (
                <span className="rounded-full bg-duo px-2.5 py-0.5 text-xs font-bold text-text-on-accent">
                  Duo
                </span>
              )}
              {relationship === "blocked" && (
                <span className="rounded-full border border-danger/60 px-2.5 py-0.5 text-xs font-semibold text-danger">
                  Blocked
                </span>
              )}
            </div>
            <p className="dv-mono mt-0.5 text-xs font-medium text-text-muted">
              {profile.uid} · Level {profile.level}
            </p>
          </div>
        </div>

        {/* Relationship-aware primary actions */}
        <div className="mt-5 flex flex-wrap gap-2">
          {relationship === "blocked" && (
            <Button
              variant="secondary"
              onClick={() => {
                const res = unblock(profile.uid);
                if (res.ok) pushToast(`Unblocked ${profile.nickname} (mock preview)`, "success");
              }}
            >
              Unblock
            </Button>
          )}

          {relationship === "none" && (
            <Button
              onClick={() => {
                const res = sendFriendReq(profile.uid);
                if (res.ok) pushToast(`Friend request sent to ${profile.nickname} (mock preview)`, "success");
              }}
            >
              Add friend
            </Button>
          )}

          {relationship === "request_sent" && (
            <Button
              variant="secondary"
              onClick={() => {
                const res = cancelFriendReq(profile.uid);
                if (res.ok) pushToast(`Cancelled request to ${profile.nickname} (mock preview)`, "info");
              }}
            >
              Cancel request
            </Button>
          )}

          {relationship === "request_received" && (
            <>
              <Button
                onClick={() => {
                  const res = acceptFriendReq(profile.uid);
                  if (res.ok) pushToast(`Accepted ${profile.nickname}’s friend request (mock preview)`, "success");
                }}
              >
                Accept request
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  const res = declineFriendReq(profile.uid);
                  if (res.ok) pushToast("Request declined (mock preview)", "info");
                }}
              >
                Decline
              </Button>
            </>
          )}

          {(relationship === "friend" ||
            relationship === "duo_sent" ||
            relationship === "duo_received" ||
            relationship === "duo") && (
            <>
              <Button onClick={() => setInviteOpen(true)}>
                <Gamepad2 className="h-4 w-4" aria-hidden="true" />
                Invite to play
              </Button>
              <Button
                variant="secondary"
                loading={openConversation.isPending}
                onClick={async () => {
                  try {
                    const detail = await openConversation.mutateAsync(profile.uid);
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

              {relationship === "friend" && (
                <Button
                  variant="secondary"
                  disabled={!canAskDuo}
                  title={
                    selfHasDuo
                      ? "You already have a Duo"
                      : profile.hasOtherDuo
                        ? "This player already has a Duo"
                        : "Ask to be Duo"
                  }
                  onClick={() => {
                    const res = sendDuoReq(profile.uid);
                    if (res.ok) {
                      pushToast(`Duo request sent to ${profile.nickname} (mock preview)`, "success");
                    } else {
                      pushToast(res.reason, "error");
                    }
                  }}
                >
                  <HeartHandshake className="h-4 w-4" aria-hidden="true" />
                  Ask to be Duo
                </Button>
              )}

              {relationship === "duo_sent" && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    const res = cancelDuoReq(profile.uid);
                    if (res.ok) pushToast("Duo request cancelled (mock preview)", "info");
                  }}
                >
                  Cancel Duo request
                </Button>
              )}

              {relationship === "duo_received" && (
                <>
                  <Button
                    onClick={() => {
                      const res = acceptDuoReq(profile.uid);
                      if (res.ok) pushToast(`${profile.nickname} is now your Duo (mock preview)`, "success");
                      else pushToast(res.reason, "error");
                    }}
                  >
                    Accept Duo
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      const res = declineDuoReq(profile.uid);
                      if (res.ok) pushToast("Duo request declined (mock preview)", "info");
                    }}
                  >
                    Decline Duo
                  </Button>
                </>
              )}

              {relationship === "duo" && (
                <Button variant="secondary" onClick={() => setConfirmEndDuo(true)}>
                  End Duo
                </Button>
              )}

              <Button variant="ghost" onClick={() => setConfirmUnfriend(true)}>
                <UserMinus className="h-4 w-4" aria-hidden="true" />
                Unfriend
              </Button>
            </>
          )}

          {/* Safety entry points */}
          <Button variant="ghost" onClick={() => setReportOpen(true)}>
            <Flag className="h-4 w-4" aria-hidden="true" />
            Report
          </Button>
          {relationship !== "blocked" && (
            <Button
              variant="ghost"
              onClick={() => setConfirmBlock(true)}
              className="text-danger hover:bg-bg-raised"
            >
              <Ban className="h-4 w-4" aria-hidden="true" />
              Block
            </Button>
          )}
        </div>

        {relationship === "friend" && (selfHasDuo || profile.hasOtherDuo) && (
          <p className="mt-3 text-xs text-text-muted">
            {selfHasDuo
              ? "Asking to be Duo is unavailable while you already have a Duo."
              : `${profile.nickname} already has a Duo.`}
          </p>
        )}
      </section>

      {/* Bio & Stats — strictly gated to friends & Duo */}
      {showBioAndStats ? (
        <div className="space-y-6">
          <section className="rounded-[var(--radius-lg)] bg-bg-surface p-5">
            <SectionHeader title="Bio" />
            <p className="text-sm leading-6 text-text-secondary">{profile.bio}</p>
          </section>

          <section className="space-y-3">
            <SectionHeader
              title="Game stats"
              action={<span className="text-xs text-text-muted">Match history stays private</span>}
            />
            <div className="grid gap-3 sm:grid-cols-3">
              {profile.stats.map((row) => (
                <div key={row.gameId} className="rounded-[var(--radius-lg)] bg-bg-surface p-4">
                  <h3 className="text-base font-semibold text-text-primary">
                    {GAME_REGISTRY[row.gameId].name}
                  </h3>
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-[var(--radius-sm)] bg-bg-raised p-2">
                      <dt className="text-xs text-text-muted">Wins</dt>
                      <dd className="dv-mono text-base font-semibold text-success">{row.wins}</dd>
                    </div>
                    <div className="rounded-[var(--radius-sm)] bg-bg-raised p-2">
                      <dt className="text-xs text-text-muted">Draws</dt>
                      <dd className="dv-mono text-base font-semibold text-text-primary">
                        {row.draws}
                      </dd>
                    </div>
                    <div className="rounded-[var(--radius-sm)] bg-bg-raised p-2">
                      <dt className="text-xs text-text-muted">Losses</dt>
                      <dd className="dv-mono text-base font-semibold text-text-secondary">
                        {row.losses}
                      </dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <section className="flex items-start gap-3 rounded-[var(--radius-lg)] bg-bg-surface p-5 text-sm text-text-secondary">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-text-muted" aria-hidden="true" />
          <p>
            Bio and game stats are only visible to friends. Match history is always private to the
            player.
          </p>
        </section>
      )}

      <InviteFriendDialog
        open={inviteOpen}
        friend={profile}
        onClose={() => setInviteOpen(false)}
        onSendInvite={handleSendInvite}
      />

      <ConfirmDialog
        open={confirmUnfriend}
        title={`Unfriend ${profile.nickname}?`}
        description="Ends any Duo; chat becomes read-only. (Mock preview)"
        confirmLabel="Unfriend"
        cancelLabel="Cancel"
        onConfirm={() => {
          const res = unfriendPlayer(profile.uid);
          if (res.ok) pushToast(`Unfriended ${profile.nickname} (mock preview)`, "info");
          setConfirmUnfriend(false);
        }}
        onCancel={() => setConfirmUnfriend(false)}
      />

      <ConfirmDialog
        open={confirmEndDuo}
        title="End Duo?"
        description="Your streak and Duo stats reset; match history stays. (Mock preview)"
        confirmLabel="End Duo"
        cancelLabel="Keep Duo"
        onConfirm={() => {
          const res = endActiveDuo(profile.uid);
          if (res.ok) pushToast(`Ended Duo with ${profile.nickname} (mock preview)`, "info");
          setConfirmEndDuo(false);
        }}
        onCancel={() => setConfirmEndDuo(false)}
      />

      <ConfirmDialog
        open={confirmBlock}
        title={`Block ${profile.nickname}?`}
        description="Removes friendship and Duo, and hides the chat. Note: client-side blocking is a mock UI preview only."
        confirmLabel="Block player"
        cancelLabel="Cancel"
        onConfirm={() => {
          const res = block(profile.uid);
          if (res.ok) pushToast(`Blocked ${profile.nickname} (mock preview)`, "info");
          setConfirmBlock(false);
        }}
        onCancel={() => setConfirmBlock(false)}
      />

      <ReportDialog
        open={reportOpen}
        targetName={profile.nickname}
        targetUid={profile.uid}
        allowBlockOption={relationship !== "blocked"}
        onClose={() => setReportOpen(false)}
        onSubmit={({ reason, note, alsoBlock }) => {
          submitReport({ targetUid: profile.uid, reason, note, alsoBlock });
          pushToast(
            alsoBlock
              ? `Report sent and ${profile.nickname} blocked (mock preview)`
              : "Report sent (mock preview)",
            "success",
          );
          setReportOpen(false);
        }}
      />
    </div>
  );
}

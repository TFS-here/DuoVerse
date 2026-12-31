"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Copy, LogOut, MessageSquare, Mic, MicOff, RotateCcw } from "lucide-react";
import {
  BOT_PLAYER_UID,
  ROOM_PRESET_PHRASE_MAP,
  type MatchOutcomeDTO,
  type RoomPresetPhraseId,
  type RoomStateDTO,
} from "@duoverse/contracts";
import { FocusLayout } from "@/components/layouts/focus-layout";
import { Avatar } from "@/components/shared/avatar";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import {
  FourInARowBoard3DDynamic,
  MemoryMatchBoard3DDynamic,
  TicTacToeBoard3DDynamic,
} from "@/components/shared/dynamic-3d";
import { ScrambleTicket } from "@/components/shared/scramble-ticket";
import { StatusView } from "@/components/shared/status-view";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import {
  MatchCelebration,
  MatchIntroBanner,
} from "@/features/room/components/match-celebration";
import {
  RoomChatPanel,
  RoomChatUnreadBadge,
  type RoomChatEntry,
  type RoomQuickPhraseOption,
} from "@/features/room/components/room-chat-panel";
import { FourInARowBoard } from "@/games/four-in-a-row/components/four-in-a-row-board";
import type { FourBoard, FourOutcome } from "@/games/four-in-a-row/engine";
import { MemoryMatchBoard } from "@/games/memory-match/components/memory-match-board";
import type { PublicMemoryCard } from "@/games/memory-match/engine";
import { GAME_REGISTRY, ROOM_SUPPORTED_GAME_IDS } from "@/games/registry";
import { TicTacToeBoard } from "@/games/tic-tac-toe/components/tic-tac-toe-board";
import type {
  PlayerSeat,
  TicTacToeBoard as TttBoard,
  TicTacToeOutcome,
} from "@/games/tic-tac-toe/engine";
import { DuoVerseApiError } from "@/lib/api/client";
import { fetchLiveRoom, joinLiveRoom, leaveLiveRoom } from "@/lib/api/games";
import { ROUTES } from "@/lib/constants/routes";
import { getRealtimeSocket } from "@/lib/socket/client";
import { copyToClipboard } from "@/lib/utils/clipboard";
import { validateRoomCode } from "@/lib/utils/room-code";
import { useVoiceSession } from "@/providers/voice-provider";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useToastStore } from "@/stores/use-toast-store";
import { useVoiceStore } from "@/stores/use-voice-store";
import type { GameId } from "@/types";
import { cn } from "@/lib/utils/cn";

const PRESET_ENTRIES = Object.entries(ROOM_PRESET_PHRASE_MAP) as Array<
  [RoomPresetPhraseId, string]
>;

const LIVE_QUICK_PHRASES: readonly RoomQuickPhraseOption[] = PRESET_ENTRIES.map(
  ([id, label]) => ({ id, label }),
);

function mapBoardOutcome(
  outcome: MatchOutcomeDTO,
  slots: RoomStateDTO["slots"],
): TicTacToeOutcome {
  if (!outcome) return null;
  if (outcome.type === "draw") return { type: "draw" };
  if (outcome.type === "void") return { type: "draw" };
  const winnerSeat: PlayerSeat = slots[0]?.player.uid === outcome.winnerUid ? 1 : 2;
  if (outcome.type === "win") {
    const [a, b, c] = outcome.line ?? [];
    return {
      type: "win",
      winner: winnerSeat,
      line:
        a !== undefined && b !== undefined && c !== undefined
          ? ([a, b, c] as const)
          : ([-1, -1, -1] as const),
    };
  }
  return { type: "forfeit", winner: winnerSeat };
}

function mapFourOutcome(
  outcome: MatchOutcomeDTO,
  slots: RoomStateDTO["slots"],
): FourOutcome {
  if (!outcome) return null;
  if (outcome.type === "draw" || outcome.type === "void") return { type: "draw" };
  const winnerSeat: PlayerSeat = slots[0]?.player.uid === outcome.winnerUid ? 1 : 2;
  if (outcome.type === "win") {
    const [a, b, c, d] = outcome.line ?? [];
    return {
      type: "win",
      winner: winnerSeat,
      line:
        a !== undefined && b !== undefined && c !== undefined && d !== undefined
          ? ([a, b, c, d] as const)
          : ([-1, -1, -1, -1] as const),
    };
  }
  return { type: "forfeit", winner: winnerSeat };
}

export function LiveRoomView({ rawCode }: { rawCode: string }) {
  const router = useRouter();
  const normalizedCode = rawCode.trim().toUpperCase();
  const codeError = validateRoomCode(normalizedCode);

  const authQuery = useAuthSession();
  const selfUid = authQuery.data?.user?.uid ?? "";

  const liveRoom = useRealtimeStore((s) =>
    s.liveRoom?.code === normalizedCode ? s.liveRoom : null,
  );
  const connectionStatus = useRealtimeStore((s) => s.connectionStatus);
  const roomChat = useRealtimeStore((s) => s.roomChat);
  const lastMatchEnded = useRealtimeStore((s) => s.lastMatchEnded);
  const applyRoomState = useRealtimeStore((s) => s.applyRoomState);
  const clearLiveRoom = useRealtimeStore((s) => s.clearLiveRoom);

  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const pushToast = useToastStore((s) => s.push);

  const { joinParty, leaveParty } = useVoiceSession();
  const voiceInParty = useVoiceStore((s) => s.inParty);
  const voicePartyId = useVoiceStore((s) => s.partyId);
  const voiceConnectionState = useVoiceStore((s) => s.connectionState);

  const [loadErrorState, setLoadErrorState] = useState<{ code: string; message: string } | null>(null);
  const [loadedCode, setLoadedCode] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [moveInFlight, setMoveInFlight] = useState(false);
  const [viewMode, setViewMode] = useState<"2d" | "3d">("2d");
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [chatRailOpen, setChatRailOpen] = useState(true);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [lastReadChatCount, setLastReadChatCount] = useState(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const joinedSocketRoomRef = useRef<string | null>(null);
  const moveInFlightRef = useRef(false);

  const loadError = loadErrorState?.code === normalizedCode ? loadErrorState.message : null;
  const loadingRoom = loadedCode !== normalizedCode && !liveRoom && !loadError;

  // Initial HTTP fetch/join so direct links & page refreshes recover authoritative room state.
  useEffect(() => {
    if (codeError || !selfUid) return;
    let cancelled = false;

    (async () => {
      try {
        let dto: RoomStateDTO;
        try {
          dto = await fetchLiveRoom(normalizedCode);
        } catch (err) {
          if (err instanceof DuoVerseApiError && err.details.status === 404) {
            throw err;
          }
          dto = await joinLiveRoom(normalizedCode);
        }

        const seated =
          dto.slots[0]?.player.uid === selfUid || dto.slots[1]?.player.uid === selfUid;
        if (!seated && dto.status === "waiting") {
          dto = await joinLiveRoom(normalizedCode);
        }
        if (cancelled) return;
        applyRoomState(dto);
        setActiveRoom({ code: dto.code, gameId: dto.gameId });
        setLoadErrorState(null);
      } catch (err) {
        if (cancelled) return;
        setLoadErrorState({
          code: normalizedCode,
          message:
            err instanceof DuoVerseApiError
              ? err.message
              : "Couldn't load this room. Check the code and try again.",
        });
      } finally {
        if (!cancelled) setLoadedCode(normalizedCode);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyRoomState, codeError, normalizedCode, selfUid, setActiveRoom]);

  // Subscribe to Socket.IO room updates once connected.
  useEffect(() => {
    if (codeError || !selfUid || connectionStatus !== "connected") return;
    if (joinedSocketRoomRef.current === normalizedCode) return;
    joinedSocketRoomRef.current = normalizedCode;

    const socket = getRealtimeSocket();
    void socket
      .emitWithAck<{ code: string; lastSeenVersion?: number }, { room: RoomStateDTO }>(
        "room:join",
        {
          code: normalizedCode,
          lastSeenVersion: useRealtimeStore.getState().lastSeenVersion,
        },
      )
      .then((ack) => {
        if (ack.ok) {
          applyRoomState(ack.data.room);
          setActiveRoom({ code: ack.data.room.code, gameId: ack.data.room.gameId });
        } else {
          joinedSocketRoomRef.current = null;
        }
      })
      .catch(() => {
        joinedSocketRoomRef.current = null;
      });
  }, [applyRoomState, codeError, connectionStatus, normalizedCode, selfUid, setActiveRoom]);

  useEffect(() => {
    if (connectionStatus !== "connected") {
      joinedSocketRoomRef.current = null;
    }
  }, [connectionStatus]);

  // Countdown tick derived from authoritative deadlineIso.
  useEffect(() => {
    if (!liveRoom?.deadlineIso || liveRoom.status !== "countdown") return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(timer);
  }, [liveRoom?.deadlineIso, liveRoom?.status]);

  const countdownLeft =
    liveRoom?.status === "countdown" && liveRoom.deadlineIso
      ? Math.max(0, Math.ceil((Date.parse(liveRoom.deadlineIso) - nowMs) / 1_000))
      : null;

  const selfSeat: PlayerSeat = useMemo(() => {
    if (!liveRoom) return 1;
    return liveRoom.slots[1]?.player.uid === selfUid ? 2 : 1;
  }, [liveRoom, selfUid]);

  if (codeError) {
    return (
      <StatusView
        headingLevel="h2"
        code="400"
        title="Invalid room code"
        description={codeError}
        actionHref={ROUTES.play}
        actionLabel="Back to Play"
      />
    );
  }

  if (!authQuery.isLoading && !selfUid) {
    return (
      <StatusView
        headingLevel="h2"
        title="Sign in to join this room"
        description="Log in with your DuoVerse account to play live online matches."
        actionHref={ROUTES.login}
        actionLabel="Log in"
      />
    );
  }

  if (loadingRoom && !liveRoom) {
    return (
      <div className="mx-auto max-w-[920px] space-y-4">
        <div className="dv-skeleton h-40 rounded-[var(--radius-xl)]" aria-busy="true" />
        <div className="dv-skeleton h-72 rounded-[var(--radius-xl)]" aria-busy="true" />
      </div>
    );
  }

  if (loadError || !liveRoom) {
    return (
      <StatusView
        headingLevel="h2"
        code="404"
        title="Room unavailable"
        description={loadError ?? "This room is closed or does not exist."}
        actionHref={ROUTES.play}
        actionLabel="Back to Play"
      />
    );
  }

  const game = GAME_REGISTRY[liveRoom.gameId];
  const isHost = liveRoom.hostUid === selfUid;
  const selfSlot = selfSeat === 1 ? liveRoom.slots[0] : liveRoom.slots[1];
  const peerSlot = selfSeat === 1 ? liveRoom.slots[1] : liveRoom.slots[0];
  const isBotRoom = Boolean(
    liveRoom.botDifficulty || peerSlot?.player.uid === BOT_PLAYER_UID,
  );
  const roomPartyId = `room:${liveRoom.code}`;
  const isInRoomVoice = voiceInParty && voicePartyId === roomPartyId;
  const isJoiningVoice = isInRoomVoice && voiceConnectionState === "connecting";

  const isPlaying = liveRoom.status === "playing" || liveRoom.status === "reconnecting";
  const match = liveRoom.match;
  const matchEndedSummary =
    match && lastMatchEnded && lastMatchEnded.matchId === match.id
      ? lastMatchEnded
      : null;
  const isMyTurn = Boolean(match && match.turnUid === selfUid && !match.outcome);

  const resyncRoomNow = async (): Promise<boolean> => {
    try {
      if (useRealtimeStore.getState().connectionStatus === "connected") {
        const ack = await getRealtimeSocket().emitWithAck<
          { code: string; lastSeenVersion: number },
          { room: RoomStateDTO }
        >("room:resync", {
          code: normalizedCode,
          lastSeenVersion: useRealtimeStore.getState().lastSeenVersion,
        });
        if (ack.ok) {
          applyRoomState(ack.data.room);
          return true;
        }
      }
      const dto = await fetchLiveRoom(normalizedCode);
      applyRoomState(dto);
      return true;
    } catch {
      return false;
    }
  };

  const getLatestVersion = () => {
    const rt = useRealtimeStore.getState();
    return rt.liveRoom?.code === liveRoom.code ? rt.liveRoom.version : liveRoom.version;
  };

  const emitReady = async (ready: boolean) => {
    setBusyAction(true);
    try {
      const ack = await getRealtimeSocket().emitWithAck("room:ready", {
        code: liveRoom.code,
        ready,
        expectedVersion: getLatestVersion(),
      });
      if (!ack.ok) {
        if (ack.error.code === "VERSION_CONFLICT") {
          const synced = await resyncRoomNow();
          pushToast(
            synced ? "Room updated — please try again." : ack.error.message,
            synced ? "info" : "error",
          );
        } else {
          pushToast(ack.error.message, "error");
        }
      }
    } finally {
      setBusyAction(false);
    }
  };

  const emitSelectGame = async (nextGameId: GameId) => {
    if (!isHost || liveRoom.status !== "waiting") return;
    setBusyAction(true);
    try {
      const ack = await getRealtimeSocket().emitWithAck("room:select_game", {
        code: liveRoom.code,
        gameId: nextGameId,
        expectedVersion: getLatestVersion(),
      });
      if (!ack.ok) {
        if (ack.error.code === "VERSION_CONFLICT") {
          const synced = await resyncRoomNow();
          pushToast(
            synced ? "Room updated — please try again." : ack.error.message,
            synced ? "info" : "error",
          );
        } else {
          pushToast(ack.error.message, "error");
        }
      }
    } finally {
      setBusyAction(false);
    }
  };

  const emitAction = async (
    action:
      | { type: "ttt_place"; cell: number }
      | { type: "four_drop"; col: number }
      | { type: "memory_flip"; index: number },
  ) => {
    if (!match || !isMyTurn || match.pendingMismatch || moveInFlightRef.current) return;
    moveInFlightRef.current = true;
    setMoveInFlight(true);
    try {
      const sentVersion = getLatestVersion();
      const ack = await getRealtimeSocket().emitWithAck<unknown, { version: number }>(
        "match:action",
        {
          code: liveRoom.code,
          matchId: match.id,
          gameId: match.gameId,
          expectedVersion: sentVersion,
          idempotencyKey: crypto.randomUUID(),
          action,
        },
      );
      if (!ack.ok) {
        if (ack.error.code === "VERSION_CONFLICT") {
          const synced = await resyncRoomNow();
          pushToast(
            synced ? "Board synced with the server." : ack.error.message,
            synced ? "info" : "error",
          );
        } else {
          pushToast(ack.error.message, "error");
        }
      } else if (ack.data.version > sentVersion + 1) {
        void resyncRoomNow();
      }
    } finally {
      moveInFlightRef.current = false;
      setMoveInFlight(false);
    }
  };

  const emitRematch = async () => {
    if (!match) return;
    setBusyAction(true);
    try {
      const ack = await getRealtimeSocket().emitWithAck("match:rematch_vote", {
        code: liveRoom.code,
        matchId: match.id,
        wantsRematch: !(selfSlot?.wantsRematch ?? false),
      });
      if (!ack.ok) pushToast(ack.error.message, "error");
    } finally {
      setBusyAction(false);
    }
  };

  const emitPresetChat = async (phraseId: RoomPresetPhraseId) => {
    const ack = await getRealtimeSocket().emitWithAck("room:chat_send", {
      code: liveRoom.code,
      phraseId,
    });
    if (!ack.ok) pushToast(ack.error.message, "error");
  };

  const emitTextChat = async (text: string) => {
    const ack = await getRealtimeSocket().emitWithAck("room:chat_send", {
      code: liveRoom.code,
      text,
    });
    if (!ack.ok) pushToast(ack.error.message, "error");
  };

  const liveChatEntries: RoomChatEntry[] = roomChat.map((msg) => ({
    id: msg.id,
    senderName: msg.senderName,
    text: msg.text,
    isSelf: msg.senderUid === selfUid,
    timestampLabel: msg.createdAtIso
      ? new Date(msg.createdAtIso).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "",
    avatar:
      msg.senderUid === selfUid ? selfSlot?.player.avatar : peerSlot?.player.avatar,
  }));

  const unreadMobileCount = mobileChatOpen
    ? 0
    : Math.max(
        0,
        liveChatEntries
          .slice(lastReadChatCount)
          .filter((entry) => !entry.isSelf).length,
      );

  const handleOpenMobileChat = () => {
    setLastReadChatCount(liveChatEntries.length);
    setMobileChatOpen(true);
  };

  const liveChatPanel = (
    <RoomChatPanel
      messages={liveChatEntries}
      quickPhrases={LIVE_QUICK_PHRASES}
      onSendPhrase={(phraseId) => void emitPresetChat(phraseId as RoomPresetPhraseId)}
      onSendText={(text) => void emitTextChat(text)}
      freeTextEnabled
      disabled={connectionStatus !== "connected"}
      peerName={peerSlot?.player.nickname}
      peerPresence={peerSlot ? (peerSlot.connected ? "online" : "offline") : undefined}
      peerAvatar={peerSlot?.player.avatar}
      onCollapse={
        isPlaying || liveRoom.status === "countdown" || liveRoom.status === "result"
          ? () => setChatRailOpen(false)
          : undefined
      }
    />
  );

  const handleLeave = async () => {
    setConfirmLeaveOpen(false);
    try {
      if (isInRoomVoice) await leaveParty();
      await getRealtimeSocket().emitWithAck("room:leave", { code: liveRoom.code });
    } catch {
      await leaveLiveRoom(liveRoom.code).catch(() => {});
    }
    clearLiveRoom();
    setActiveRoom(null);
    router.push(ROUTES.play);
  };

  const mainStage = (
    <div className="flex flex-col gap-4">
      {/* Room Header */}
      <section className="dv-surface flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-xl)] p-4 sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold text-text-primary">{game.name}</h2>
            <span className="dv-ticket rounded-[var(--radius-sm)] px-2.5 py-0.5 text-xs font-medium text-text-primary">
              <ScrambleTicket value={liveRoom.code} />
            </span>
            <span className="rounded-full border border-border-subtle px-2 py-0.5 text-xs font-medium capitalize text-text-secondary">
              {liveRoom.status}
            </span>
          </div>
          <p className="mt-1 text-xs text-text-muted">
            {isBotRoom
              ? `Solo vs DuoBot (${liveRoom.botDifficulty ?? "medium"}) · XP counts toward daily cap`
              : connectionStatus === "connected"
                ? "Live server-authoritative room"
                : `Realtime status: ${connectionStatus}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isBotRoom ? (
            <span className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-border-subtle bg-bg-raised px-3 text-xs font-semibold capitalize text-text-primary">
              <Bot className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              Bot · {liveRoom.botDifficulty ?? "medium"}
            </span>
          ) : (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  const ok = await copyToClipboard(liveRoom.code);
                  pushToast(
                    ok ? `Copied room code ${liveRoom.code}` : "Couldn't copy room code.",
                    ok ? "success" : "error",
                  );
                }}
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy code
              </Button>
              <Button
                size="sm"
                variant={isInRoomVoice ? "secondary" : "primary"}
                loading={isJoiningVoice}
                onClick={() => {
                  if (isInRoomVoice) {
                    void leaveParty();
                  } else {
                    void joinParty({
                      partyId: roomPartyId,
                      roomType: "room",
                      peerFallback: peerSlot?.player ?? null,
                    });
                  }
                }}
              >
                {isInRoomVoice ? (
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
            </>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="text-danger hover:bg-bg-raised"
            onClick={() => setConfirmLeaveOpen(true)}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Leave
          </Button>
        </div>
      </section>

      {/* Player Slots */}
      <section className="grid grid-cols-2 gap-2 sm:gap-3">
        {[0, 1].map((idx) => {
          const slot = liveRoom.slots[idx];
          const isMe = slot?.player.uid === selfUid;
          const activeTurn = Boolean(isPlaying && match && slot && match.turnUid === slot.player.uid);
          return (
            <div
              key={idx}
              className={cn(
                "flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] border bg-bg-surface p-2.5 sm:flex-nowrap sm:gap-3 sm:p-4",
                activeTurn ? "border-primary shadow-brand-glow" : "border-border-subtle",
              )}
            >
              {slot ? (
                <>
                  <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                    <span className="shrink-0 sm:hidden">
                      <Avatar
                        avatar={slot.player.avatar}
                        label={slot.player.nickname}
                        size={32}
                        presence={slot.connected ? "online" : "offline"}
                      />
                    </span>
                    <span className="hidden shrink-0 sm:inline-flex">
                      <Avatar
                        avatar={slot.player.avatar}
                        label={slot.player.nickname}
                        size={40}
                        presence={slot.connected ? "online" : "offline"}
                      />
                    </span>
                    <div className="min-w-0">
                      <b className="block truncate text-[13px] font-bold leading-4 text-text-primary sm:text-sm sm:leading-5">
                        {slot.player.nickname} {isMe ? "(You)" : ""}
                      </b>
                      <span className="dv-mono hidden truncate text-xs text-text-muted sm:block">
                        {slot.player.uid === BOT_PLAYER_UID
                          ? `Server AI · Seat ${idx + 1}`
                          : `${slot.player.uid} · Seat ${idx + 1}`}
                      </span>
                      <span className="block truncate text-[11px] text-text-muted sm:hidden">
                        {slot.player.uid === BOT_PLAYER_UID
                          ? `AI · Seat ${idx + 1}`
                          : `Seat ${idx + 1}`}
                      </span>
                    </div>
                  </div>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-semibold sm:px-2.5 sm:text-xs",
                      slot.ready
                        ? "bg-success text-text-on-accent"
                        : "bg-bg-raised text-text-secondary",
                    )}
                  >
                    {liveRoom.status === "result"
                      ? slot.wantsRematch
                        ? "Rematch?"
                        : "Done"
                      : slot.ready
                        ? "Ready"
                        : "Waiting"}
                  </span>
                </>
              ) : (
                <div className="text-xs text-text-muted sm:text-sm">
                  Waiting for opponent — code{" "}
                  <b className="dv-mono text-text-primary">{liveRoom.code}</b>
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* Waiting Room Controls */}
      {liveRoom.status === "waiting" && (
        <section className="space-y-4 rounded-[var(--radius-xl)] bg-bg-surface p-5">
          {isHost && (
            <div className="flex flex-wrap gap-2">
              {ROOM_SUPPORTED_GAME_IDS.map((id) => (
                <Button
                  key={id}
                  size="sm"
                  variant={liveRoom.gameId === id ? "primary" : "secondary"}
                  disabled={busyAction}
                  onClick={() => void emitSelectGame(id)}
                >
                  {GAME_REGISTRY[id].name}
                </Button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-text-secondary">
              {isBotRoom
                ? "DuoBot is ready. Click Ready to start your match!"
                : peerSlot
                  ? "Both players are here. Click Ready to start!"
                  : "Waiting for a second player to join."}
            </p>
            <Button
              size="lg"
              variant={selfSlot?.ready ? "secondary" : "primary"}
              loading={busyAction}
              disabled={!peerSlot}
              onClick={() => void emitReady(!(selfSlot?.ready ?? false))}
            >
              {selfSlot?.ready ? "Cancel ready" : "Ready"}
            </Button>
          </div>
        </section>
      )}

      {/* Countdown */}
      {liveRoom.status === "countdown" && (
        <section className="dv-surface rounded-[var(--radius-xl)] p-8 text-center">
          <p className="text-sm font-medium text-text-muted">Match starting in</p>
          <p
            key={countdownLeft ?? 3}
            className="dv-mono dv-enter mt-2 text-5xl font-semibold text-primary"
          >
            {countdownLeft ?? 3}
          </p>
        </section>
      )}

      {/* Active Game Board */}
      {match && (isPlaying || liveRoom.status === "result") && (
        <section className="space-y-4 rounded-[var(--radius-xl)] bg-bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" aria-live="polite" className="text-sm font-bold text-text-primary">
              {liveRoom.status === "result" && match.outcome
                ? match.outcome.type === "draw"
                  ? "Draw!"
                  : match.outcome.type === "void"
                    ? "Match voided."
                    : match.outcome.winnerUid === selfUid
                      ? "You won!"
                      : `${peerSlot?.player.nickname ?? "Opponent"} won!`
                : match.pendingMismatch
                  ? "Revealing mismatch…"
                  : isMyTurn
                    ? "Your turn"
                    : `${peerSlot?.player.nickname ?? "Opponent"}'s turn`}
            </p>
            <div className="flex items-center gap-2">
              {match.gameId === "memory-match" && match.scores && (
                <span className="dv-mono text-xs font-semibold text-text-secondary">
                  Score: {match.scores[0]} – {match.scores[1]}
                </span>
              )}
              <div
                role="group"
                aria-label="Board view mode"
                className="inline-flex rounded-[var(--radius-sm)] border border-border-subtle bg-bg-raised p-0.5"
              >
                {(["2d", "3d"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={viewMode === mode}
                    onClick={() => setViewMode(mode)}
                    className={cn(
                      "min-h-[30px] rounded-[6px] px-2.5 text-xs font-semibold uppercase transition-colors",
                      viewMode === mode
                        ? "bg-[var(--cta-bg)] text-text-on-accent"
                        : "text-text-secondary hover:text-text-primary",
                    )}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mx-auto max-w-[490px]">
            {match.gameId === "tic-tac-toe" &&
              (viewMode === "3d" ? (
                <TicTacToeBoard3DDynamic
                  board={match.board as TttBoard}
                  outcome={mapBoardOutcome(match.outcome, liveRoom.slots)}
                  activeSeat={match.turnUid === liveRoom.slots[0]?.player.uid ? 1 : 2}
                  disabled={!isMyTurn || !isPlaying || moveInFlight}
                  onSelectCell={(cell) => void emitAction({ type: "ttt_place", cell })}
                />
              ) : (
                <TicTacToeBoard
                  board={match.board as TttBoard}
                  outcome={mapBoardOutcome(match.outcome, liveRoom.slots)}
                  activeSeat={match.turnUid === liveRoom.slots[0]?.player.uid ? 1 : 2}
                  disabled={!isMyTurn || !isPlaying || moveInFlight}
                  onSelectCell={(cell) => void emitAction({ type: "ttt_place", cell })}
                />
              ))}
            {match.gameId === "four-in-a-row" &&
              (viewMode === "3d" ? (
                <FourInARowBoard3DDynamic
                  board={match.board as FourBoard}
                  outcome={mapFourOutcome(match.outcome, liveRoom.slots)}
                  activeSeat={match.turnUid === liveRoom.slots[0]?.player.uid ? 1 : 2}
                  lastMoveIndex={null}
                  disabled={!isMyTurn || !isPlaying || moveInFlight}
                  onSelectColumn={(col) => void emitAction({ type: "four_drop", col })}
                />
              ) : (
                <FourInARowBoard
                  board={match.board as FourBoard}
                  outcome={mapFourOutcome(match.outcome, liveRoom.slots)}
                  activeSeat={match.turnUid === liveRoom.slots[0]?.player.uid ? 1 : 2}
                  lastMoveIndex={null}
                  disabled={!isMyTurn || !isPlaying || moveInFlight}
                  onSelectColumn={(col) => void emitAction({ type: "four_drop", col })}
                />
              ))}
            {match.gameId === "memory-match" &&
              (viewMode === "3d" ? (
                <MemoryMatchBoard3DDynamic
                  cards={match.board as PublicMemoryCard[]}
                  p1Name={liveRoom.slots[0]?.player.nickname ?? "Player 1"}
                  p2Name={liveRoom.slots[1]?.player.nickname ?? "Player 2"}
                  disabled={!isMyTurn || !isPlaying || Boolean(match.pendingMismatch) || moveInFlight}
                  onFlipCard={(index) => void emitAction({ type: "memory_flip", index })}
                />
              ) : (
                <MemoryMatchBoard
                  cards={match.board as PublicMemoryCard[]}
                  p1Name={liveRoom.slots[0]?.player.nickname ?? "Player 1"}
                  p2Name={liveRoom.slots[1]?.player.nickname ?? "Player 2"}
                  disabled={!isMyTurn || !isPlaying || Boolean(match.pendingMismatch) || moveInFlight}
                  onFlipCard={(index) => void emitAction({ type: "memory_flip", index })}
                />
              ))}
          </div>

          {liveRoom.status === "result" && (
            <div className="space-y-3 pt-2 text-center">
              {matchEndedSummary && (
                <div className="mx-auto max-w-md rounded-[var(--radius-md)] border border-border-subtle bg-bg-raised px-4 py-2.5">
                  <p className="dv-mono text-sm font-semibold text-primary">
                    +{matchEndedSummary.xpAwardedForYou} XP earned
                    <span className="ml-2 text-xs font-medium text-text-secondary">
                      · Lv. {matchEndedSummary.newLevel}
                    </span>
                  </p>
                  {isBotRoom && matchEndedSummary.botXpCapped && (
                    <p className="mt-1 text-xs text-text-secondary">
                      Daily bot XP cap reached (150/day). Keep playing for fun, or play friends for unlimited XP.
                    </p>
                  )}
                  {isBotRoom &&
                    !matchEndedSummary.botXpCapped &&
                    matchEndedSummary.botDailyXpRemaining !== undefined && (
                      <p className="mt-1 text-xs text-text-muted">
                        {matchEndedSummary.botDailyXpRemaining} bot XP remaining today (UTC).
                      </p>
                    )}
                </div>
              )}
              <div className="flex flex-wrap justify-center gap-3">
                <Button loading={busyAction} onClick={() => void emitRematch()}>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  {isBotRoom
                    ? "Play again"
                    : selfSlot?.wantsRematch
                      ? "Cancel rematch"
                      : "Play again"}
                </Button>
                <Button variant="secondary" asChild>
                  <Link href={ROUTES.play}>Back to Play</Link>
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      <MatchIntroBanner
        matchKey={isPlaying && match ? `intro-${match.id}` : null}
        p1Name={liveRoom.slots[0]?.player.nickname ?? "Player 1"}
        p2Name={liveRoom.slots[1]?.player.nickname ?? "Player 2"}
        gameName={game.name}
      />

      <MatchCelebration
        celebrateKey={liveRoom.status === "result" && match?.outcome ? `res-${match.id}` : null}
        outcome={
          match?.outcome
            ? match.outcome.type === "draw"
              ? "draw"
              : match.outcome.type === "void"
                ? "void"
                : match.outcome.winnerUid === selfUid
                  ? "win"
                  : "loss"
            : null
        }
        winnerLabel={
          match?.outcome && (match.outcome.type === "win" || match.outcome.type === "forfeit")
            ? match.outcome.winnerUid === selfUid
              ? "You"
              : (peerSlot?.player.nickname ?? "Opponent")
            : undefined
        }
      />

      <ConfirmDialog
        open={confirmLeaveOpen}
        title="Leave room?"
        description={
          isPlaying
            ? "Leaving during an active match forfeits the game."
            : "You can return later if the room is still open."
        }
        confirmLabel="Leave room"
        cancelLabel="Stay"
        onConfirm={() => void handleLeave()}
        onCancel={() => setConfirmLeaveOpen(false)}
      />

      <Dialog
        open={mobileChatOpen}
        onOpenChange={(open) => {
          setMobileChatOpen(open);
          if (!open) setLastReadChatCount(liveChatEntries.length);
        }}
      >
        <DialogContent className="flex h-[min(82dvh,640px)] flex-col overflow-hidden p-0 sm:h-[600px] sm:w-[420px]">
          <DialogHeader className="shrink-0 border-b border-border-subtle px-4 py-3.5 pr-12">
            <DialogTitle>Room chat</DialogTitle>
            <DialogDescription className="mt-0.5 text-xs">
              Type a message, pick an emoji, or tap a quick phrase.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1">
            <RoomChatPanel
              messages={liveChatEntries}
              quickPhrases={LIVE_QUICK_PHRASES}
              onSendPhrase={(phraseId) => void emitPresetChat(phraseId as RoomPresetPhraseId)}
              onSendText={(text) => void emitTextChat(text)}
              freeTextEnabled
              disabled={connectionStatus !== "connected"}
              peerName={peerSlot?.player.nickname}
              peerPresence={peerSlot ? (peerSlot.connected ? "online" : "offline") : undefined}
              peerAvatar={peerSlot?.player.avatar}
              showHeader={false}
              inModal
            />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );

  if (isPlaying || liveRoom.status === "countdown" || liveRoom.status === "result") {
    return (
      <FocusLayout
        title={game.name}
        subtitle={isBotRoom ? `vs DuoBot · ${liveRoom.botDifficulty ?? "medium"}` : `Room ${liveRoom.code}`}
        onExitClick={() => setConfirmLeaveOpen(true)}
        statusBadge={
          <span className="hidden rounded-full border border-border-subtle bg-bg-surface px-2.5 py-1 text-xs font-medium text-text-secondary sm:inline-block">
            {isBotRoom
              ? "Bot match"
              : connectionStatus === "connected"
                ? "Live match"
                : connectionStatus}
          </span>
        }
        headerRight={
          !isBotRoom ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={handleOpenMobileChat}
              className="lg:hidden"
              aria-label={
                unreadMobileCount > 0
                  ? `Open room chat, ${unreadMobileCount} unread`
                  : "Open room chat"
              }
            >
              <MessageSquare className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">Chat</span>
              <RoomChatUnreadBadge count={unreadMobileCount} />
            </Button>
          ) : undefined
        }
        sidePanel={!isBotRoom ? liveChatPanel : undefined}
        sidePanelOpen={!isBotRoom && chatRailOpen}
        onToggleSidePanel={!isBotRoom ? () => setChatRailOpen(true) : undefined}
      >
        {mainStage}
      </FocusLayout>
    );
  }

  if (isBotRoom) {
    return <div className="mx-auto max-w-[820px]">{mainStage}</div>;
  }

  return (
    <div className="mx-auto grid max-w-[1120px] gap-6 lg:grid-cols-[minmax(0,1fr)_364px] lg:items-start">
      <div className="min-w-0">{mainStage}</div>
      <div className="h-[440px] overflow-hidden rounded-[var(--radius-xl)] border border-border-subtle shadow-card lg:sticky lg:top-[calc(var(--topbar)+20px)] lg:h-[min(620px,calc(100dvh-var(--topbar)-var(--activity)-56px))]">
        {liveChatPanel}
      </div>
    </div>
  );
}

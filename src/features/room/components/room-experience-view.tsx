"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  MessageSquare,
  RotateCcw,
  Share2,
} from "lucide-react";
import { FocusLayout } from "@/components/layouts/focus-layout";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import {
  FourInARowBoard3DDynamic,
  MemoryMatchBoard3DDynamic,
  TicTacToeBoard3DDynamic,
} from "@/components/shared/dynamic-3d";
import { MatchPlate } from "@/components/shared/match-plate";
import { MockNotice } from "@/components/shared/mock-notice";
import { PlayerSlot } from "@/components/shared/player-slot";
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
import {
  RoomChatPanel,
  RoomChatUnreadBadge,
} from "@/features/room/components/room-chat-panel";
import {
  BOT_AVATAR_CONFIG,
  BOT_DISPLAY_NAMES,
  BOT_PLAYER_UID,
  type BotDifficulty,
} from "@duoverse/contracts";
import { BOT_XP_REWARDS, DAILY_BOT_XP_CAP } from "@duoverse/game-engines";
import { FourInARowBoard } from "@/games/four-in-a-row/components/four-in-a-row-board";
import { pickBotColumn, pickSimulatedColumn } from "@/games/four-in-a-row/engine";
import { MemoryMatchBoard } from "@/games/memory-match/components/memory-match-board";
import {
  formatPairsCount,
  pickBotCardFlip,
  pickSimulatedCardFlip,
  projectPublicCards,
} from "@/games/memory-match/engine";
import { GAME_REGISTRY, ROOM_SUPPORTED_GAME_IDS } from "@/games/registry";
import { TicTacToeBoard } from "@/games/tic-tac-toe/components/tic-tac-toe-board";
import { pickBotMove, pickSimulatedMove, type PlayerSeat } from "@/games/tic-tac-toe/engine";
import { ROUTES } from "@/lib/constants/routes";
import { copyToClipboard } from "@/lib/utils/clipboard";
import { validateRoomCode } from "@/lib/utils/room-code";
import { MOCK_PLAYERS } from "@/mocks/fixtures/home";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useRoomSessionStore } from "@/stores/use-room-session-store";
import { useToastStore } from "@/stores/use-toast-store";
import type { PlayerCard } from "@/types";
import { cn } from "@/lib/utils/cn";

interface RoomExperienceViewProps {
  rawCode: string;
}

export function RoomExperienceView({ rawCode }: RoomExperienceViewProps) {
  const router = useRouter();
  const normalizedCode = rawCode.trim().toUpperCase();
  const codeValidationError = validateRoomCode(normalizedCode);

  const accountNickname = useMockAccountStore((s) => s.nickname);
  const accountUid = useMockAccountStore((s) => s.uid);
  const accountAvatar = useMockAccountStore((s) => s.avatar);
  const accountLevel = useMockAccountStore((s) => s.level);

  const hostPlayer: PlayerCard = useMemo(
    () => ({
      uid: accountUid,
      nickname: accountNickname,
      avatar: accountAvatar,
      level: accountLevel,
      presence: "online",
    }),
    [accountAvatar, accountLevel, accountNickname, accountUid],
  );

  const roomCode = useRoomSessionStore((s) => s.code);
  const gameId = useRoomSessionStore((s) => s.gameId);
  const status = useRoomSessionStore((s) => s.status);
  const mode = useRoomSessionStore((s) => s.mode);
  const botDifficulty = useRoomSessionStore((s) => s.botDifficulty);
  const memoryBotKnownFaces = useRoomSessionStore((s) => s.memoryBotKnownFaces);
  const hostReady = useRoomSessionStore((s) => s.hostReady);
  const countdownSeconds = useRoomSessionStore((s) => s.countdownSeconds);
  const chatMessages = useRoomSessionStore((s) => s.chatMessages);
  const tttState = useRoomSessionStore((s) => s.tttState);
  const fourState = useRoomSessionStore((s) => s.fourState);
  const memoryState = useRoomSessionStore((s) => s.memoryState);
  const lastMoveError = useRoomSessionStore((s) => s.lastMoveError);

  const initRoom = useRoomSessionStore((s) => s.initRoom);
  const setGameId = useRoomSessionStore((s) => s.setGameId);
  const setMode = useRoomSessionStore((s) => s.setMode);
  const setBotDifficulty = useRoomSessionStore((s) => s.setBotDifficulty);
  const toggleHostReady = useRoomSessionStore((s) => s.toggleHostReady);
  const tickCountdown = useRoomSessionStore((s) => s.tickCountdown);
  const playTttMove = useRoomSessionStore((s) => s.playTttMove);
  const playFourDrop = useRoomSessionStore((s) => s.playFourDrop);
  const flipMemoryCard = useRoomSessionStore((s) => s.flipMemoryCard);
  const resolveMemoryMismatch = useRoomSessionStore((s) => s.resolveMemoryMismatch);
  const forfeitMatch = useRoomSessionStore((s) => s.forfeitMatch);
  const rematch = useRoomSessionStore((s) => s.rematch);
  const restartLocalMatch = useRoomSessionStore((s) => s.restartLocalMatch);
  const returnToWaitingRoom = useRoomSessionStore((s) => s.returnToWaitingRoom);
  const addChatMessage = useRoomSessionStore((s) => s.addChatMessage);
  const leaveRoom = useRoomSessionStore((s) => s.leaveRoom);

  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const pushToast = useToastStore((s) => s.push);

  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [chatRailOpen, setChatRailOpen] = useState(true);
  const [lastReadChatCount, setLastReadChatCount] = useState(0);
  const [viewMode, setViewMode] = useState<"2d" | "3d">("2d");
  const [turnSeconds, setTurnSeconds] = useState(30);
  const [politeAlert, setPoliteAlert] = useState("");
  const announcedTenRef = useRef<string>("");
  const timeoutHandledRef = useRef<string>("");

  const game = GAME_REGISTRY[gameId];
  const turnTimerDefault = game.turnTimerSeconds || 30;

  const activeTurn: PlayerSeat =
    gameId === "four-in-a-row"
      ? fourState.turn
      : gameId === "memory-match"
        ? memoryState.turn
        : tttState.turn;

  const activeMoveCount =
    gameId === "four-in-a-row"
      ? fourState.moveCount
      : gameId === "memory-match"
        ? memoryState.moveCount
        : tttState.moveCount;

  const activeStarter: PlayerSeat =
    gameId === "four-in-a-row"
      ? fourState.startingPlayer
      : gameId === "memory-match"
        ? memoryState.startingPlayer
        : tttState.startingPlayer;

  const activeOutcome =
    gameId === "four-in-a-row"
      ? fourState.outcome
      : gameId === "memory-match"
        ? memoryState.outcome
        : tttState.outcome;

  const turnKey = `${gameId}-${activeMoveCount}-${activeTurn}`;

  const opponentPlayer: PlayerCard = useMemo(
    () =>
      mode === "local_2p"
        ? {
            uid: "LOCAL-P2",
            nickname: "Player 2",
            avatar: MOCK_PLAYERS.rafi.avatar,
            level: 1,
            presence: "online",
          }
        : {
            uid: BOT_PLAYER_UID,
            nickname: BOT_DISPLAY_NAMES[botDifficulty],
            avatar: { ...BOT_AVATAR_CONFIG },
            level: 1,
            presence: "online",
          },
    [botDifficulty, mode],
  );

  // Initialize mock room session when landing directly on a valid /room/[code].
  useEffect(() => {
    if (codeValidationError) return;
    if (roomCode !== normalizedCode) {
      initRoom(normalizedCode, gameId);
      setActiveRoom({ code: normalizedCode, gameId });
    }
  }, [codeValidationError, gameId, initRoom, normalizedCode, roomCode, setActiveRoom]);

  // Warn before accidental browser refresh/tab close during an active match.
  useEffect(() => {
    if (status !== "playing" && status !== "countdown") return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [status]);

  // 3-second countdown transition -> playing.
  useEffect(() => {
    if (status !== "countdown") return;
    const timer = window.setTimeout(() => {
      tickCountdown();
    }, 1_000);
    return () => window.clearTimeout(timer);
  }, [status, countdownSeconds, tickCountdown]);

  // Memory Match: flip mismatched cards back after 1 second (per Stage 5).
  useEffect(() => {
    if (status !== "playing" || gameId !== "memory-match" || !memoryState.pendingMismatch) {
      return;
    }
    const timer = window.setTimeout(() => {
      resolveMemoryMismatch();
    }, 1_000);
    return () => window.clearTimeout(timer);
  }, [status, gameId, memoryState.pendingMismatch, resolveMemoryMismatch]);

  // Keep browser tab title aligned with lobby vs active match.
  useEffect(() => {
    if (codeValidationError) return;
    document.title =
      status === "waiting"
        ? `Waiting room · ${normalizedCode} · DuoVerse`
        : `${game.name} · ${normalizedCode} · DuoVerse`;
  }, [codeValidationError, game.name, normalizedCode, status]);

  // Reset turn timer & clear stale 10s announcement whenever turn or game changes.
  useEffect(() => {
    if (status !== "playing") return;
    const timer = window.setTimeout(() => {
      setTurnSeconds(turnTimerDefault);
      setPoliteAlert("");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [status, turnKey, turnTimerDefault]);

  // Pure countdown tick (no store side effects inside React state updater).
  useEffect(() => {
    if (status !== "playing" || (gameId === "memory-match" && memoryState.pendingMismatch)) {
      return;
    }
    const interval = window.setInterval(() => {
      setTurnSeconds((prev) => Math.max(0, prev - 1));
    }, 1_000);
    return () => window.clearInterval(interval);
  }, [status, turnKey, gameId, memoryState.pendingMismatch]);

  // Single polite 10s announcement per turn (never every second).
  useEffect(() => {
    if (status !== "playing" || turnSeconds !== 10) return;
    if (announcedTenRef.current === turnKey) return;
    announcedTenRef.current = turnKey;
    const timer = window.setTimeout(() => {
      setPoliteAlert("10 seconds left");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [status, turnSeconds, turnKey]);

  // Single-fire timeout fallback per turn across all 3 games.
  useEffect(() => {
    if (status !== "playing" || turnSeconds > 0) return;
    if (timeoutHandledRef.current === turnKey) return;
    timeoutHandledRef.current = turnKey;

    if (gameId === "four-in-a-row") {
      const col = pickSimulatedColumn(fourState.board, fourState.turn);
      if (col !== null) playFourDrop(col, fourState.turn);
      return;
    }
    if (gameId === "memory-match") {
      if (memoryState.pendingMismatch) return;
      const cardIdx = pickSimulatedCardFlip(memoryState);
      if (cardIdx !== null) flipMemoryCard(cardIdx, memoryState.turn);
      return;
    }
    const cell = pickSimulatedMove(tttState.board, tttState.turn);
    if (cell !== null) playTttMove(cell, tttState.turn);
  }, [
    status,
    turnSeconds,
    turnKey,
    gameId,
    tttState.board,
    tttState.turn,
    fourState.board,
    fourState.turn,
    memoryState,
    playTttMove,
    playFourDrop,
    flipMemoryCard,
  ]);

  // Difficulty-scaled DuoBot move for all 3 games in local preview mode.
  useEffect(() => {
    if (status !== "playing" || mode !== "simulated_peer" || activeTurn !== 2) return;
    if (gameId === "memory-match" && memoryState.pendingMismatch) return;

    const timer = window.setTimeout(() => {
      if (gameId === "four-in-a-row") {
        const col = pickBotColumn(fourState.board, 2, botDifficulty);
        if (col !== null) playFourDrop(col, 2);
      } else if (gameId === "memory-match") {
        const cardIdx = pickBotCardFlip(memoryState, memoryBotKnownFaces, botDifficulty);
        if (cardIdx !== null) flipMemoryCard(cardIdx, 2);
      } else {
        const cell = pickBotMove(tttState.board, 2, botDifficulty);
        if (cell !== null) playTttMove(cell, 2);
      }
    }, 550);
    return () => window.clearTimeout(timer);
  }, [
    status,
    mode,
    botDifficulty,
    gameId,
    activeTurn,
    tttState.board,
    fourState.board,
    memoryState,
    memoryBotKnownFaces,
    playTttMove,
    playFourDrop,
    flipMemoryCard,
  ]);

  if (codeValidationError) {
    return (
      <StatusView
        headingLevel="h2"
        code="INVALID CODE"
        title="Room code isn’t valid"
        description={codeValidationError}
        actionHref={ROUTES.play}
        actionLabel="Back to Play"
      />
    );
  }

  const handleCopyCode = async () => {
    const ok = await copyToClipboard(normalizedCode);
    pushToast(
      ok ? `Copied ${normalizedCode}` : "Couldn’t copy. Select the code instead.",
      ok ? "success" : "error",
    );
  };

  const handleShareLink = async () => {
    const url =
      typeof window !== "undefined" ? `${window.location.origin}/room/${normalizedCode}` : "";
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: `Join DuoVerse room ${normalizedCode}`, url });
        return;
      } catch {
        // Fall through to clipboard copy.
      }
    }
    const ok = await copyToClipboard(url || normalizedCode);
    pushToast(
      ok ? "Copied invite link (mock preview)" : "Couldn’t copy link.",
      ok ? "success" : "error",
    );
  };

  const unreadMobileCount = mobileChatOpen
    ? 0
    : Math.max(
        0,
        chatMessages
          .slice(lastReadChatCount)
          .filter((msg) => !msg.isSelf && msg.kind !== "system" && msg.senderName !== "System")
          .length,
      );

  const handleOpenMobileChat = () => {
    setLastReadChatCount(chatMessages.length);
    setMobileChatOpen(true);
  };

  const handleSendPhrase = (_phraseId: string, label: string) => {
    addChatMessage(hostPlayer.nickname, label, true, { avatar: hostPlayer.avatar });
  };

  const handleSendText = (text: string) => {
    addChatMessage(hostPlayer.nickname, text, true, { avatar: hostPlayer.avatar });
  };

  const handleExitRoomConfirmed = () => {
    setConfirmLeaveOpen(false);
    if (status === "playing" || status === "countdown") {
      forfeitMatch(1);
      pushToast("Left match — counted as a loss (mock preview)", "info");
      return;
    }
    leaveRoom();
    setActiveRoom(null);
    pushToast("You left the room (mock preview)", "info");
    router.push(ROUTES.play);
  };

  const canHumanAct =
    status === "playing" && (mode === "local_2p" || activeTurn === 1);

  const handleTttCell = (index: number) => {
    if (!canHumanAct) return;
    playTttMove(index, mode === "local_2p" ? tttState.turn : 1);
  };

  const handleFourColumn = (col: number) => {
    if (!canHumanAct) return;
    playFourDrop(col, mode === "local_2p" ? fourState.turn : 1);
  };

  const handleMemoryFlip = (index: number) => {
    if (!canHumanAct || memoryState.pendingMismatch) return;
    flipMemoryCard(index, mode === "local_2p" ? memoryState.turn : 1);
  };

  // FocusLayout for countdown -> playing -> result
  if (status === "countdown" || status === "playing" || status === "result") {
    const isMyTurn = mode === "local_2p" || activeTurn === 1;
    const statusHeadline =
      status === "countdown"
        ? `Starting in ${countdownSeconds}…`
        : activeOutcome?.type === "win"
          ? activeOutcome.winner === 1
            ? mode === "local_2p"
              ? `${hostPlayer.nickname} won`
              : "You won"
            : `${opponentPlayer.nickname} won`
          : activeOutcome?.type === "forfeit"
            ? activeOutcome.winner === 1
              ? "You won by forfeit"
              : "Match forfeited"
            : activeOutcome?.type === "draw"
              ? "Draw"
              : gameId === "memory-match" && memoryState.pendingMismatch
                ? "No match — flipping back…"
                : mode === "local_2p"
                  ? `${activeTurn === 1 ? hostPlayer.nickname : opponentPlayer.nickname}’s turn`
                  : isMyTurn
                    ? "Your turn"
                    : `Waiting for ${opponentPlayer.nickname}`;

    const chatPanel = (
      <RoomChatPanel
        messages={chatMessages}
        onSendPhrase={handleSendPhrase}
        onSendText={handleSendText}
        freeTextEnabled
        peerName={opponentPlayer.nickname}
        peerPresence={opponentPlayer.presence}
        peerAvatar={opponentPlayer.avatar}
        onCollapse={() => setChatRailOpen(false)}
      />
    );

    const p1ScoreLabel =
      gameId === "memory-match" ? formatPairsCount(memoryState.scores[0]) : undefined;
    const p2ScoreLabel =
      gameId === "memory-match" ? formatPairsCount(memoryState.scores[1]) : undefined;

    return (
      <FocusLayout
        title={game.name}
        subtitle={`Room ${normalizedCode}`}
        onExitClick={() => {
          if (status === "result") {
            returnToWaitingRoom();
            return;
          }
          setConfirmLeaveOpen(true);
        }}
        exitLabel={status === "result" ? "Lobby" : "Leave"}
        statusBadge={
          <span className="hidden rounded-full border border-border-subtle bg-bg-surface px-2.5 py-1 text-xs font-medium text-text-secondary sm:inline-block">
            {mode === "local_2p" ? "Local 2P preview" : "Simulated peer"}
          </span>
        }
        headerRight={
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
        }
        sidePanel={chatPanel}
        sidePanelOpen={chatRailOpen}
        onToggleSidePanel={() => setChatRailOpen(true)}
      >
        <div className="flex flex-col gap-4">
          <MockNotice
            message={
              mode === "local_2p"
                ? "Local pass-and-play preview — both seats are controlled on this screen. Scores and XP are simulated."
                : "Simulated multiplayer preview — your opponent is local mock logic, not a real remote player."
            }
          />

          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            <MatchPlate
              player={hostPlayer}
              seat={1}
              active={status === "playing" && activeTurn === 1}
              symbolKind={gameId === "four-in-a-row" ? "disc" : "mark"}
              label={
                p1ScoreLabel ??
                (status === "playing" && activeTurn === 1
                  ? mode === "local_2p"
                    ? "Active turn"
                    : "Your turn"
                  : "Waiting")
              }
              timerSeconds={status === "playing" ? turnSeconds : undefined}
            />
            <MatchPlate
              player={opponentPlayer}
              seat={2}
              active={status === "playing" && activeTurn === 2}
              symbolKind={gameId === "four-in-a-row" ? "disc" : "mark"}
              label={
                p2ScoreLabel ??
                (status === "playing" && activeTurn === 2
                  ? mode === "local_2p"
                    ? "Active turn"
                    : "Thinking…"
                  : "Waiting")
              }
              timerSeconds={status === "playing" ? turnSeconds : undefined}
            />
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <div
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="text-center font-display text-[22px] font-bold leading-7 text-text-primary sm:text-[26px] sm:leading-8"
            >
              {statusHeadline}
            </div>
            {status !== "countdown" && (
              <div
                role="group"
                aria-label="Board view mode"
                className="inline-flex rounded-[var(--radius-sm)] border border-border-subtle bg-bg-raised p-0.5"
              >
                {(["2d", "3d"] as const).map((nextMode) => (
                  <button
                    key={nextMode}
                    type="button"
                    aria-pressed={viewMode === nextMode}
                    onClick={() => setViewMode(nextMode)}
                    className={cn(
                      "min-h-[30px] rounded-[6px] px-2.5 text-xs font-semibold uppercase transition-colors",
                      viewMode === nextMode
                        ? "bg-[var(--cta-bg)] text-text-on-accent"
                        : "text-text-secondary hover:text-text-primary",
                    )}
                  >
                    {nextMode}
                  </button>
                ))}
              </div>
            )}
          </div>
          {politeAlert && (
            <span className="sr-only" aria-live="polite" aria-atomic="true">
              {politeAlert}
            </span>
          )}

          {status === "countdown" ? (
            <div className="mx-auto max-w-[384px] space-y-4 rounded-[var(--radius-xl)] bg-bg-surface p-6 text-center">
              <p className="text-sm text-text-secondary">
                {gameId === "four-in-a-row"
                  ? "You play solid cyan discs · "
                  : gameId === "memory-match"
                    ? "Match pairs to earn another turn · "
                    : "You play X · "}
                {activeStarter === 1 ? hostPlayer.nickname : opponentPlayer.nickname} starts first.
              </p>
              <div className="dv-mono text-[48px] font-semibold leading-none text-primary">
                {countdownSeconds}
              </div>
              <Button variant="secondary" onClick={returnToWaitingRoom}>
                Cancel and return to lobby
              </Button>
            </div>
          ) : gameId === "four-in-a-row" ? (
            viewMode === "3d" ? (
              <FourInARowBoard3DDynamic
                board={fourState.board}
                outcome={fourState.outcome}
                activeSeat={fourState.turn}
                lastMoveIndex={fourState.lastMoveIndex}
                disabled={!canHumanAct}
                onSelectColumn={handleFourColumn}
              />
            ) : (
              <FourInARowBoard
                board={fourState.board}
                outcome={fourState.outcome}
                activeSeat={fourState.turn}
                lastMoveIndex={fourState.lastMoveIndex}
                disabled={!canHumanAct}
                onSelectColumn={handleFourColumn}
              />
            )
          ) : gameId === "memory-match" ? (
            viewMode === "3d" ? (
              <MemoryMatchBoard3DDynamic
                cards={projectPublicCards(memoryState)}
                p1Name={hostPlayer.nickname}
                p2Name={opponentPlayer.nickname}
                disabled={!canHumanAct || memoryState.pendingMismatch}
                onFlipCard={handleMemoryFlip}
              />
            ) : (
              <MemoryMatchBoard
                cards={projectPublicCards(memoryState)}
                p1Name={hostPlayer.nickname}
                p2Name={opponentPlayer.nickname}
                disabled={!canHumanAct || memoryState.pendingMismatch}
                onFlipCard={handleMemoryFlip}
              />
            )
          ) : viewMode === "3d" ? (
            <TicTacToeBoard3DDynamic
              board={tttState.board}
              outcome={tttState.outcome}
              activeSeat={tttState.turn}
              disabled={!canHumanAct}
              onSelectCell={handleTttCell}
            />
          ) : (
            <TicTacToeBoard
              board={tttState.board}
              outcome={tttState.outcome}
              activeSeat={tttState.turn}
              disabled={!canHumanAct}
              onSelectCell={handleTttCell}
            />
          )}

          {lastMoveError && status === "playing" && (
            <p role="alert" className="text-center text-sm font-medium text-danger">
              {lastMoveError}
            </p>
          )}

          {status === "playing" && (
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" variant="ghost" onClick={restartLocalMatch}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Restart round
              </Button>
            </div>
          )}

          {status === "result" && (
            <section
              aria-label="Match result"
              className="mx-auto max-w-[480px] rounded-[var(--radius-xl)] border border-border-subtle bg-bg-surface p-6 text-center"
            >
              {gameId === "memory-match" && activeOutcome?.type !== "forfeit" && (
                <p className="dv-mono mb-2 text-sm font-semibold text-text-primary">
                  {hostPlayer.nickname} {memoryState.scores[0]} — {memoryState.scores[1]}{" "}
                  {opponentPlayer.nickname}
                </p>
              )}
              <p className="text-xs font-medium text-text-muted">
                Preview result — final XP and win records are server-authoritative in production.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-3">
                <Button size="lg" onClick={rematch}>
                  Rematch
                </Button>
                <Button size="lg" variant="secondary" onClick={returnToWaitingRoom}>
                  Change game
                </Button>
                <Button asChild size="lg" variant="ghost">
                  <Link href={ROUTES.home}>Home</Link>
                </Button>
              </div>
            </section>
          )}
        </div>

        {/* Mobile Chat Bottom Sheet */}
        <Dialog
          open={mobileChatOpen}
          onOpenChange={(open) => {
            setMobileChatOpen(open);
            if (!open) setLastReadChatCount(chatMessages.length);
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
                messages={chatMessages}
                onSendPhrase={handleSendPhrase}
                onSendText={handleSendText}
                freeTextEnabled
                peerName={opponentPlayer.nickname}
                peerPresence={opponentPlayer.presence}
                peerAvatar={opponentPlayer.avatar}
                showHeader={false}
                inModal
              />
            </div>
          </DialogContent>
        </Dialog>

        <ConfirmDialog
          open={confirmLeaveOpen}
          title="Leave match?"
          description="Leaving an active match counts as a loss."
          confirmLabel="Leave match"
          cancelLabel="Keep playing"
          onConfirm={handleExitRoomConfirmed}
          onCancel={() => setConfirmLeaveOpen(false)}
        />
      </FocusLayout>
    );
  }

  // Waiting room state (inside AppShell)
  const canReadyUp = true;

  return (
    <div className="mx-auto flex max-w-[1120px] flex-col gap-5">
      <MockNotice message="Simulated local waiting room — typed messages & emojis work locally here; no live remote server is connected." />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_364px] lg:items-start">
        <div className="flex flex-col gap-5">
          {/* Code card */}
          <section className="dv-surface flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-xl)] p-5">
            <div>
              <span className="text-xs font-medium text-text-muted">Room code</span>
              <b className="dv-ticket mt-1 inline-block rounded-[var(--radius-sm)] px-3 py-1 text-[26px] font-semibold leading-8 text-text-primary sm:text-[30px] sm:leading-9">
                <ScrambleTicket value={normalizedCode} />
              </b>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={handleCopyCode}>
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy
              </Button>
              <Button variant="secondary" onClick={handleShareLink}>
                <Share2 className="h-4 w-4" aria-hidden="true" />
                Share link
              </Button>
            </div>
          </section>

          {/* Host game selector */}
          <section className="rounded-[var(--radius-lg)] bg-bg-surface p-5">
            <h2 className="text-base font-bold text-text-primary">Game</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {ROOM_SUPPORTED_GAME_IDS.map((id) => {
                const entry = GAME_REGISTRY[id];
                const selected = gameId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setGameId(id)}
                    className={cn(
                      "inline-flex min-h-[44px] items-center gap-2 rounded-[var(--radius-md)] border px-3.5 text-sm font-semibold transition-colors",
                      selected
                        ? "border-primary bg-bg-raised text-text-primary shadow-[inset_0_0_0_1px_var(--primary)]"
                        : "border-border-subtle bg-transparent text-text-secondary hover:bg-bg-raised",
                    )}
                  >
                    {selected && <Check className="h-4 w-4 text-primary" aria-hidden="true" />}
                    <span>{entry.name}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 border-t border-border-subtle pt-4">
              <span className="block text-xs font-medium text-text-muted">Preview mode</span>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={mode === "simulated_peer"}
                  onClick={() => setMode("simulated_peer")}
                  className={cn(
                    "min-h-[40px] rounded-full border px-3.5 text-xs font-semibold",
                    mode === "simulated_peer"
                      ? "border-primary bg-primary text-text-on-accent"
                      : "border-border-strong text-text-secondary hover:bg-bg-raised",
                  )}
                >
                  Vs DuoBot ({botDifficulty})
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "local_2p"}
                  onClick={() => setMode("local_2p")}
                  className={cn(
                    "min-h-[40px] rounded-full border px-3.5 text-xs font-semibold",
                    mode === "local_2p"
                      ? "border-primary bg-primary text-text-on-accent"
                      : "border-border-strong text-text-secondary hover:bg-bg-raised",
                  )}
                >
                  Local 2-player (pass &amp; play)
                </button>
              </div>
              {mode === "simulated_peer" && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {(["easy", "medium", "hard"] as const satisfies readonly BotDifficulty[]).map(
                    (diff) => (
                      <button
                        key={diff}
                        type="button"
                        aria-pressed={botDifficulty === diff}
                        onClick={() => setBotDifficulty(diff)}
                        className={cn(
                          "min-h-[34px] rounded-full border px-3 text-xs font-semibold capitalize transition-colors",
                          botDifficulty === diff
                            ? "border-primary bg-bg-raised text-text-primary shadow-[inset_0_0_0_1px_var(--primary)]"
                            : "border-border-subtle text-text-secondary hover:bg-bg-raised",
                        )}
                      >
                        {diff}
                      </button>
                    ),
                  )}
                  <span className="dv-mono text-[11px] text-text-muted">
                    +{BOT_XP_REWARDS[botDifficulty].win} win XP · {DAILY_BOT_XP_CAP}/day cap
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Player slots */}
          <section className="space-y-3 rounded-[var(--radius-lg)] bg-bg-surface p-5">
            <h2 className="text-base font-bold text-text-primary">Players</h2>
            <PlayerSlot player={hostPlayer} isHost isSelf ready={hostReady} />
            <PlayerSlot player={opponentPlayer} ready />
          </section>

          {/* Lobby actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button variant="secondary" onClick={() => setConfirmLeaveOpen(true)}>
              Leave room
            </Button>

            <Button
              size="lg"
              disabled={!canReadyUp}
              variant={hostReady ? "secondary" : "primary"}
              onClick={toggleHostReady}
            >
              {hostReady ? "Not ready" : "Ready"}
            </Button>
          </div>
        </div>

        <div className="overflow-hidden rounded-[var(--radius-xl)] border border-border-subtle shadow-card lg:sticky lg:top-[calc(var(--topbar)+20px)] lg:h-[min(620px,calc(100dvh-var(--topbar)-var(--activity)-56px))]">
          <RoomChatPanel
            messages={chatMessages}
            onSendPhrase={handleSendPhrase}
            onSendText={handleSendText}
            freeTextEnabled
            peerName={opponentPlayer.nickname}
            peerPresence={opponentPlayer.presence}
            peerAvatar={opponentPlayer.avatar}
            className="h-[440px] lg:h-full"
          />
        </div>
      </div>

      <ConfirmDialog
        open={confirmLeaveOpen}
        title="Leave room?"
        description={`You’ll leave room ${normalizedCode} and return to the Play library.`}
        confirmLabel="Leave room"
        cancelLabel="Stay in room"
        onConfirm={handleExitRoomConfirmed}
        onCancel={() => setConfirmLeaveOpen(false)}
      />
    </div>
  );
}

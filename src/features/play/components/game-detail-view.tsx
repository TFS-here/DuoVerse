"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, ViewTransition } from "react";
import { ArrowLeft, Bot, Hash, Loader2, Plus, Search, X } from "lucide-react";
import type { BotDifficulty, MatchmakingQueueStatusDTO } from "@duoverse/contracts";
import { BOT_XP_REWARDS, DAILY_BOT_XP_CAP } from "@duoverse/game-engines";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { CountUp } from "@/components/shared/count-up";
import { GameOrbitPreview3DDynamic } from "@/components/shared/dynamic-3d";
import { EmptyState } from "@/components/shared/empty-state";
import { MagneticButton } from "@/components/shared/magnetic-button";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { StatusView } from "@/components/shared/status-view";
import { Button } from "@/components/ui/button";
import { useMatchHistoryQuery } from "@/features/realtime/hooks/use-games-queries";
import { GAME_REGISTRY, isCatalogGameId } from "@/games/registry";
import { DuoVerseApiError } from "@/lib/api/client";
import { createLiveRoom } from "@/lib/api/games";
import { isMockMode } from "@/lib/env";
import { ROUTES } from "@/lib/constants/routes";
import { getRealtimeSocket } from "@/lib/socket/client";
import { generatePreviewRoomCode } from "@/lib/utils/room-code";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useOverlayStore } from "@/stores/use-overlay-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useRoomSessionStore } from "@/stores/use-room-session-store";
import { useToastStore } from "@/stores/use-toast-store";
import type { GameId } from "@/types";
import { cn } from "@/lib/utils/cn";

const BOT_DIFFICULTIES: readonly { id: BotDifficulty; label: string }[] = [
  { id: "easy", label: "Easy" },
  { id: "medium", label: "Medium" },
  { id: "hard", label: "Hard" },
];

interface GameDetailViewProps {
  gameId: string;
}

export function GameDetailView({ gameId }: GameDetailViewProps) {
  const router = useRouter();
  const statsList = useMockAccountStore((s) => s.stats);
  const activeRoom = useInviteBannerStore((s) => s.activeRoom);
  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const openJoinCode = useOverlayStore((s) => s.openJoinCode);
  const initRoom = useRoomSessionStore((s) => s.initRoom);
  const leaveRoom = useRoomSessionStore((s) => s.leaveRoom);
  const pushToast = useToastStore((s) => s.push);
  const connectionStatus = useRealtimeStore((s) => s.connectionStatus);
  const matchmaking = useRealtimeStore((s) => s.matchmaking);
  const matchedRoom = useRealtimeStore((s) => s.matchedRoom);
  const setMatchmakingStatus = useRealtimeStore((s) => s.setMatchmakingStatus);
  const setMatchedRoom = useRealtimeStore((s) => s.setMatchedRoom);
  const liveHistoryQuery = useMatchHistoryQuery({ limit: 50 });

  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [confirmBotReplaceOpen, setConfirmBotReplaceOpen] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);
  const [botBusy, setBotBusy] = useState(false);
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>("medium");

  // Auto-navigate when Socket.IO matchmaking pairs us with an opponent.
  useEffect(() => {
    if (isMockMode || !matchedRoom || matchedRoom.gameId !== gameId) return;
    const targetCode = matchedRoom.code;
    setMatchedRoom(null);
    setMatchmakingStatus({ status: "idle" });
    setActiveRoom({ code: targetCode, gameId: matchedRoom.gameId });
    pushToast(`Matched with ${matchedRoom.opponentName}! Joining room ${targetCode}…`, "success");
    router.push(ROUTES.room(targetCode));
  }, [gameId, matchedRoom, pushToast, router, setActiveRoom, setMatchedRoom, setMatchmakingStatus]);

  if (!isCatalogGameId(gameId)) {
    return (
      <StatusView
        headingLevel="h2"
        code="404"
        title="Game not found"
        description="That game ID isn’t in the DuoVerse library."
        actionHref={ROUTES.play}
        actionLabel="Back to Play"
      />
    );
  }

  const game = GAME_REGISTRY[gameId];
  if (game.status === "coming_soon") {
    return (
      <StatusView
        headingLevel="h2"
        code="COMING SOON"
        title={`${game.name} isn’t open yet`}
        description="This game is planned for a future release after the first three board games launch."
        actionHref={ROUTES.play}
        actionLabel="Back to Play"
      />
    );
  }

  const mockGameStats = statsList.find((row) => row.gameId === game.id);
  const liveItemsForGame = (liveHistoryQuery.data?.items ?? []).filter(
    (entry) => entry.gameId === game.id,
  );
  const gameStats = isMockMode
    ? mockGameStats
    : liveItemsForGame.length > 0
      ? {
          wins: liveItemsForGame.filter((entry) => entry.result === "won").length,
          draws: liveItemsForGame.filter((entry) => entry.result === "draw").length,
          losses: liveItemsForGame.filter((entry) => entry.result === "lost").length,
        }
      : undefined;

  const isSearchingThisGame =
    !isMockMode && matchmaking.status === "queued" && matchmaking.gameId === game.id;

  const handleFindOpponent = async () => {
    if (isMockMode || queueBusy) return;
    if (connectionStatus !== "connected") {
      pushToast("Connect to realtime first (check login and reload).", "error");
      return;
    }
    setQueueBusy(true);
    try {
      const ack = await getRealtimeSocket().emitWithAck<
        { gameId: GameId },
        MatchmakingQueueStatusDTO
      >("matchmaking:join", { gameId: game.id as GameId });
      if (!ack.ok) {
        pushToast(ack.error.message, "error");
        return;
      }
      setMatchmakingStatus(ack.data);
      if (ack.data.status === "queued") {
        pushToast(`Searching for a ${game.name} opponent…`, "info");
      }
    } finally {
      setQueueBusy(false);
    }
  };

  const handleCancelSearch = async () => {
    if (queueBusy) return;
    setQueueBusy(true);
    try {
      await getRealtimeSocket()
        .emitWithAck("matchmaking:cancel", {})
        .catch(() => {});
      setMatchmakingStatus({ status: "idle" });
      pushToast("Matchmaking cancelled", "info");
    } finally {
      setQueueBusy(false);
    }
  };

  const startNewRoom = async (selectedBotDifficulty?: BotDifficulty) => {
    const typedGameId = game.id as GameId;
    if (isMockMode) {
      const code = generatePreviewRoomCode();
      setActiveRoom({ code, gameId: typedGameId });
      leaveRoom();
      initRoom(code, typedGameId, selectedBotDifficulty);
      pushToast(
        selectedBotDifficulty
          ? `${game.name} vs DuoBot (${selectedBotDifficulty}) started (mock preview)`
          : `${game.name} room ${code} created (mock preview)`,
        "success",
      );
      router.push(ROUTES.room(code));
      return;
    }
    if (selectedBotDifficulty) setBotBusy(true);
    try {
      const room = await createLiveRoom(typedGameId, selectedBotDifficulty);
      useRealtimeStore.getState().applyRoomState(room);
      setActiveRoom({ code: room.code, gameId: room.gameId });
      pushToast(
        selectedBotDifficulty
          ? `${game.name} vs DuoBot (${selectedBotDifficulty}) ready`
          : `${game.name} room ${room.code} created`,
        "success",
      );
      router.push(ROUTES.room(room.code));
    } catch (err) {
      pushToast(
        err instanceof DuoVerseApiError ? err.message : "Could not create room.",
        "error",
      );
    } finally {
      if (selectedBotDifficulty) setBotBusy(false);
    }
  };

  const handleCreateRoom = () => {
    if (activeRoom) {
      setConfirmReplaceOpen(true);
      return;
    }
    void startNewRoom();
  };

  const handlePlayVsBot = () => {
    if (activeRoom) {
      setConfirmBotReplaceOpen(true);
      return;
    }
    void startNewRoom(botDifficulty);
  };

  const botReward = BOT_XP_REWARDS[botDifficulty];

  return (
    <div className="mx-auto max-w-[1000px] space-y-6">
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link href={ROUTES.play} transitionTypes={["nav-back"]}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            All games
          </Link>
        </Button>
      </div>

      <section className="dv-surface grid overflow-hidden rounded-[var(--radius-xl)] sm:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <ViewTransition name={`game-art-${game.id}`} share="dv-vt-morph" default="none">
          <GameOrbitPreview3DDynamic gameId={game.artKey} className="h-full" />
        </ViewTransition>
        <div className="flex flex-col justify-center p-5 sm:p-7">
          <span className="dv-mono text-xs text-text-muted">
            {game.playersLabel} · {game.roundLengthLabel}
          </span>
          <h2 className="mt-1.5 font-display text-[24px] font-semibold leading-8 tracking-[-0.02em] text-text-primary sm:text-[28px] sm:leading-9">
            {game.name}
          </h2>
          <p className="mt-2 text-sm leading-5 text-text-secondary sm:text-base sm:leading-6">
            {game.description}
          </p>

          {isMockMode && game.status === "preview_only" && (
            <MockNotice
              className="mt-4"
              message={`${game.name} gameplay arrives in Milestone 5. You can create a waiting room preview now, or play Tic Tac Toe today.`}
            />
          )}

          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:gap-3">
            <MagneticButton className="w-full sm:w-auto">
              <Button size="lg" className="w-full sm:w-auto" onClick={handleCreateRoom}>
                <Plus className="h-5 w-5" aria-hidden="true" />
                Create room
              </Button>
            </MagneticButton>
            {!isMockMode &&
              (isSearchingThisGame ? (
                <Button
                  size="lg"
                  variant="secondary"
                  className="w-full sm:w-auto"
                  loading={queueBusy}
                  onClick={() => void handleCancelSearch()}
                >
                  <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  Searching… Cancel
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  size="lg"
                  variant="secondary"
                  className="w-full sm:w-auto"
                  loading={queueBusy}
                  onClick={() => void handleFindOpponent()}
                >
                  <Search className="h-5 w-5" aria-hidden="true" />
                  Find opponent
                </Button>
              ))}
            <Button size="lg" variant="secondary" className="w-full sm:w-auto" onClick={openJoinCode}>
              <Hash className="h-5 w-5" aria-hidden="true" />
              Join with code
            </Button>
          </div>

          <div className="mt-4 rounded-[var(--radius-lg)] border border-border-subtle bg-bg-raised/70 p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Practice &amp; level up vs DuoBot</span>
              </div>
              <span className="dv-mono text-[11px] text-text-muted">
                +{botReward.win} win · +{botReward.draw} draw · +{botReward.loss} loss XP
              </span>
            </div>

            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div
                role="group"
                aria-label="Bot difficulty"
                className="inline-flex w-full rounded-[var(--radius-sm)] border border-border-subtle bg-bg-surface p-0.5 sm:w-auto"
              >
                {BOT_DIFFICULTIES.map((diff) => (
                  <button
                    key={diff.id}
                    type="button"
                    aria-pressed={botDifficulty === diff.id}
                    onClick={() => setBotDifficulty(diff.id)}
                    className={cn(
                      "min-h-[36px] flex-1 rounded-[6px] px-3 text-xs font-semibold transition-colors sm:flex-none",
                      botDifficulty === diff.id
                        ? "bg-[var(--cta-bg)] text-text-on-accent"
                        : "text-text-secondary hover:text-text-primary",
                    )}
                  >
                    {diff.label}
                  </button>
                ))}
              </div>

              <Button
                size="sm"
                variant="secondary"
                className="w-full sm:w-auto"
                loading={botBusy}
                onClick={handlePlayVsBot}
              >
                <Bot className="h-4 w-4" aria-hidden="true" />
                Play vs Bot
              </Button>
            </div>
            <p className="mt-2 text-[11px] leading-4 text-text-muted">
              Up to {DAILY_BOT_XP_CAP} XP/UTC day from bot matches. Rankings remain PvP-only.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="how-to-play-heading" className="rounded-[var(--radius-lg)] bg-bg-surface p-5">
        <SectionHeader id="how-to-play-heading" title="How to play" />
        <ol className="grid gap-3 sm:grid-cols-3">
          {game.howToPlay.map((step, index) => (
            <li
              key={step}
              className="rounded-[var(--radius-md)] bg-bg-raised p-4"
            >
              <span className="dv-mono inline-grid h-7 w-7 place-items-center rounded-full bg-primary text-xs font-bold text-text-on-accent">
                {index + 1}
              </span>
              <p className="mt-2.5 text-sm leading-5 text-text-secondary">{step}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="game-stats-heading">
        <SectionHeader id="game-stats-heading" title="Your record" />
        {!gameStats ? (
          <EmptyState message="No matches yet. Finish a match to start tracking your record." />
        ) : (
          <div className="dv-surface grid grid-cols-3 gap-3 rounded-[var(--radius-lg)] p-4 text-center sm:p-5">
            <div className="dv-surface-raised rounded-[var(--radius-md)] p-3">
              <span className="block text-xs font-medium text-text-muted">Wins</span>
              <b className="dv-mono mt-1 block text-2xl font-semibold text-success">
                <CountUp value={gameStats.wins} />
              </b>
            </div>
            <div className="dv-surface-raised rounded-[var(--radius-md)] p-3">
              <span className="block text-xs font-medium text-text-muted">Draws</span>
              <b className="dv-mono mt-1 block text-2xl font-semibold text-text-primary">
                <CountUp value={gameStats.draws} />
              </b>
            </div>
            <div className="dv-surface-raised rounded-[var(--radius-md)] p-3">
              <span className="block text-xs font-medium text-text-muted">Losses</span>
              <b className="dv-mono mt-1 block text-2xl font-semibold text-text-secondary">
                <CountUp value={gameStats.losses} />
              </b>
            </div>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmReplaceOpen}
        title="Leave your current room?"
        description={`You’re currently in room ${activeRoom?.code ?? ""}. Creating a new room leaves it.`}
        confirmLabel="Leave and create"
        cancelLabel="Stay in room"
        onConfirm={() => {
          setConfirmReplaceOpen(false);
          void startNewRoom();
        }}
        onCancel={() => setConfirmReplaceOpen(false)}
      />

      <ConfirmDialog
        open={confirmBotReplaceOpen}
        title="Leave your current room?"
        description={`You’re currently in room ${activeRoom?.code ?? ""}. Starting a bot match leaves it.`}
        confirmLabel="Leave and play bot"
        cancelLabel="Stay in room"
        onConfirm={() => {
          setConfirmBotReplaceOpen(false);
          void startNewRoom(botDifficulty);
        }}
        onCancel={() => setConfirmBotReplaceOpen(false)}
      />
    </div>
  );
}

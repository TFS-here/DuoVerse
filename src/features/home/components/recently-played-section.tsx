"use client";

import Link from "next/link";
import { Gamepad2 } from "lucide-react";
import { ErrorState } from "@/components/shared/error-state";
import { GameArt } from "@/components/shared/game-art";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { GAMES } from "@/lib/constants/games";
import { ROUTES } from "@/lib/constants/routes";
import { useOverlayStore } from "@/stores/use-overlay-store";
import type { GameId, RecentGameItem } from "@/types";

interface RecentlyPlayedSectionProps {
  recentGames: RecentGameItem[];
  isNewPlayer: boolean;
  isError: boolean;
  onRetry: () => void;
}

const NEW_PLAYER_GAMES: readonly GameId[] = ["tic-tac-toe", "four-in-a-row"];

export function RecentlyPlayedSection({
  recentGames,
  isNewPlayer,
  isError,
  onRetry,
}: RecentlyPlayedSectionProps) {
  const openCreateRoom = useOverlayStore((s) => s.openCreateRoom);

  const items: Array<{ gameId: GameId; recencyLabel?: string }> = isNewPlayer
    ? NEW_PLAYER_GAMES.map((gameId) => ({ gameId }))
    : recentGames;

  return (
    <section
      aria-labelledby="recent-games-heading"
      className="dv-enter [grid-area:recent]"
      style={{ ["--enter-delay" as string]: "90ms" }}
    >
      <SectionHeader
        id="recent-games-heading"
        title={isNewPlayer ? "Featured games" : "Recently played"}
        action={
          <Button asChild variant="ghost" size="sm">
            <Link href={ROUTES.play}>All games</Link>
          </Button>
        }
      />

      {isError ? (
        <ErrorState
          message="Couldn't load your recent games. Check your connection and try again."
          onRetry={onRetry}
        />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {items.map(({ gameId, recencyLabel }) => {
            const game = GAMES[gameId];
            return (
              <button
                key={gameId}
                type="button"
                onClick={() => openCreateRoom(gameId)}
                className="dv-surface dv-card-interactive group block w-full overflow-hidden rounded-[var(--radius-lg)] text-left active:scale-[0.98]"
              >
                <GameArt gameId={gameId} />
                <div className="px-4 pb-4 pt-3">
                  <b className="block text-base font-semibold leading-[22px] text-text-primary">
                    {game.name}
                  </b>
                  <span className="mt-0.5 block truncate text-xs font-medium leading-4 text-text-muted">
                    {recencyLabel ? `${game.roundLengthLabel} · ${recencyLabel}` : `${game.playersLabel} · ${game.roundLengthLabel}`}
                  </span>
                </div>
              </button>
            );
          })}

          <Link
            href={ROUTES.play}
            className="col-span-2 flex min-h-[64px] items-center justify-center gap-2 rounded-[var(--radius-lg)] border border-dashed border-border-subtle bg-transparent px-4 text-center text-text-secondary transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:border-border-strong hover:bg-bg-surface hover:text-text-primary active:scale-[0.98] sm:col-span-1 sm:grid sm:min-h-[160px] sm:content-center sm:place-items-center"
          >
            <Gamepad2 className="h-8 w-8 shrink-0 text-text-secondary" aria-hidden="true" />
            <b className="text-base font-semibold leading-[22px]">Browse games</b>
          </Link>
        </div>
      )}
    </section>
  );
}

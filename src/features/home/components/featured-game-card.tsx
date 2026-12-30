"use client";

import { GameArt } from "@/components/shared/game-art";
import { TiltCard } from "@/components/shared/tilt-card";
import { Button } from "@/components/ui/button";
import { GAMES } from "@/lib/constants/games";
import { useOverlayStore } from "@/stores/use-overlay-store";
import type { GameId } from "@/types";

interface FeaturedGameCardProps {
  gameId: GameId;
}

/** Sole warm-rimmed featured moment on Home. */
export function FeaturedGameCard({ gameId }: FeaturedGameCardProps) {
  const openCreateRoom = useOverlayStore((s) => s.openCreateRoom);
  const game = GAMES[gameId];

  return (
    <TiltCard
      maxDeg={3.5}
      className="rounded-[var(--radius-xl)] [grid-area:featured]"
    >
      <section
        aria-labelledby="featured-game-heading"
        className="dv-enter dv-featured-grid dv-card-interactive shadow-brand-glow overflow-hidden rounded-[var(--radius-xl)] bg-bg-surface"
        style={{ ["--enter-delay" as string]: "120ms" }}
      >
        <GameArt gameId={gameId} className="h-full" />
        <div className="self-center p-5 sm:p-6">
          <h3
            id="featured-game-heading"
            className="font-display text-[20px] font-semibold leading-7 tracking-[-0.015em] text-text-primary sm:text-[22px]"
          >
            {game.name}
          </h3>
          <p className="mt-1 text-xs text-text-muted">
            {game.playersLabel} · {game.roundLengthLabel}
          </p>
          <p className="mt-2.5 text-sm leading-5 text-text-secondary">{game.description}</p>
          <Button
            variant="accent"
            className="mt-4"
            onClick={() => openCreateRoom(gameId)}
          >
            Play {game.name}
          </Button>
        </div>
      </section>
    </TiltCard>
  );
}

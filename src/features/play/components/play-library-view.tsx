"use client";

import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/components/shared/empty-state";
import { GameArt } from "@/components/shared/game-art";
import {
  GAME_CATEGORIES,
  getGamesByCategory,
} from "@/games/registry";
import { isMockMode } from "@/lib/env";
import type { GameCategory } from "@/types";
import { cn } from "@/lib/utils/cn";

export function PlayLibraryView() {
  const [category, setCategory] = useState<"all" | GameCategory>("all");
  const games = getGamesByCategory(category);

  return (
    <div className="mx-auto max-w-[1200px] space-y-6">
      <div
        role="group"
        aria-label="Filter games by category"
        className="flex flex-wrap gap-2"
      >
        {GAME_CATEGORIES.map((chip) => {
          const active = category === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              aria-pressed={active}
              onClick={() => setCategory(chip.id)}
              className={cn(
                "min-h-[44px] rounded-full border px-4 text-sm font-semibold transition-colors",
                active
                  ? "border-primary bg-primary text-text-on-accent"
                  : "border-border-subtle bg-bg-surface text-text-secondary hover:bg-bg-raised hover:text-text-primary",
              )}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {games.length === 0 ? (
        <EmptyState message="No games match this category yet." />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {games.map((game) => {
            const isComingSoon = game.status === "coming_soon";

            const cardInner = (
              <>
                <GameArt
                  gameId={game.artKey}
                  className={cn(isComingSoon && "opacity-60")}
                />
                <div className="p-3 sm:p-4">
                  <b className="block text-base font-semibold leading-[22px] text-text-primary">
                    {game.name}
                  </b>
                  <span className="mt-0.5 block text-xs font-medium leading-4 text-text-muted">
                    {game.playersLabel} · {game.roundLengthLabel}
                  </span>
                  <div className="mt-2">
                    {game.status === "coming_soon" && (
                      <span className="inline-block rounded-full border border-border-subtle bg-bg-overlay px-2.5 py-0.5 text-xs font-semibold leading-4 text-text-primary">
                        Coming soon
                      </span>
                    )}
                    {game.status === "playable" && (
                      <span className="inline-block rounded-full bg-success px-2.5 py-0.5 text-xs font-bold leading-4 text-text-on-accent">
                        Playable
                      </span>
                    )}
                    {game.status === "preview_only" &&
                      (isMockMode ? (
                        <span className="inline-block rounded-full border border-border-subtle bg-bg-overlay px-2.5 py-0.5 text-xs font-semibold leading-4 text-text-secondary">
                          M5 preview
                        </span>
                      ) : (
                        <span className="inline-block rounded-full bg-success px-2.5 py-0.5 text-xs font-bold leading-4 text-text-on-accent">
                          Playable
                        </span>
                      ))}
                  </div>
                </div>
              </>
            );

            if (isComingSoon) {
              return (
                <article
                  key={game.id}
                  aria-label={`${game.name} — Coming soon`}
                  className="overflow-hidden rounded-[var(--radius-lg)] bg-bg-surface opacity-80"
                >
                  {cardInner}
                </article>
              );
            }

            return (
              <Link
                key={game.id}
                href={game.detailRoute}
                className="block overflow-hidden rounded-[var(--radius-lg)] bg-bg-surface transition-[background-color,transform] duration-[var(--dur-fast)] hover:bg-bg-raised active:scale-[0.98]"
              >
                {cardInner}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useRef, useState, ViewTransition } from "react";
import { motion } from "framer-motion";
import { EmptyState } from "@/components/shared/empty-state";
import { GameArt } from "@/components/shared/game-art";
import { TiltCard } from "@/components/shared/tilt-card";
import {
  GAME_CATEGORIES,
  getGamesByCategory,
} from "@/games/registry";
import { isMockMode } from "@/lib/env";
import {
  ensureGsapPlugins,
  Flip,
  gsap,
  isMotionReduced,
  useGSAP,
} from "@/lib/motion/gsap-client";
import type { GameCategory } from "@/types";
import { cn } from "@/lib/utils/cn";

export function PlayLibraryView() {
  const [category, setCategory] = useState<"all" | GameCategory>("all");
  const gridRef = useRef<HTMLDivElement>(null);
  const flipStateRef = useRef<Flip.FlipState | null>(null);
  const games = getGamesByCategory(category);

  const handleCategoryChange = (next: "all" | GameCategory) => {
    if (next === category) return;
    ensureGsapPlugins();
    if (!isMotionReduced() && gridRef.current) {
      const items = gridRef.current.querySelectorAll<HTMLElement>("[data-flip-card]");
      if (items.length > 0) {
        flipStateRef.current = Flip.getState(items);
      }
    }
    setCategory(next);
  };

  useGSAP(
    () => {
      ensureGsapPlugins();
      const state = flipStateRef.current;
      flipStateRef.current = null;
      if (!state || isMotionReduced() || !gridRef.current) return;

      Flip.from(state, {
        duration: 0.42,
        ease: "power3.out",
        absolute: true,
        scale: true,
        stagger: 0.03,
        onEnter: (els) =>
          gsap.fromTo(
            els,
            { opacity: 0, scale: 0.92, y: 12 },
            { opacity: 1, scale: 1, y: 0, duration: 0.32, ease: "power3.out" },
          ),
        onLeave: (els) =>
          gsap.to(els, {
            opacity: 0,
            scale: 0.92,
            duration: 0.2,
            ease: "power2.in",
          }),
      });
    },
    { dependencies: [category], scope: gridRef },
  );

  return (
    <div className="mx-auto max-w-[1200px] space-y-6">
      <div
        role="group"
        aria-label="Filter games by category"
        className="dv-scroll-x inline-flex max-w-full flex-nowrap gap-1 rounded-[var(--radius-md)] border border-border-subtle bg-bg-surface p-1 shadow-[var(--surface-highlight)]"
      >
        {GAME_CATEGORIES.map((chip) => {
          const active = category === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              aria-pressed={active}
              onClick={() => handleCategoryChange(chip.id)}
              className={cn(
                "relative min-h-[38px] rounded-[var(--radius-sm)] px-4 text-sm font-medium transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)]",
                active ? "text-text-on-accent" : "text-text-secondary hover:text-text-primary",
              )}
            >
              {active && (
                <motion.span
                  layoutId="play-category-pill"
                  aria-hidden="true"
                  transition={{ type: "spring", duration: 0.3, bounce: 0.12 }}
                  className="absolute inset-0 rounded-[var(--radius-sm)] bg-[var(--cta-bg)] shadow-[inset_0_1px_0_rgb(255_255_255_/_0.5)]"
                />
              )}
              <span className="relative z-[1]">{chip.label}</span>
            </button>
          );
        })}
      </div>

      {games.length === 0 ? (
        <EmptyState message="No games match this category yet." />
      ) : (
        <div
          ref={gridRef}
          className="relative grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4"
        >
          {games.map((game) => {
            const isComingSoon = game.status === "coming_soon";

            const cardInner = (
              <>
                {isComingSoon ? (
                  <GameArt gameId={game.artKey} className="opacity-55" />
                ) : (
                  <ViewTransition name={`game-art-${game.id}`} share="dv-vt-morph" default="none">
                    <GameArt gameId={game.artKey} />
                  </ViewTransition>
                )}
                <div className="p-3 sm:p-4">
                  <b className="block text-[15px] font-semibold leading-[22px] text-text-primary">
                    {game.name}
                  </b>
                  <span className="mt-0.5 block text-xs text-text-muted">
                    {game.playersLabel} · {game.roundLengthLabel}
                  </span>
                  <div className="mt-2.5 flex items-center gap-1.5 text-xs font-medium">
                    {game.status === "coming_soon" && (
                      <span className="text-text-muted">Coming soon</span>
                    )}
                    {(game.status === "playable" ||
                      (game.status === "preview_only" && !isMockMode)) && (
                      <span className="inline-flex items-center gap-1.5 text-success">
                        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success" />
                        Playable
                      </span>
                    )}
                    {game.status === "preview_only" && isMockMode && (
                      <span className="text-text-secondary">Preview</span>
                    )}
                  </div>
                </div>
              </>
            );

            if (isComingSoon) {
              return (
                <article
                  key={game.id}
                  data-flip-card
                  data-flip-id={game.id}
                  aria-label={`${game.name} — Coming soon`}
                  className="dv-surface overflow-hidden rounded-[var(--radius-lg)] opacity-75"
                >
                  {cardInner}
                </article>
              );
            }

            return (
              <TiltCard key={game.id} data-flip-card data-flip-id={game.id} className="rounded-[var(--radius-lg)]">
                <Link
                  href={game.detailRoute}
                  transitionTypes={["nav-forward"]}
                  className="dv-surface dv-card-interactive block overflow-hidden rounded-[var(--radius-lg)] active:scale-[0.98]"
                >
                  {cardInner}
                </Link>
              </TiltCard>
            );
          })}
        </div>
      )}
    </div>
  );
}

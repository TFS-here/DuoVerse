import Link from "next/link";
import { ViewTransition } from "react";
import { GameArt } from "@/components/shared/game-art";
import { HeroBoardClient } from "@/components/shared/hero-board-client";
import { MagneticButton } from "@/components/shared/magnetic-button";
import { Button } from "@/components/ui/button";
import { LandingMotion } from "@/features/auth/components/landing-motion";
import { GAMES, PLAYABLE_GAME_IDS } from "@/lib/constants/games";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";

const PRINCIPLES = [
  {
    title: "Party voice stays with you",
    body: "A private friends-only party (up to 4) stays separate from the match room so talking survives lobbies, games, and rematches.",
  },
  {
    title: "One mutual Duo",
    body: "Both friends agree to start a Duo, keep a daily UTC play streak together, and invite each other directly from Home.",
  },
  {
    title: "Private and quiet by default",
    body: "Explicit microphone consent, random player IDs, expiring room codes, and no public voice channels or noise.",
  },
] as const;

export function LandingView() {
  return (
    <LandingMotion>
      <div className="space-y-12 sm:space-y-16">
        <section
          aria-labelledby="landing-hero-heading"
          className="dv-surface relative overflow-hidden rounded-[var(--radius-xl)]"
        >
          <div className="grid items-center gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-0">
            <div className="relative z-[1] px-5 pb-1 pt-6 sm:px-10 sm:py-12 lg:py-16">
              <h1
                id="landing-hero-heading"
                data-hero-title
                className="max-w-[15ch] font-display text-[28px] font-semibold leading-[1.15] tracking-[-0.025em] text-text-primary [text-wrap:initial] sm:text-[38px] lg:text-[42px]"
              >
                Two friends.{" "}
                <br />
                One board.{" "}
                <br />
                Stay on voice.
              </h1>
              <p
                data-hero-copy
                className="mt-3.5 max-w-[46ch] text-[15px] leading-6 text-text-secondary sm:mt-4 sm:text-base sm:leading-7"
              >
                Share a 6-character room code, play a quick rematch, and stay in your private party
                call without switching apps.
              </p>

              <div data-hero-actions className="mt-6 grid grid-cols-2 gap-2.5 sm:mt-7 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
                <MagneticButton className="w-full sm:w-auto">
                  <Button asChild size="lg" className="w-full sm:w-auto">
                    <Link href={ROUTES.register}>Create account</Link>
                  </Button>
                </MagneticButton>
                <Button asChild size="lg" variant="secondary" className="w-full sm:w-auto">
                  <Link href={ROUTES.login}>Log in</Link>
                </Button>
              </div>

              {isMockMode && (
                <p data-hero-actions className="mt-3.5 text-sm text-text-muted sm:mt-4">
                  <Link href={ROUTES.home} className="underline hover:text-text-primary">
                    Open Home preview
                  </Link>
                </p>
              )}
            </div>

            <div className="relative aspect-[16/13] w-full overflow-hidden sm:aspect-[4/3] lg:aspect-auto lg:h-full lg:min-h-[430px]">
              <HeroBoardClient />
            </div>
          </div>
        </section>

        <section aria-labelledby="landing-games-heading">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="landing-games-heading"
              className="text-[20px] font-semibold leading-7 tracking-[-0.01em] text-text-primary sm:text-[22px]"
            >
              First-release games
            </h2>
            <span className="dv-mono text-xs text-text-muted">
              6-char room codes · instant rematches
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {PLAYABLE_GAME_IDS.map((gameId) => {
              const game = GAMES[gameId];
              return (
                <article
                  key={gameId}
                  data-reveal
                  className="dv-surface dv-card-interactive overflow-hidden rounded-[var(--radius-lg)]"
                >
                  <ViewTransition name={`game-art-${gameId}`} share="dv-vt-morph" default="none">
                    <GameArt gameId={gameId} />
                  </ViewTransition>
                  <div className="p-4 sm:p-5">
                    <h3 className="text-[16px] font-semibold leading-6 text-text-primary">
                      {game.name}
                    </h3>
                    <p className="mt-0.5 text-xs text-text-muted">
                      {game.playersLabel} · {game.roundLengthLabel}
                    </p>
                    <p className="mt-2.5 text-sm leading-5 text-text-secondary">
                      {game.description}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <section aria-labelledby="landing-principles-heading">
          <h2
            id="landing-principles-heading"
            className="mb-5 text-[20px] font-semibold leading-7 tracking-[-0.01em] text-text-primary sm:text-[22px]"
          >
            Built around friends, not crowds
          </h2>
          <div className="grid gap-8 border-t border-border-subtle pt-6 sm:grid-cols-3">
            {PRINCIPLES.map(({ title, body }) => (
              <div key={title} data-reveal className="space-y-1.5">
                <h3 className="text-[16px] font-semibold leading-6 text-text-primary">{title}</h3>
                <p className="max-w-[36ch] text-sm leading-6 text-text-secondary">{body}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </LandingMotion>
  );
}

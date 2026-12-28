import Link from "next/link";
import { Gamepad2, Mic, ShieldCheck, Users } from "lucide-react";
import { BrandHeroOrbit } from "@/components/shared/brand-hero-orbit";
import { GameArt } from "@/components/shared/game-art";
import { Button } from "@/components/ui/button";
import { GAMES, PLAYABLE_GAME_IDS } from "@/lib/constants/games";
import { ROUTES } from "@/lib/constants/routes";

const PILLARS = [
  {
    icon: Mic,
    title: "Party voice stays with you",
    body: "A private friends-only party (up to 4) stays separate from the match room so talking survives lobbies, games, and rematches.",
  },
  {
    icon: Users,
    title: "One mutual Duo",
    body: "Both friends agree to start a Duo, track a daily play streak together, and invite each other straight from Home.",
  },
  {
    icon: ShieldCheck,
    title: "Privacy and safety by default",
    body: "Explicit microphone permission, random player IDs, room codes that expire, and zero cash-out or public voice channels.",
  },
] as const;

export function LandingView() {
  return (
    <div className="space-y-8 sm:space-y-12">
      <section
        aria-labelledby="landing-hero-heading"
        className="bg-brand-gradient dv-hero-container relative overflow-hidden rounded-[var(--radius-xl)] px-6 py-8 text-text-on-accent sm:px-10 sm:py-12"
      >
        <div className="hidden lg:block">
          <BrandHeroOrbit />
        </div>

        <div className="relative max-w-[540px] lg:max-w-[580px]">
          <h1
            id="landing-hero-heading"
            className="font-display text-[30px] font-bold leading-[38px] tracking-[-0.01em] text-text-on-accent sm:text-[40px] sm:leading-[48px]"
          >
            Two friends. One game. Stay on voice.
          </h1>
          <p className="mt-3 max-w-[44ch] text-base font-medium leading-6 text-text-on-accent">
            Jump from a room code to a quick rematch with the people you actually know — without
            leaving your party call.
          </p>

          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              asChild
              size="lg"
              className="bg-text-on-accent text-text-primary hover:bg-bg-overlay focus-visible:outline-[var(--text-on-accent)]"
            >
              <Link href={ROUTES.register}>Create account</Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="secondary"
              className="border-text-on-accent text-text-on-accent hover:bg-[var(--hero-secondary-hover)] focus-visible:outline-[var(--text-on-accent)]"
            >
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
          </div>

          <p className="mt-4 text-sm font-medium text-text-on-accent">
            Just reviewing the UI?{" "}
            <Link
              href={ROUTES.home}
              className="underline underline-offset-4 hover:opacity-80 focus-visible:outline-[var(--text-on-accent)]"
            >
              Open Home dashboard (mock preview)
            </Link>
          </p>
        </div>
      </section>

      <section aria-labelledby="landing-games-heading">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2
            id="landing-games-heading"
            className="text-[20px] font-bold leading-7 text-text-primary sm:text-[22px]"
          >
            First-release games
          </h2>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-muted">
            <Gamepad2 className="h-4 w-4" aria-hidden="true" />
            Invite links &amp; 6-character room codes
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {PLAYABLE_GAME_IDS.map((gameId) => {
            const game = GAMES[gameId];
            return (
              <article
                key={gameId}
                className="overflow-hidden rounded-[var(--radius-lg)] bg-bg-surface"
              >
                <GameArt gameId={gameId} />
                <div className="p-4">
                  <h3 className="text-[17px] font-semibold leading-6 text-text-primary sm:text-[18px]">
                    {game.name}
                  </h3>
                  <p className="mt-0.5 text-xs font-medium text-text-muted">
                    {game.playersLabel} · {game.roundLengthLabel}
                  </p>
                  <p className="mt-2 text-sm leading-5 text-text-secondary">{game.description}</p>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="landing-pillars-heading">
        <h2
          id="landing-pillars-heading"
          className="mb-4 text-[20px] font-bold leading-7 text-text-primary sm:text-[22px]"
        >
          Built around friends, not crowds
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {PILLARS.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-[var(--radius-lg)] bg-bg-surface p-5">
              <span
                aria-hidden="true"
                className="inline-grid h-10 w-10 place-items-center rounded-[var(--radius-md)] bg-bg-raised text-primary"
              >
                <Icon className="h-5 w-5" />
              </span>
              <h3 className="mt-3 text-[17px] font-semibold leading-6 text-text-primary sm:text-[18px]">
                {title}
              </h3>
              <p className="mt-1.5 text-sm leading-5 text-text-secondary">{body}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

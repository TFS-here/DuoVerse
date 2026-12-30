"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import {
  getWeeklyResetCountdown,
  rankLeaderboardEntries,
} from "@/features/ranks/ranking";
import { useRankingsQuery } from "@/features/realtime/hooks/use-games-queries";
import { GAME_REGISTRY, ROOM_SUPPORTED_GAME_IDS } from "@/games/registry";
import { env, isMockMode } from "@/lib/env";
import { ROUTES } from "@/lib/constants/routes";
import { MOCK_RANK_DATA, type RankPeriod } from "@/mocks/fixtures/ranks";
import type { GameId } from "@/types";
import { cn } from "@/lib/utils/cn";

type RanksDemoMode = "filled" | "empty" | "error";

export function RanksView() {
  const authQuery = useAuthSession();
  const [gameId, setGameId] = useState<GameId>("tic-tac-toe");
  const [period, setPeriod] = useState<RankPeriod>("week");
  const [demoMode, setDemoMode] = useState<RanksDemoMode>("filled");
  const [weekReset, setWeekReset] = useState<string>(() => getWeeklyResetCountdown());

  const liveRankingsQuery = useRankingsQuery(gameId);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setWeekReset(getWeeklyResetCountdown());
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  if (!isMockMode && !authQuery.isLoading && !authQuery.data?.user) {
    return (
      <div className="mx-auto max-w-[960px] space-y-6">
        <EmptyState
          message="Sign in to view your friends leaderboard."
          action={
            <Button asChild>
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const ranked = isMockMode
    ? rankLeaderboardEntries(demoMode === "empty" ? [] : MOCK_RANK_DATA[gameId][period])
    : (liveRankingsQuery.data?.entries ?? []).map((entry) => ({
        position: entry.rank,
        uid: entry.uid,
        nickname: entry.nickname,
        avatar: entry.avatar,
        wins: entry.wins,
        totalMatches: entry.matchesPlayed,
        winRatePercent: Math.round(entry.winRatePercent),
        isSelf: entry.isSelf,
      }));

  const showError = isMockMode ? demoMode === "error" : liveRankingsQuery.isError;

  return (
    <div className="mx-auto max-w-[960px] space-y-6">
      {isMockMode && (
        <MockNotice message="Mock friends leaderboard only — rankings are sample data for UI preview. Production scores and ranks are computed server-side from verified results. Global rankings are deferred." />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Filter rankings by game" className="flex flex-wrap gap-2">
          {ROOM_SUPPORTED_GAME_IDS.map((id) => {
            const game = GAME_REGISTRY[id];
            const active = gameId === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => setGameId(id)}
                className={cn(
                  "min-h-[44px] rounded-full border px-4 text-sm font-semibold transition-colors",
                  active
                    ? "border-primary bg-primary text-text-on-accent"
                    : "border-border-subtle bg-bg-surface text-text-secondary hover:bg-bg-raised hover:text-text-primary",
                )}
              >
                {game.name}
              </button>
            );
          })}
        </div>

        {isMockMode && (
          <div
            role="group"
            aria-label="Ranking period"
            className="inline-flex gap-1 rounded-[var(--radius-md)] bg-bg-surface p-1"
          >
            {(
              [
                { id: "week", label: "This week" },
                { id: "all_time", label: "All time" },
              ] as const
            ).map((item) => {
              const active = period === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPeriod(item.id)}
                  className={cn(
                    "min-h-[40px] rounded-[var(--radius-sm)] px-3.5 text-sm font-semibold transition-colors",
                    active
                      ? "bg-primary text-text-on-accent"
                      : "text-text-secondary hover:bg-bg-raised hover:text-text-primary",
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {(!isMockMode || period === "week") && (
        <p className="text-xs font-medium text-text-muted">
          Weeks start Monday 00:00 UTC · Resets in{" "}
          <span className="dv-mono text-text-primary" suppressHydrationWarning>
            {weekReset}
          </span>
        </p>
      )}

      {!isMockMode && liveRankingsQuery.isLoading ? (
        <div className="dv-skeleton h-40 rounded-[var(--radius-xl)]" aria-busy="true" />
      ) : showError ? (
        <ErrorState
          message="Couldn’t load friends rankings. Check your connection and try again."
          onRetry={() => {
            if (isMockMode) setDemoMode("filled");
            else void liveRankingsQuery.refetch();
          }}
        />
      ) : ranked.length === 0 ? (
        <EmptyState
          message="Add friends to compare your wins and win rates."
          action={
            <Button asChild>
              <Link href={ROUTES.friendsFind}>Find friends</Link>
            </Button>
          }
        />
      ) : (
        <section
          aria-label={`${GAME_REGISTRY[gameId].name} friends leaderboard`}
          className="overflow-hidden rounded-[var(--radius-xl)] bg-bg-surface"
        >
          <div className="grid grid-cols-[36px_minmax(0,1fr)_44px_52px] items-center gap-2 border-b border-border-subtle px-3 py-3 text-xs font-semibold text-text-muted sm:grid-cols-[56px_minmax(0,1fr)_96px_96px] sm:px-5">
            <span>Rank</span>
            <span>Player</span>
            <span className="text-right">Wins</span>
            <span className="text-right sm:hidden">Rate</span>
            <span className="hidden text-right sm:inline">Win rate</span>
          </div>

          <div className="divide-y divide-border-subtle">
            {ranked.map((row) => (
              <div
                key={row.uid}
                className={cn(
                  "grid grid-cols-[36px_minmax(0,1fr)_44px_52px] items-center gap-2 px-3 py-3 sm:grid-cols-[56px_minmax(0,1fr)_96px_96px] sm:px-5 sm:py-3.5",
                  row.isSelf && "border-l-4 border-primary bg-bg-raised/60",
                )}
              >
                <span
                  className={cn(
                    "dv-mono text-sm font-semibold sm:text-base",
                    row.position === 1 ? "text-warning" : "text-text-secondary",
                  )}
                >
                  #{row.position}
                </span>

                <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                  <Avatar avatar={row.avatar} label={row.nickname} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <b className="truncate text-sm font-bold text-text-primary sm:text-base">
                        {row.nickname}
                      </b>
                      {row.isSelf && (
                        <span className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-bold leading-none text-text-on-accent sm:px-2 sm:leading-4">
                          You
                        </span>
                      )}
                    </div>
                    <span className="dv-mono hidden text-xs text-text-muted sm:block">
                      {row.totalMatches} matches
                    </span>
                  </div>
                </div>

                <span className="dv-mono text-right text-sm font-semibold text-text-primary sm:text-base">
                  {row.wins}
                </span>
                <span className="dv-mono text-right text-sm font-medium text-text-secondary sm:text-base">
                  {row.winRatePercent}%
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {isMockMode && env.enableDevControls && (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-dashed border-border-strong bg-bg-base p-3 text-xs">
          <span className="font-semibold text-text-muted">Ranks preview state (dev only):</span>
          {(["filled", "empty", "error"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={demoMode === mode}
              onClick={() => setDemoMode(mode)}
              className={cn(
                "rounded-[6px] px-2.5 py-1.5 font-semibold capitalize text-text-secondary hover:bg-bg-raised",
                demoMode === mode && "bg-bg-raised text-primary",
              )}
            >
              {mode}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

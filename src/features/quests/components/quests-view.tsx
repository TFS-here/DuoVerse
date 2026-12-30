"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, Gamepad2, Trophy, Users } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { XpBar } from "@/components/shared/xp-bar";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { useDailyQuestsQuery } from "@/features/realtime/hooks/use-games-queries";
import { env, isMockMode } from "@/lib/env";
import { ROUTES } from "@/lib/constants/routes";
import { getUtcResetCountdown } from "@/lib/utils/utc-reset";
import { MOCK_QUESTS_NEW, MOCK_QUESTS_RETURNING } from "@/mocks/fixtures/home";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import type { QuestIconKey, QuestItem } from "@/types";
import { cn } from "@/lib/utils/cn";

type QuestDemoMode = "returning" | "new" | "completed" | "error";

const QUEST_ICONS: Record<QuestIconKey, typeof Gamepad2> = {
  play: Gamepad2,
  ranks: Trophy,
  friends: Users,
};

export function QuestsView() {
  const authQuery = useAuthSession();
  const liveQuestsQuery = useDailyQuestsQuery();

  const mockLevel = useMockAccountStore((s) => s.level);
  const mockXp = useMockAccountStore((s) => s.xp);
  const [countdown, setCountdown] = useState<string>(() => getUtcResetCountdown());
  const [demoMode, setDemoMode] = useState<QuestDemoMode>("returning");

  useEffect(() => {
    const interval = window.setInterval(() => {
      setCountdown(getUtcResetCountdown());
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  if (!isMockMode && !authQuery.isLoading && !authQuery.data?.user) {
    return (
      <div className="mx-auto max-w-[900px] space-y-6">
        <EmptyState
          message="Sign in to track your daily quests and XP progress."
          action={
            <Button asChild>
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const level = isMockMode ? mockLevel : (authQuery.data?.user?.level ?? 1);
  const xp = isMockMode ? mockXp : (authQuery.data?.user?.xp ?? 0);

  const quests: QuestItem[] = isMockMode
    ? demoMode === "new"
      ? MOCK_QUESTS_NEW
      : demoMode === "completed"
        ? MOCK_QUESTS_RETURNING.map((q) => ({ ...q, progress: q.target }))
        : MOCK_QUESTS_RETURNING
    : (liveQuestsQuery.data?.quests ?? []);

  const totalXp = quests.reduce((sum, q) => sum + q.xpReward, 0);
  const earnedXp = quests.reduce(
    (sum, q) => sum + (q.progress >= q.target ? q.xpReward : 0),
    0,
  );
  const completedCount = quests.filter((q) => q.progress >= q.target).length;
  const showError = isMockMode ? demoMode === "error" : liveQuestsQuery.isError;

  return (
    <div className="mx-auto max-w-[900px] space-y-6">
      {isMockMode && (
        <MockNotice message="Mock quest progress only — daily quests reset at 00:00 UTC. XP rewards shown here are simulated previews (no Coins, payments, or persistent rewards)." />
      )}

      <section className="rounded-[var(--radius-xl)] bg-bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="text-xs font-medium text-text-muted">Daily reset (00:00 UTC)</span>
            <h2 className="mt-0.5 text-[20px] font-bold leading-7 text-text-primary sm:text-[22px]">
              {completedCount} of {quests.length} completed
            </h2>
          </div>
          <span className="rounded-full bg-bg-raised px-3.5 py-1.5 text-xs font-medium text-text-secondary">
            Resets in{" "}
            <span className="dv-mono font-semibold text-text-primary" suppressHydrationWarning>
              {countdown}
            </span>
          </span>
        </div>

        <XpBar level={level} xp={xp} className="mt-4" />

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4 text-sm">
          <span className="text-text-secondary">
            XP earned today:{" "}
            <b className="dv-mono text-text-primary">
              {earnedXp} / {totalXp} XP
            </b>
          </span>
          <Button asChild size="sm">
            <Link href={ROUTES.play}>Play a match</Link>
          </Button>
        </div>
      </section>

      <section aria-labelledby="quests-list-heading" className="space-y-3">
        <SectionHeader id="quests-list-heading" title="Today’s quests" />

        {!isMockMode && liveQuestsQuery.isLoading ? (
          <div className="dv-skeleton h-28 rounded-[var(--radius-lg)]" aria-busy="true" />
        ) : showError ? (
          <ErrorState
            message="Couldn’t load today’s quests. Check your connection and try again."
            onRetry={() => {
              if (isMockMode) setDemoMode("returning");
              else void liveQuestsQuery.refetch();
            }}
          />
        ) : quests.length === 0 ? (
          <EmptyState message="No daily quests available right now. Check back after 00:00 UTC." />
        ) : (
          <div className="space-y-3">
            {quests.map((quest) => {
              const done = quest.progress >= quest.target;
              const Icon = done ? Check : QUEST_ICONS[quest.icon];
              const percent =
                quest.target > 0 ? Math.min(100, (quest.progress / quest.target) * 100) : 0;

              return (
                <article
                  key={quest.id}
                  className={cn(
                    "grid grid-cols-[44px_minmax(0,1fr)] gap-4 rounded-[var(--radius-lg)] border bg-bg-surface p-4 sm:p-5",
                    done ? "border-success/50" : "border-transparent",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "grid h-11 w-11 place-items-center rounded-[var(--radius-md)]",
                      done ? "bg-success text-text-on-accent" : "bg-bg-raised text-primary",
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </span>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-base font-bold leading-6 text-text-primary">
                        {quest.title}
                      </h3>
                      <span
                        className={cn(
                          "dv-mono rounded-full px-2.5 py-0.5 text-xs font-semibold",
                          done
                            ? "bg-success text-text-on-accent"
                            : "bg-bg-raised text-text-primary",
                        )}
                      >
                        {done ? `Completed · +${quest.xpReward} XP` : `+${quest.xpReward} XP`}
                      </span>
                    </div>

                    <div
                      role="progressbar"
                      aria-label={quest.title}
                      aria-valuenow={quest.progress}
                      aria-valuemin={0}
                      aria-valuemax={quest.target}
                      className="mt-3 h-2 overflow-hidden rounded-[8px] bg-bg-raised"
                    >
                      <div
                        className={cn(
                          "h-full rounded-[8px] transition-[width] duration-[var(--dur-slow)]",
                          done ? "bg-success" : "bg-primary",
                        )}
                        style={{ width: `${percent}%` }}
                      />
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-xs font-medium text-text-muted">
                      <span>{done ? "Done" : `${quest.progress} of ${quest.target}`}</span>
                      <span>Resets 00:00 UTC</span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {isMockMode && env.enableDevControls && (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-dashed border-border-strong bg-bg-base p-3 text-xs">
          <span className="font-semibold text-text-muted">Quest preview state (dev only):</span>
          {(["returning", "new", "completed", "error"] as const).map((mode) => (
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

"use client";

import { useEffect, useState } from "react";
import { Check, Gamepad2, Trophy, Users } from "lucide-react";
import { SectionHeader } from "@/components/shared/section-header";
import { getUtcResetCountdown } from "@/lib/utils/utc-reset";
import type { QuestIconKey, QuestItem } from "@/types";
import { cn } from "@/lib/utils/cn";

const QUEST_ICONS: Record<QuestIconKey, typeof Gamepad2> = {
  play: Gamepad2,
  ranks: Trophy,
  friends: Users,
};

interface DailyQuestsCardProps {
  quests: QuestItem[];
}

export function DailyQuestsCard({ quests }: DailyQuestsCardProps) {
  const [countdown, setCountdown] = useState<string>(() => getUtcResetCountdown());

  useEffect(() => {
    const interval = window.setInterval(() => {
      setCountdown(getUtcResetCountdown());
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <section
      aria-labelledby="daily-quests-heading"
      className="rounded-[var(--radius-lg)] bg-bg-surface p-4 [grid-area:quests] sm:p-5"
    >
      <SectionHeader
        id="daily-quests-heading"
        title="Daily quests"
        action={
          <span className="text-xs font-medium leading-4 text-text-muted">
            Resets in{" "}
            <span className="dv-mono" suppressHydrationWarning>
              {countdown}
            </span>
          </span>
        }
      />

      {quests.map((quest) => {
        const done = quest.progress >= quest.target;
        const Icon = done ? Check : QUEST_ICONS[quest.icon];
        const percent = quest.target > 0 ? Math.min(100, (quest.progress / quest.target) * 100) : 0;

        return (
          <div
            key={quest.id}
            className="grid grid-cols-[40px_minmax(0,1fr)] gap-3 border-t border-border-subtle py-3"
          >
            <span
              className={cn(
                "grid h-10 w-10 place-items-center rounded-[var(--radius-md)]",
                done ? "bg-success text-text-on-accent" : "bg-bg-raised text-primary",
              )}
              aria-hidden="true"
            >
              <Icon className="h-5 w-5" />
            </span>

            <div className="min-w-0">
              <b className="block text-sm font-bold leading-5 text-text-primary">{quest.title}</b>

              <div
                className="mt-2 h-2 overflow-hidden rounded-[8px] bg-bg-raised"
                role="progressbar"
                aria-label={quest.title}
                aria-valuenow={quest.progress}
                aria-valuemin={0}
                aria-valuemax={quest.target}
              >
                <div
                  className="h-full rounded-[8px] bg-primary transition-[width] duration-[var(--dur-slow)] ease-[var(--ease-standard)]"
                  style={{ width: `${percent}%` }}
                />
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-2 text-xs font-medium leading-4 text-text-muted">
                <span>{done ? "Done" : `${quest.progress} of ${quest.target}`}</span>
                <span className="dv-mono">+{quest.xpReward} XP</span>
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}

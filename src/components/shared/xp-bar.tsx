import {
  formatXpFraction,
  getXpProgressPercent,
  getXpRequiredForLevel,
} from "@/lib/utils/progression";
import { cn } from "@/lib/utils/cn";

interface XpBarProps {
  level: number;
  xp: number;
  className?: string;
}

/**
 * Player level & brand-gradient XP progress bar.
 * Uses centralized progression math (`level × 100 XP` per confirmed decision #2).
 */
export function XpBar({ level, xp, className }: XpBarProps) {
  const required = getXpRequiredForLevel(level);
  const percent = getXpProgressPercent(xp, level);
  const fraction = formatXpFraction(xp, level);

  return (
    <div className={cn("mt-1 flex flex-wrap items-center gap-3", className)}>
      <span className="font-display text-sm font-semibold leading-5 whitespace-nowrap text-text-primary">
        Level {level}
      </span>
      <div
        className="h-2 min-w-[100px] max-w-[360px] flex-1 overflow-hidden rounded-[8px] bg-bg-raised"
        role="progressbar"
        aria-label="Experience"
        aria-valuemin={0}
        aria-valuemax={required}
        aria-valuenow={xp}
      >
        <div
          className="bg-brand-gradient h-full rounded-[8px] transition-[width] duration-[var(--dur-slow)] ease-[var(--ease-standard)]"
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="dv-mono text-xs font-medium leading-4 text-text-muted">{fraction}</span>
    </div>
  );
}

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
 * Player level & GPU-composited XP progress bar (uses scaleX, never width).
 */
export function XpBar({ level, xp, className }: XpBarProps) {
  const required = getXpRequiredForLevel(level);
  const percent = getXpProgressPercent(xp, level);
  const fraction = formatXpFraction(xp, level);
  const scale = Math.max(0, Math.min(1, percent / 100));

  return (
    <div className={cn("mt-1 flex flex-wrap items-center gap-3", className)}>
      <span className="text-sm font-semibold leading-5 whitespace-nowrap text-text-primary">
        Level {level}
      </span>
      <div
        className="h-2 min-w-[100px] max-w-[360px] flex-1 overflow-hidden rounded-full bg-bg-raised shadow-[inset_0_1px_2px_rgb(0_0_0_/_0.35)]"
        role="progressbar"
        aria-label="Experience"
        aria-valuemin={0}
        aria-valuemax={required}
        aria-valuenow={xp}
      >
        <div
          className="bg-brand-gradient h-full w-full origin-left rounded-full transition-transform duration-[var(--dur-slow)] ease-[var(--ease-out)]"
          style={{ transform: `scaleX(${scale})` }}
        />
      </div>
      <span className="dv-mono text-xs font-medium leading-4 text-text-muted">{fraction}</span>
    </div>
  );
}

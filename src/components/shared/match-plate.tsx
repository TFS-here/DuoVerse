import { Avatar } from "@/components/shared/avatar";
import type { PlayerSeat } from "@/games/tic-tac-toe/engine";
import type { PlayerCard } from "@/types";
import { cn } from "@/lib/utils/cn";

interface MatchPlateProps {
  player: PlayerCard;
  seat: PlayerSeat;
  active: boolean;
  label?: string;
  timerSeconds?: number;
  disconnected?: boolean;
  /** "mark" renders X/O (Tic Tac Toe / Memory Match); "disc" renders solid cyan vs ringed amber disc (Four in a Row). */
  symbolKind?: "mark" | "disc";
}

/**
 * Shared match player plate per Stage 3 rules:
 * - Active turn shows brand glow and turn label
 * - Uses non-color X/O or solid/ringed disc symbol badges
 * - Timer uses mono font so digits do not jitter
 */
export function MatchPlate({
  player,
  seat,
  active,
  label,
  timerSeconds,
  disconnected = false,
  symbolKind = "mark",
}: MatchPlateProps) {
  const symbol = seat === 1 ? "X" : "O";

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-3 rounded-[var(--radius-lg)] bg-bg-surface p-3 transition-shadow duration-[var(--dur-base)]",
        active && !disconnected && "shadow-brand-glow",
        disconnected && "border border-warning/60 opacity-80",
      )}
    >
      <Avatar
        avatar={player.avatar}
        label={player.nickname}
        size={40}
        presence={disconnected ? "offline" : "in_match"}
      />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <b className="truncate text-sm font-bold leading-5 text-text-primary">
            {player.nickname}
          </b>
          {symbolKind === "disc" ? (
            <span
              aria-label={seat === 1 ? "Solid cyan disc" : "Ringed amber disc"}
              className={cn(
                "grid h-5 w-5 shrink-0 place-items-center rounded-full",
                seat === 1 ? "bg-player-1" : "bg-player-2",
              )}
            >
              {seat === 2 && (
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full border-2 border-text-on-accent"
                />
              )}
            </span>
          ) : (
            <span
              aria-label={`Playing as ${symbol}`}
              className={cn(
                "inline-grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs font-bold leading-none text-text-on-accent",
                seat === 1 ? "bg-player-1" : "bg-player-2",
              )}
            >
              {symbol}
            </span>
          )}
        </div>
        <span className="block truncate text-xs font-medium leading-4 text-text-muted">
          {disconnected ? "Disconnected" : label ?? (active ? "Active turn" : "Waiting")}
        </span>
      </div>

      {active && timerSeconds !== undefined && !disconnected && (
        <span
          aria-hidden="true"
          className={cn(
            "dv-mono shrink-0 rounded-[var(--radius-sm)] px-2 py-1 text-sm font-semibold leading-5",
            timerSeconds <= 10
              ? "bg-warning text-text-on-accent"
              : "bg-bg-raised text-text-primary",
          )}
        >
          {timerSeconds}s
        </span>
      )}
    </div>
  );
}

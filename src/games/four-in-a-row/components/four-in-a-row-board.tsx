"use client";

import { useState, type KeyboardEvent } from "react";
import { motion } from "framer-motion";
import {
  cellIndex,
  COLS,
  describeColumnForA11y,
  getLowestEmptyRow,
  ROWS,
  type FourBoard,
  type FourOutcome,
  type PlayerSeat,
} from "@/games/four-in-a-row/engine";
import { ART_TOKENS } from "@/lib/constants/artwork-palettes";
import { cn } from "@/lib/utils/cn";

interface FourInARowBoardProps {
  board: FourBoard;
  outcome: FourOutcome;
  activeSeat: PlayerSeat;
  lastMoveIndex: number | null;
  disabled?: boolean;
  onSelectColumn: (col: number) => void;
}

/**
 * Accessible machined-slate 7×6 Four in a Row rack with weighted disc drops.
 * - Each whole column is a single keyboard & touch target.
 * - Non-color distinction: P1 = solid teal-ceramic disc; P2 = ringed brass-amber disc.
 */
export function FourInARowBoard({
  board,
  outcome,
  activeSeat,
  lastMoveIndex,
  disabled = false,
  onSelectColumn,
}: FourInARowBoardProps) {
  const [focusedCol, setFocusedCol] = useState(3);
  const winningLine = outcome?.type === "win" ? outcome.line : null;

  const moveFocus = (nextCol: number) => {
    setFocusedCol(nextCol);
    document.getElementById(`four-col-${nextCol}`)?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, col: number) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveFocus((col + 1) % COLS);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveFocus((col + COLS - 1) % COLS);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveFocus(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveFocus(COLS - 1);
    }
  };

  return (
    <div
      role="group"
      aria-label="Four in a Row board"
      className="dv-surface mx-auto w-full max-w-[min(100vw-32px,472px)] rounded-[var(--radius-xl)] p-2.5 shadow-[0_18px_44px_rgb(0_0_0_/_0.42),var(--surface-highlight)] sm:p-3.5"
    >
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {Array.from({ length: COLS }, (_, col) => {
          const isFull = getLowestEmptyRow(board, col) === null;
          const isInteractive = !disabled && outcome === null && !isFull;

          return (
            <button
              key={col}
              id={`four-col-${col}`}
              type="button"
              tabIndex={focusedCol === col ? 0 : -1}
              aria-label={describeColumnForA11y(board, col)}
              aria-disabled={!isInteractive}
              onFocus={() => setFocusedCol(col)}
              onKeyDown={(e) => handleKeyDown(e, col)}
              onClick={() => {
                setFocusedCol(col);
                if (isInteractive) onSelectColumn(col);
              }}
              className={cn(
                "group flex flex-col gap-1 rounded-[var(--radius-md)] p-1 transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] sm:gap-1.5 sm:p-1.5",
                "focus-visible:outline-[length:2px] focus-visible:outline-[var(--info)] focus-visible:outline-offset-2",
                isInteractive
                  ? "hover:bg-[rgb(244_242_236_/_0.04)] active:scale-[0.98]"
                  : "cursor-default",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "mx-auto mb-0.5 h-2 w-2 rounded-full transition-opacity duration-[var(--dur-fast)]",
                  isInteractive
                    ? "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                    : "opacity-0",
                  activeSeat === 1 ? "bg-player-1" : "bg-player-2",
                )}
              />

              {Array.from({ length: ROWS }, (_, row) => {
                const idx = cellIndex(row, col);
                const val = board[idx] ?? null;
                const isWinningCell = winningLine ? winningLine.includes(idx) : false;
                const isLastMove = lastMoveIndex === idx && val !== null;

                return (
                  <span
                    key={row}
                    aria-hidden="true"
                    className={cn(
                      "grid aspect-square w-full place-items-center rounded-full border shadow-[inset_0_2px_5px_rgb(0_0_0_/_0.55)]",
                      isWinningCell
                        ? "shadow-brand-glow border-live bg-bg-overlay"
                        : "border-[rgb(244_242_236_/_0.06)] bg-bg-base",
                    )}
                  >
                    {val !== null && (
                      <motion.span
                        initial={isLastMove ? { y: -88, opacity: 0.9 } : false}
                        animate={{ y: 0, opacity: 1 }}
                        transition={{ type: "spring", duration: 0.36, bounce: 0.22 }}
                        className="relative grid h-[82%] w-[82%] place-items-center rounded-full shadow-[inset_0_2px_0_rgb(255_255_255_/_0.32),0_2px_4px_rgb(0_0_0_/_0.4)]"
                        style={{
                          backgroundColor:
                            val === 1 ? ART_TOKENS.player1 : ART_TOKENS.player2,
                        }}
                      >
                        {val === 2 && (
                          <span
                            className="h-[46%] w-[46%] rounded-full"
                            style={{ border: `2.5px solid ${ART_TOKENS.ink}` }}
                          />
                        )}
                      </motion.span>
                    )}
                  </span>
                );
              })}

              <span
                aria-hidden="true"
                className="dv-mono mt-0.5 text-center text-[11px] font-medium text-text-muted"
              >
                {col + 1}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

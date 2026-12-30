"use client";

import { useState, type KeyboardEvent } from "react";
import { motion } from "framer-motion";
import {
  BOARD_SIZE,
  describeCellForA11y,
  type PlayerSeat,
  type TicTacToeBoard,
  type TicTacToeOutcome,
} from "@/games/tic-tac-toe/engine";
import { ART_TOKENS } from "@/lib/constants/artwork-palettes";
import { cn } from "@/lib/utils/cn";

const STROKE_EASE = [0.23, 1, 0.32, 1] as const;

interface TicTacToeBoardProps {
  board: TicTacToeBoard;
  outcome: TicTacToeOutcome;
  activeSeat: PlayerSeat;
  disabled?: boolean;
  onSelectCell: (index: number) => void;
}

/**
 * Tactile obsidian-slate 3×3 Tic Tac Toe board.
 * Supports roving keyboard focus (Arrow keys + Enter/Space), screen-reader descriptions,
 * non-color X/O marks, winning highlight, and GPU-safe SVG stroke-draw entrances.
 */
export function TicTacToeBoard({
  board,
  outcome,
  activeSeat,
  disabled = false,
  onSelectCell,
}: TicTacToeBoardProps) {
  const [focusedIndex, setFocusedIndex] = useState(4);

  const winningLine = outcome?.type === "win" ? outcome.line : null;

  const moveFocus = (nextIdx: number) => {
    setFocusedIndex(nextIdx);
    const button = document.getElementById(`ttt-cell-${nextIdx}`);
    button?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const row = Math.floor(index / 3);
    const col = index % 3;

    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveFocus(row * 3 + ((col + 1) % 3));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveFocus(row * 3 + ((col + 2) % 3));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(((row + 1) % 3) * 3 + col);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(((row + 2) % 3) * 3 + col);
    }
  };

  return (
    <div
      role="grid"
      aria-label="Tic Tac Toe board"
      className="dv-surface mx-auto grid w-full max-w-[min(100vw-32px,388px)] grid-cols-3 gap-2.5 rounded-[var(--radius-xl)] p-3.5 shadow-[0_18px_44px_rgb(0_0_0_/_0.42),var(--surface-highlight)] sm:gap-3 sm:p-4"
    >
      {Array.from({ length: BOARD_SIZE }, (_, index) => {
        const cell = board[index] ?? null;
        const isWinningCell = winningLine ? winningLine.includes(index) : false;
        const isInteractive = !disabled && outcome === null && cell === null;

        return (
          <button
            key={index}
            id={`ttt-cell-${index}`}
            role="gridcell"
            type="button"
            tabIndex={focusedIndex === index ? 0 : -1}
            aria-label={describeCellForA11y(index, cell)}
            aria-disabled={!isInteractive}
            onFocus={() => setFocusedIndex(index)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            onClick={() => {
              setFocusedIndex(index);
              if (isInteractive) onSelectCell(index);
            }}
            className={cn(
              "group relative grid aspect-square w-full place-items-center rounded-[var(--radius-lg)] border transition-[background-color,border-color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)]",
              "focus-visible:outline-[length:2px] focus-visible:outline-[var(--info)] focus-visible:outline-offset-2",
              isWinningCell
                ? "shadow-brand-glow border-live bg-bg-overlay"
                : cell === null && !disabled && outcome === null
                  ? "border-border-subtle bg-bg-base/80 shadow-[inset_0_2px_5px_rgb(0_0_0_/_0.42)] hover:border-border-strong hover:bg-bg-raised active:scale-[0.96]"
                  : "border-border-subtle bg-bg-base/80 shadow-[inset_0_2px_5px_rgb(0_0_0_/_0.42)]",
              !isInteractive && cell === null && "opacity-75",
            )}
          >
            {cell === 1 && (
              <svg viewBox="0 0 64 64" className="h-[58%] w-[58%]" aria-hidden="true">
                <motion.path
                  d="M15 15L49 49"
                  stroke={ART_TOKENS.player1}
                  strokeWidth="8.5"
                  strokeLinecap="round"
                  fill="none"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.2, ease: STROKE_EASE }}
                />
                <motion.path
                  d="M49 15L15 49"
                  stroke={ART_TOKENS.player1}
                  strokeWidth="8.5"
                  strokeLinecap="round"
                  fill="none"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.2, delay: 0.055, ease: STROKE_EASE }}
                />
              </svg>
            )}

            {cell === 2 && (
              <svg viewBox="0 0 64 64" className="h-[58%] w-[58%]" aria-hidden="true">
                <motion.circle
                  cx="32"
                  cy="32"
                  r="18.5"
                  stroke={ART_TOKENS.player2}
                  strokeWidth="8.5"
                  fill="none"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.24, ease: STROKE_EASE }}
                />
              </svg>
            )}

            {cell === null && isInteractive && (
              <span
                aria-hidden="true"
                className={cn(
                  "pointer-events-none font-display text-2xl font-semibold opacity-0 transition-opacity duration-[var(--dur-fast)] ease-[var(--ease-out)] group-hover:opacity-20",
                  activeSeat === 1 ? "text-player-1" : "text-player-2",
                )}
              >
                {activeSeat === 1 ? "X" : "O"}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

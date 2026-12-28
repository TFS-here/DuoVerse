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

interface TicTacToeBoardProps {
  board: TicTacToeBoard;
  outcome: TicTacToeOutcome;
  activeSeat: PlayerSeat;
  disabled?: boolean;
  onSelectCell: (index: number) => void;
}

/**
 * Isolated accessible 3×3 Tic Tac Toe board presentation.
 * Supports roving keyboard focus (Arrow keys + Enter/Space), screen-reader descriptions,
 * non-color X/O marks, winning line highlight, and reduced-motion-safe Framer Motion draws.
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
      className="mx-auto grid w-full max-w-[min(100vw-32px,384px)] grid-cols-3 gap-2.5 rounded-[var(--radius-xl)] bg-bg-surface p-3 sm:gap-3 sm:p-4"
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
              "relative grid aspect-square w-full place-items-center rounded-[var(--radius-lg)] border transition-[background-color,border-color,transform] duration-[var(--dur-fast)]",
              "focus-visible:outline-[length:2px] focus-visible:outline-[var(--info)] focus-visible:outline-offset-2",
              isWinningCell
                ? "shadow-brand-glow border-live bg-bg-overlay"
                : cell === null && !disabled && outcome === null
                  ? "border-border-subtle bg-bg-raised hover:border-border-strong hover:bg-bg-overlay active:scale-[0.98]"
                  : "border-border-subtle bg-bg-raised",
              !isInteractive && cell === null && "opacity-75",
            )}
          >
            {cell === 1 && (
              <svg
                viewBox="0 0 64 64"
                className="h-[58%] w-[58%]"
                aria-hidden="true"
              >
                <motion.path
                  d="M14 14L50 50"
                  stroke={ART_TOKENS.player1}
                  strokeWidth="8.5"
                  strokeLinecap="round"
                  fill="none"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.22 }}
                />
                <motion.path
                  d="M50 14L14 50"
                  stroke={ART_TOKENS.player1}
                  strokeWidth="8.5"
                  strokeLinecap="round"
                  fill="none"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.22, delay: 0.06 }}
                />
              </svg>
            )}

            {cell === 2 && (
              <svg
                viewBox="0 0 64 64"
                className="h-[58%] w-[58%]"
                aria-hidden="true"
              >
                <motion.circle
                  cx="32"
                  cy="32"
                  r="19"
                  stroke={ART_TOKENS.player2}
                  strokeWidth="8.5"
                  fill="none"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.24 }}
                />
              </svg>
            )}

            {cell === null && isInteractive && (
              <span
                aria-hidden="true"
                className="pointer-events-none text-xs font-semibold text-text-muted opacity-0 transition-opacity hover:opacity-40"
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

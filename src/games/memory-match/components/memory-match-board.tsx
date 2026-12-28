"use client";

import { useState, type KeyboardEvent } from "react";
import { motion } from "framer-motion";
import {
  Clover,
  Crown,
  Diamond,
  Heart,
  HelpCircle,
  Moon,
  Star,
  Sun,
  Zap,
} from "lucide-react";
import {
  describeMemoryCardForA11y,
  MEMORY_CARD_COUNT,
  MEMORY_COLS,
  MEMORY_FACE_LABELS,
  type MemoryFaceId,
  type PublicMemoryCard,
} from "@/games/memory-match/engine";
import { cn } from "@/lib/utils/cn";

const FACE_ICONS: Readonly<Record<MemoryFaceId, typeof Star>> = {
  star: Star,
  heart: Heart,
  moon: Moon,
  sun: Sun,
  diamond: Diamond,
  clover: Clover,
  bolt: Zap,
  crown: Crown,
};

interface MemoryMatchBoardProps {
  /** Strictly uses the Stage 7 public card contract (`face: null` while hidden). */
  cards: readonly PublicMemoryCard[];
  p1Name: string;
  p2Name: string;
  disabled?: boolean;
  onFlipCard: (index: number) => void;
}

/**
 * Accessible 4×4 Memory Match card grid.
 * - Hidden cards never leak `face` into DOM or `aria-label`.
 * - Revealed/matched faces show distinct icon + word label (never color alone).
 * - Matched cards add non-color `1`/`2` corner badge + cyan/amber border.
 */
export function MemoryMatchBoard({
  cards,
  p1Name,
  p2Name,
  disabled = false,
  onFlipCard,
}: MemoryMatchBoardProps) {
  const [focusedIndex, setFocusedIndex] = useState(0);

  const moveFocus = (nextIdx: number) => {
    setFocusedIndex(nextIdx);
    document.getElementById(`mem-card-${nextIdx}`)?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const row = Math.floor(index / MEMORY_COLS);
    const col = index % MEMORY_COLS;

    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveFocus(row * MEMORY_COLS + ((col + 1) % MEMORY_COLS));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveFocus(row * MEMORY_COLS + ((col + MEMORY_COLS - 1) % MEMORY_COLS));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(((row + 1) % 4) * MEMORY_COLS + col);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(((row + 3) % 4) * MEMORY_COLS + col);
    }
  };

  return (
    <div
      role="grid"
      aria-label="Memory Match board"
      className="mx-auto grid w-full max-w-[min(100vw-32px,420px)] grid-cols-4 gap-2.5 rounded-[var(--radius-xl)] bg-bg-surface p-3 sm:gap-3 sm:p-4"
    >
      {Array.from({ length: MEMORY_CARD_COUNT }, (_, index) => {
        const card = cards[index] ?? { face: null, matchedBy: null };
        const isRevealed = card.face !== null;
        const isMatched = card.matchedBy !== null;
        const isInteractive = !disabled && !isRevealed && !isMatched;
        const ownerName =
          card.matchedBy === 1 ? p1Name : card.matchedBy === 2 ? p2Name : undefined;
        const FaceIcon = card.face ? FACE_ICONS[card.face] : null;

        return (
          <button
            key={index}
            id={`mem-card-${index}`}
            role="gridcell"
            type="button"
            tabIndex={focusedIndex === index ? 0 : -1}
            aria-label={describeMemoryCardForA11y(index, card, ownerName)}
            aria-disabled={!isInteractive}
            onFocus={() => setFocusedIndex(index)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            onClick={() => {
              setFocusedIndex(index);
              if (isInteractive) onFlipCard(index);
            }}
            className={cn(
              "relative grid aspect-square w-full place-items-center overflow-hidden rounded-[var(--radius-lg)] border transition-[background-color,border-color,transform] duration-[var(--dur-fast)]",
              "focus-visible:outline-[length:2px] focus-visible:outline-[var(--info)] focus-visible:outline-offset-2",
              isMatched
                ? card.matchedBy === 1
                  ? "border-player-1 bg-bg-overlay"
                  : "border-player-2 bg-bg-overlay"
                : isRevealed
                  ? "border-primary bg-text-primary text-text-on-accent"
                  : isInteractive
                    ? "border-border-subtle bg-bg-raised hover:border-primary hover:bg-bg-overlay active:scale-[0.97]"
                    : "border-border-subtle bg-bg-raised opacity-80",
            )}
          >
            {isRevealed && card.face && FaceIcon ? (
              <motion.span
                key={`face-${card.face}`}
                initial={{ opacity: 0, scale: 0.86 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.2 }}
                className="flex flex-col items-center justify-center gap-1"
              >
                <FaceIcon
                  className={cn(
                    "h-7 w-7 sm:h-8 sm:w-8",
                    isMatched
                      ? card.matchedBy === 1
                        ? "text-player-1"
                        : "text-player-2"
                      : "text-text-on-accent",
                  )}
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
                <span
                  className={cn(
                    "text-[11px] font-bold leading-none",
                    isMatched ? "text-text-primary" : "text-text-on-accent",
                  )}
                >
                  {MEMORY_FACE_LABELS[card.face]}
                </span>
              </motion.span>
            ) : (
              <HelpCircle
                className="h-6 w-6 text-primary/70 sm:h-7 sm:w-7"
                aria-hidden="true"
              />
            )}

            {isMatched && card.matchedBy !== null && (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full text-[10px] font-bold leading-none text-text-on-accent",
                  card.matchedBy === 1 ? "bg-player-1" : "bg-player-2",
                )}
              >
                {card.matchedBy === 1 ? "X" : "O"}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

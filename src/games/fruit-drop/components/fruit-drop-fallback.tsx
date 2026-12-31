"use client";

import { useEffect, useState } from "react";
import {
  buildLevelFruits,
  computeComboPoints,
  computeStarRating,
  FRUIT_DROP_TRAY_CAPACITY,
  FRUIT_META,
  getFruitDropLevel,
  removeAdjacentTrayPair,
  tryPushOntoStack,
  type GeneratedFruitNode,
} from "../../../../packages/game-engines/src/fruit-drop.ts";
import type { FruitDropHudSnapshot } from "./fruit-drop-scene";
import { cn } from "@/lib/utils/cn";

interface FruitDropFallbackProps {
  levelNumber: number;
  onHudChange: (snapshot: FruitDropHudSnapshot) => void;
  onLevelChange?: (level: number) => void;
}

/**
 * Accessible 2D reduced-motion / non-WebGL fallback for Fruit Funnel.
 * Mirrors the exact vertical 1-column glass stack tube with Option B rescue:
 * - Fruits stack bottom → top (no side space).
 * - Consecutive matching fruits immediately turn to juice.
 * - At 4/4 full: if the 5th fruit matches the top fruit (slot 4), both turn to juice (3/4)!
 *   Otherwise, the 5th fruit overflows and loses the level.
 */
export function FruitDropFallback({ levelNumber, onHudChange }: FruitDropFallbackProps) {
  const spec = getFruitDropLevel(levelNumber);
  const [rack, setRack] = useState<GeneratedFruitNode[]>(() => buildLevelFruits(spec));
  const [stack, setStack] = useState<GeneratedFruitNode[]>([]);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [comboMax, setComboMax] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const remainingFruits = rack.length + stack.length;
    const status = failed ? "failed" : remainingFruits === 0 ? "cleared" : "playing";
    onHudChange({
      level: spec.level,
      title: spec.title,
      theme: spec.theme,
      score,
      combo,
      comboMax,
      remainingFruits,
      totalFruits: spec.slots.length,
      trayCount: stack.length,
      trayCapacity: FRUIT_DROP_TRAY_CAPACITY,
      trayColors: stack.map((n) => FRUIT_META[n.fruitId].color),
      overflowSeconds: failed ? 1 : 0,
      status,
      stars: computeStarRating(failed, comboMax, 4),
      boosters: { ...spec.boosters },
      canUndo: false,
    });
  }, [combo, comboMax, failed, onHudChange, rack.length, score, spec, stack]);

  const handleTap = (node: GeneratedFruitNode) => {
    if (failed) return;
    if (node.iceHitsRemaining > 0) {
      setRack((prev) =>
        prev.map((item) =>
          item.id === node.id ? { ...item, iceHitsRemaining: item.iceHitsRemaining - 1 } : item,
        ),
      );
      return;
    }

    const releaseIds = new Set<string>([node.id]);
    if (node.ropePartnerId) releaseIds.add(node.ropePartnerId);
    const releasedNodes = rack
      .filter((item) => releaseIds.has(item.id))
      .map((item) => ({ ...item, mysteryHidden: false }));
    const nextRack = rack.filter((item) => !releaseIds.has(item.id));

    let nextStack = [...stack];
    let matchedCount = 0;
    let overflowed = false;

    for (const falling of releasedNodes) {
      const pushed = tryPushOntoStack(nextStack, falling, FRUIT_DROP_TRAY_CAPACITY);
      if (pushed.outcome === "overflow") {
        overflowed = true;
        break;
      }
      if (pushed.outcome === "rescue_match") {
        matchedCount += 1;
        nextStack = pushed.stack;
      } else {
        nextStack = pushed.stack;
      }

      let popped = removeAdjacentTrayPair(nextStack);
      while (popped) {
        matchedCount += 1;
        nextStack = popped.tray;
        popped = removeAdjacentTrayPair(nextStack);
      }
    }

    setRack(nextRack);
    setStack(nextStack);
    if (overflowed) {
      setFailed(true);
      return;
    }
    if (matchedCount > 0) {
      const nextCombo = combo + matchedCount;
      setCombo(nextCombo);
      setComboMax((m) => Math.max(m, nextCombo));
      setScore((s) => s + computeComboPoints(nextCombo));
    } else {
      setCombo(0);
    }
  };

  return (
    <div className="flex h-full flex-col justify-between gap-4 bg-[#1d1a14]/90 p-4 pt-20 pb-24">
      <div className="mx-auto grid w-full max-w-2xl grid-cols-4 gap-2 sm:grid-cols-6">
        {rack.map((node) => {
          const meta = FRUIT_META[node.fruitId];
          return (
            <button
              key={node.id}
              type="button"
              disabled={failed}
              onClick={() => handleTap(node)}
              aria-label={
                node.mysteryHidden
                  ? "Mystery fruit"
                  : `${meta.label}${node.iceHitsRemaining > 0 ? ", frozen" : ""}`
              }
              className={cn(
                "flex min-h-[54px] flex-col items-center justify-center rounded-[var(--radius-md)] border text-xs font-bold transition-transform active:scale-95 disabled:opacity-50",
                node.iceHitsRemaining > 0
                  ? "border-[#9ce9f7] bg-[#163038] text-[#dff8ff]"
                  : "border-white/15 bg-white/8 text-[#f6f1e6]",
              )}
              style={
                !node.mysteryHidden && node.iceHitsRemaining === 0
                  ? { borderColor: meta.color }
                  : undefined
              }
            >
              <span
                className="h-5 w-5 rounded-full"
                style={{
                  backgroundColor: node.mysteryHidden ? "#6b7280" : meta.color,
                }}
              />
              <span className="mt-1 text-[10px] text-[#f6f1e6]/80">
                {node.mysteryHidden ? "?" : meta.label}
                {node.iceHitsRemaining > 0 ? " (Ice)" : ""}
              </span>
            </button>
          );
        })}
      </div>

      {/* Narrow vertical 1-column 4-slot glass tube (bottom → top) */}
      <div className="mx-auto flex flex-col items-center gap-1.5">
        <p className="text-xs font-medium text-[#e8dfcf]/80">
          Stack tube ({stack.length}/{FRUIT_DROP_TRAY_CAPACITY})
        </p>
        <div className="flex w-28 flex-col-reverse gap-1.5 rounded-2xl border-2 border-[#e6af53]/50 bg-[#14120e]/85 p-2">
          {Array.from({ length: FRUIT_DROP_TRAY_CAPACITY }).map((_, idx) => {
            const node = stack[idx];
            const meta = node ? FRUIT_META[node.fruitId] : null;
            return (
              <div
                key={idx}
                className={cn(
                  "flex h-12 items-center justify-center gap-1.5 rounded-xl border border-dashed",
                  node ? "border-white/30 bg-white/10" : "border-white/15 bg-black/20",
                )}
              >
                {meta ? (
                  <>
                    <span className="h-5 w-5 rounded-full" style={{ backgroundColor: meta.color }} />
                    <span className="text-[10px] font-semibold text-[#f6f1e6]">{meta.label}</span>
                  </>
                ) : (
                  <span className="dv-mono text-[10px] text-white/30">{idx + 1}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

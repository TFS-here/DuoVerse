"use client";

import { useEffect, useState } from "react";
import {
  buildLevelFruits,
  computeComboPoints,
  computeStarRating,
  FRUIT_META,
  getFruitDropLevel,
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
 * Lets every player clear levels cleanly without WebGL or motion sickness triggers.
 */
export function FruitDropFallback({ levelNumber, onHudChange }: FruitDropFallbackProps) {
  const spec = getFruitDropLevel(levelNumber);
  const [rack, setRack] = useState<GeneratedFruitNode[]>(() => buildLevelFruits(spec));
  const [pit, setPit] = useState<GeneratedFruitNode[]>([]);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [comboMax, setComboMax] = useState(0);

  useEffect(() => {
    const remainingFruits = rack.length + pit.length;
    const status = remainingFruits === 0 ? "cleared" : "playing";
    onHudChange({
      level: spec.level,
      title: spec.title,
      theme: spec.theme,
      score,
      combo,
      comboMax,
      remainingFruits,
      totalFruits: spec.slots.length,
      overflowSeconds: 0,
      status,
      stars: computeStarRating(false, comboMax, 4),
      boosters: { ...spec.boosters },
      canUndo: false,
    });
  }, [combo, comboMax, onHudChange, pit.length, rack.length, score, spec]);

  const handleTap = (node: GeneratedFruitNode) => {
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

    let nextPit = [...pit, ...releasedNodes];
    let matched = false;
    for (let i = 0; i < nextPit.length; i += 1) {
      const a = nextPit[i]!;
      const partnerIdx = nextPit.findIndex((b, j) => j > i && b.fruitId === a.fruitId);
      if (partnerIdx !== -1) {
        const partnerId = nextPit[partnerIdx]!.id;
        nextPit = nextPit.filter((item) => item.id !== a.id && item.id !== partnerId);
        matched = true;
        break;
      }
    }

    setRack(nextRack);
    setPit(nextPit);
    if (matched) {
      const nextCombo = combo + 1;
      setCombo(nextCombo);
      setComboMax((m) => Math.max(m, nextCombo));
      setScore((s) => s + computeComboPoints(nextCombo));
    } else {
      setCombo(0);
    }
  };

  return (
    <div className="flex h-full flex-col justify-between gap-4 bg-bg-base p-4">
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
        {rack.map((node) => {
          const meta = FRUIT_META[node.fruitId];
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => handleTap(node)}
              aria-label={
                node.mysteryHidden
                  ? "Mystery fruit"
                  : `${meta.label}${node.iceHitsRemaining > 0 ? ", frozen" : ""}`
              }
              className={cn(
                "flex min-h-[52px] flex-col items-center justify-center rounded-[var(--radius-md)] border text-xs font-bold transition-transform active:scale-95",
                node.iceHitsRemaining > 0
                  ? "border-[#9ce9f7] bg-[#163038] text-[#dff8ff]"
                  : "border-border-subtle bg-bg-surface text-text-primary",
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
              <span className="mt-1 text-[10px] text-text-secondary">
                {node.mysteryHidden ? "?" : meta.badge}
                {node.iceHitsRemaining > 0 ? " Ice" : ""}
              </span>
            </button>
          );
        })}
      </div>

      <div className="rounded-[var(--radius-lg)] border border-border-subtle bg-bg-surface p-3">
        <p className="mb-2 text-xs font-medium text-text-muted">
          Glass pit ({pit.length} waiting — 2D reduced-motion view)
        </p>
        <div className="flex min-h-[48px] flex-wrap gap-2">
          {pit.map((node) => {
            const meta = FRUIT_META[node.fruitId];
            return (
              <span
                key={node.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-bg-raised px-2.5 py-1 text-xs font-semibold text-text-primary"
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: meta.color }} />
                {meta.label}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

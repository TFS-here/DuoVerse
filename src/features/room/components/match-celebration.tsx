"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ensureGsapPlugins, gsap, isMotionReduced, useGSAP } from "@/lib/motion/gsap-client";

interface MatchCelebrationProps {
  /** Monotonic key identifying each match outcome (null while match is still running). */
  celebrateKey: string | null;
  outcome: "win" | "loss" | "draw" | "void" | null;
  winnerLabel?: string;
}

interface SparkSpec {
  id: number;
  angleDeg: number;
  dist: number;
  size: number;
  color: string;
}

const SPARK_COLORS = ["#4DD0C4", "#F0A44D", "#F4F2EC"] as const;

/**
 * Refined Midnight Tabletop victory celebration burst:
 * - Zero rainbow confetti: 22 crisp metallic teal/brass/ivory geometric sparks
 * - Expanding brass/teal ring synced to the outcome burst
 * - Pointer-events-none, automatically skipped under reduced motion
 */
export function MatchCelebration({
  celebrateKey,
  outcome,
  winnerLabel,
}: MatchCelebrationProps) {
  const scopeRef = useRef<HTMLDivElement>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [motionOff] = useState<boolean>(() => isMotionReduced());

  const sparks = useMemo<SparkSpec[]>(() => {
    return Array.from({ length: 22 }, (_, i) => ({
      id: i,
      angleDeg: (i / 22) * 360 + (i % 2 === 0 ? 4 : -6),
      dist: 72 + ((i * 29) % 86),
      size: i % 3 === 0 ? 7 : 5,
      color: SPARK_COLORS[i % SPARK_COLORS.length]!,
    }));
  }, []);

  const visibleKey =
    celebrateKey &&
    (outcome === "win" || outcome === "draw") &&
    dismissedKey !== celebrateKey &&
    !motionOff
      ? celebrateKey
      : null;

  useEffect(() => {
    if (!visibleKey) return;
    const timer = window.setTimeout(() => {
      setDismissedKey(visibleKey);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [visibleKey]);

  useGSAP(
    () => {
      ensureGsapPlugins();
      const root = scopeRef.current;
      if (!root || !visibleKey || isMotionReduced()) return;

      const tl = gsap.timeline();

      const ring = root.querySelector("[data-celeb-ring]");
      const badge = root.querySelector("[data-celeb-badge]");
      const sparkEls = root.querySelectorAll<HTMLElement>("[data-celeb-spark]");

      if (ring) {
        tl.fromTo(
          ring,
          { scale: 0.4, opacity: 0.9 },
          { scale: 2.35, opacity: 0, duration: 0.85, ease: "power3.out" },
          0,
        );
      }

      if (badge) {
        tl.fromTo(
          badge,
          { scale: 0.72, y: 14, opacity: 0 },
          { scale: 1, y: 0, opacity: 1, duration: 0.42, ease: "back.out(1.6)" },
          0.04,
        ).to(
          badge,
          { scale: 0.96, y: -8, opacity: 0, duration: 0.34, ease: "power2.in" },
          1.28,
        );
      }

      sparkEls.forEach((el, idx) => {
        const spec = sparks[idx];
        if (!spec) return;
        const rad = (spec.angleDeg * Math.PI) / 180;
        const tx = Math.cos(rad) * spec.dist;
        const ty = Math.sin(rad) * spec.dist;
        tl.fromTo(
          el,
          { x: 0, y: 0, scale: 1, opacity: 1, rotation: spec.angleDeg },
          {
            x: tx,
            y: ty + 28,
            scale: 0.15,
            opacity: 0,
            rotation: spec.angleDeg + (idx % 2 === 0 ? 110 : -110),
            duration: 0.9 + (idx % 4) * 0.08,
            ease: "power3.out",
          },
          0.02 + (idx % 3) * 0.015,
        );
      });
    },
    { dependencies: [visibleKey, sparks], scope: scopeRef },
  );

  if (!visibleKey || !outcome || (outcome !== "win" && outcome !== "draw")) {
    return null;
  }

  return (
    <div
      ref={scopeRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[var(--z-toast)] grid place-items-center overflow-hidden"
    >
      <div className="relative grid place-items-center">
        <span
          data-celeb-ring
          className="absolute h-28 w-28 rounded-full border-2"
          style={{ borderColor: outcome === "win" ? "#F0A44D" : "#4DD0C4" }}
        />

        {outcome === "win" &&
          sparks.map((spec) => (
            <span
              key={spec.id}
              data-celeb-spark
              className="absolute rounded-[2px]"
              style={{
                width: `${spec.size}px`,
                height: `${spec.size * 0.55}px`,
                backgroundColor: spec.color,
              }}
            />
          ))}

        <div
          data-celeb-badge
          className="rounded-full border border-[rgb(240_164_77_/_0.45)] bg-bg-overlay/95 px-6 py-2.5 text-center shadow-overlay-panel backdrop-blur-md"
        >
          <p className="font-display text-lg font-semibold tracking-[-0.01em] text-text-primary">
            {outcome === "win" ? (winnerLabel ? `${winnerLabel} wins` : "Victory") : "Draw match"}
          </p>
        </div>
      </div>
    </div>
  );
}

interface MatchIntroBannerProps {
  /** Monotonic trigger key (changes when status enters `playing`). */
  matchKey: string | null;
  p1Name: string;
  p2Name: string;
  gameName: string;
}

/**
 * Brief (< 0.85s) non-blocking VS entrance band when a match goes live.
 */
export function MatchIntroBanner({
  matchKey,
  p1Name,
  p2Name,
  gameName,
}: MatchIntroBannerProps) {
  const scopeRef = useRef<HTMLDivElement>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [motionOff] = useState<boolean>(() => isMotionReduced());

  const activeKey = matchKey && dismissedKey !== matchKey && !motionOff ? matchKey : null;

  useEffect(() => {
    if (!activeKey) return;
    const timer = window.setTimeout(() => {
      setDismissedKey(activeKey);
    }, 950);
    return () => window.clearTimeout(timer);
  }, [activeKey]);

  useGSAP(
    () => {
      ensureGsapPlugins();
      const root = scopeRef.current;
      if (!root || !activeKey || isMotionReduced()) return;

      const tl = gsap.timeline();
      tl.fromTo(
        root.querySelector("[data-intro-band]"),
        { scaleX: 0.72, opacity: 0 },
        { scaleX: 1, opacity: 1, duration: 0.24, ease: "power3.out" },
      )
        .fromTo(
          root.querySelector("[data-intro-left]"),
          { x: -32, opacity: 0 },
          { x: 0, opacity: 1, duration: 0.26, ease: "power4.out" },
          0.04,
        )
        .fromTo(
          root.querySelector("[data-intro-right]"),
          { x: 32, opacity: 0 },
          { x: 0, opacity: 1, duration: 0.26, ease: "power4.out" },
          0.04,
        )
        .to(
          root,
          { opacity: 0, y: -10, duration: 0.24, ease: "power2.in" },
          0.66,
        );
    },
    { dependencies: [activeKey], scope: scopeRef },
  );

  if (!activeKey) return null;

  return (
    <div
      ref={scopeRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 top-1/2 z-[var(--z-toast)] flex -translate-y-1/2 justify-center px-4"
    >
      <div
        data-intro-band
        className="flex flex-wrap items-center justify-center gap-3 rounded-full border border-[rgb(240_164_77_/_0.35)] bg-bg-overlay/95 px-6 py-3 shadow-overlay-panel backdrop-blur-md sm:gap-5 sm:px-8"
      >
        <span data-intro-left className="text-sm font-semibold text-player-1 sm:text-base">
          {p1Name}
        </span>
        <span className="dv-mono rounded-full bg-bg-base px-2.5 py-0.5 text-[11px] font-semibold text-primary">
          {gameName}
        </span>
        <span data-intro-right className="text-sm font-semibold text-player-2 sm:text-base">
          {p2Name}
        </span>
      </div>
    </div>
  );
}

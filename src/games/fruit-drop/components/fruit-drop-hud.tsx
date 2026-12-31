"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bomb,
  Hand,
  Magnet,
  Maximize2,
  RotateCcw,
  Shuffle,
  Star,
  Undo2,
  Volume2,
  VolumeX,
  Wrench,
  ZoomIn,
} from "lucide-react";
import { FruitDropSceneDynamic } from "@/components/shared/dynamic-3d";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/constants/routes";
import {
  computeLevelXp,
  FRUIT_DROP_LEVELS,
  FRUIT_DROP_TRAY_CAPACITY,
  type BoosterKind,
  type HandSkin,
} from "../../../../packages/game-engines/src/fruit-drop.ts";
import type {
  FruitDropHudSnapshot,
  FruitDropSceneHandle,
  FruitHoverInfo,
  FruitZoomMode,
} from "./fruit-drop-scene";
import { cn } from "@/lib/utils/cn";

const INITIAL_HUD: FruitDropHudSnapshot = {
  level: 1,
  title: FRUIT_DROP_LEVELS[0]!.title,
  theme: FRUIT_DROP_LEVELS[0]!.theme,
  score: 0,
  combo: 0,
  comboMax: 0,
  remainingFruits: FRUIT_DROP_LEVELS[0]!.slots.length,
  totalFruits: FRUIT_DROP_LEVELS[0]!.slots.length,
  trayCount: 0,
  trayCapacity: FRUIT_DROP_TRAY_CAPACITY,
  trayColors: [],
  overflowSeconds: 0,
  status: "loading",
  stars: 3,
  boosters: { ...FRUIT_DROP_LEVELS[0]!.boosters },
  canUndo: false,
};

const BOOSTER_ITEMS: readonly {
  kind: BoosterKind;
  label: string;
  Icon: typeof Magnet;
}[] = [
  { kind: "magnet", label: "Magnet", Icon: Magnet },
  { kind: "shuffle", label: "Shuffle", Icon: Shuffle },
  { kind: "bomb", label: "Bomb", Icon: Bomb },
  { kind: "undo", label: "Undo", Icon: Undo2 },
];

const GLASS_PILL =
  "border border-white/15 bg-[#171510]/74 text-[#f6f1e6] shadow-[0_6px_24px_rgba(12,10,6,0.32)] backdrop-blur-md";

export function FruitDropExperience() {
  const router = useRouter();
  const sceneRef = useRef<FruitDropSceneHandle>(null);
  const [levelNumber, setLevelNumber] = useState(1);
  const [handSkin, setHandSkin] = useState<HandSkin>("glove");
  const [muted, setMuted] = useState(false);
  const [zoomMode, setZoomMode] = useState<FruitZoomMode>("full");
  const [hoverInfo, setHoverInfo] = useState<FruitHoverInfo | null>(null);
  const [hud, setHud] = useState<FruitDropHudSnapshot>(INITIAL_HUD);

  const handleHudChange = useCallback((snapshot: FruitDropHudSnapshot) => {
    setHud(snapshot);
  }, []);

  const handleHoverFruit = useCallback((info: FruitHoverInfo | null) => {
    setHoverInfo(info);
  }, []);

  // Desktop keyboard shortcuts: R restart, Z undo, M mute, V zoom, Esc back to /play
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === "r") {
        sceneRef.current?.restart();
      } else if (k === "z") {
        sceneRef.current?.useBooster("undo");
      } else if (k === "m") {
        setMuted((m) => !m);
      } else if (k === "v") {
        setZoomMode((z) => (z === "close" ? "full" : "close"));
      } else if (e.key === "Escape") {
        router.push(ROUTES.play);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router]);

  const clearedPairs = Math.max(0, Math.floor((hud.totalFruits - hud.remainingFruits) / 2));
  const totalPairs = Math.max(1, Math.floor(hud.totalFruits / 2));
  const progressPct = Math.min(100, Math.round((clearedPairs / totalPairs) * 100));
  const previewXp = computeLevelXp(hud.level, hud.stars);

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-[#1e2116] select-none">
      {/* Layer 0: Natural sunlit golden-hour orchard bokeh backdrop */}
      <Image
        src="/images/art/orchard-backdrop.jpg"
        alt=""
        aria-hidden="true"
        fill
        unoptimized
        loading="eager"
        sizes="100vw"
        className="pointer-events-none scale-[1.04] object-cover object-center blur-[1.5px] brightness-[0.88] saturate-[0.96]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_46%,rgba(255,244,218,0.06)_0%,rgba(24,22,16,0.28)_68%,rgba(14,15,11,0.62)_100%)]"
      />

      {/* Thin top progress hairline (brass fill) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-30 h-[2.5px] bg-white/10"
      >
        <div
          className="h-full bg-[#e6af53] transition-[width] duration-300 ease-out"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Layer 1: Full-bleed edge-to-edge 3D stage */}
      <div className="absolute inset-0 z-10">
        <FruitDropSceneDynamic
          ref={sceneRef}
          levelNumber={levelNumber}
          handSkin={handSkin}
          muted={muted}
          zoomMode={zoomMode}
          onHudChange={handleHudChange}
          onLevelChange={setLevelNumber}
          onHoverFruit={handleHoverFruit}
        />
      </div>

      {/* Top Floating Corner Pills */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5 sm:pt-4">
        {/* Top-Left: Back + Level */}
        <div className={cn("pointer-events-auto flex items-center gap-1 rounded-full p-1", GLASS_PILL)}>
          <Link
            href={ROUTES.play}
            transitionTypes={["nav-back"]}
            aria-label="Back to Play"
            className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[#f6f1e6] transition-colors hover:bg-white/12"
          >
            <ArrowLeft className="h-4 w-4 text-[#e6af53]" aria-hidden="true" />
            <span className="hidden sm:inline">Play</span>
          </Link>
          <span className="h-4 w-px bg-white/15" aria-hidden="true" />
          <span
            title={`${hud.title} · ${hud.theme}`}
            className="dv-mono px-2.5 text-xs font-semibold text-[#f6f1e6]"
          >
            Lv {hud.level}/{FRUIT_DROP_LEVELS.length}
          </span>
        </div>

        {/* Top-Right: Score, Combo, Zoom, Hand Skin, Sound, Restart */}
        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
          <div className={cn("flex h-11 items-center gap-2 rounded-full px-3.5", GLASS_PILL)}>
            <span className="dv-mono text-sm font-semibold tabular-nums text-[#fffaf0]">
              {hud.score.toLocaleString()}
            </span>
            {hud.combo >= 2 && (
              <span className="dv-mono rounded-full bg-[#e6af53] px-2 py-0.5 text-[11px] font-bold text-[#1e1608]">
                ×{hud.combo}
              </span>
            )}
            <span className="dv-mono hidden text-[11px] text-[#e5dccb]/75 md:inline">
              {clearedPairs}/{totalPairs}
            </span>
          </div>

          <div className={cn("flex items-center gap-0.5 rounded-full p-1", GLASS_PILL)}>
            <button
              type="button"
              onClick={() => setZoomMode((z) => (z === "close" ? "full" : "close"))}
              aria-label={zoomMode === "close" ? "Zoom out to full board" : "Zoom in close"}
              title={zoomMode === "close" ? "View: Close (V)" : "View: Full (V)"}
              className="hidden h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold text-[#f6f1e6] transition-colors hover:bg-white/12 sm:inline-flex"
            >
              {zoomMode === "close" ? (
                <Maximize2 className="h-3.5 w-3.5 text-[#e6af53]" aria-hidden="true" />
              ) : (
                <ZoomIn className="h-3.5 w-3.5 text-[#e6af53]" aria-hidden="true" />
              )}
              <span>{zoomMode === "close" ? "Full" : "Close"}</span>
            </button>

            <button
              type="button"
              onClick={() => setHandSkin((s) => (s === "glove" ? "tongs" : "glove"))}
              aria-label={`Switch release tool (currently ${handSkin === "glove" ? "Glove Flick" : "Brass Tongs"})`}
              title={handSkin === "glove" ? "Tool: Glove Flick" : "Tool: Brass Tongs"}
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold text-[#f6f1e6] transition-colors hover:bg-white/12"
            >
              {handSkin === "glove" ? (
                <Hand className="h-3.5 w-3.5 text-[#e6af53]" aria-hidden="true" />
              ) : (
                <Wrench className="h-3.5 w-3.5 text-[#e6af53]" aria-hidden="true" />
              )}
              <span className="hidden md:inline">
                {handSkin === "glove" ? "Glove" : "Tongs"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? "Unmute sound effects" : "Mute sound effects"}
              title={muted ? "Unmute (M)" : "Mute (M)"}
              className="inline-grid h-9 w-9 place-items-center rounded-full text-[#f6f1e6]/85 transition-colors hover:bg-white/12 hover:text-white"
            >
              {muted ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => sceneRef.current?.restart()}
              aria-label="Restart level"
              title="Restart (R)"
              className="inline-grid h-9 w-9 place-items-center rounded-full text-[#f6f1e6]/85 transition-colors hover:bg-white/12 hover:text-white"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Stack Tube Capacity Alert Pill */}
      {hud.trayCount >= hud.trayCapacity && hud.status === "playing" && (
        <div className="pointer-events-none absolute inset-x-0 top-16 z-20 flex justify-center px-3">
          <span className="dv-mono rounded-full border border-[#ff7d7d]/60 bg-[#321212]/82 px-3.5 py-1.5 text-xs font-semibold text-[#ffd1d1] shadow-lg backdrop-blur-md">
            Tube full ({hud.trayCount}/{hud.trayCapacity}) — match the top fruit to save it!
          </span>
        </div>
      )}

      {/* Bottom Quiet Hover Readout + Inline Stack Pips & Floating Booster Dock */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-2 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3.5">
        {hoverInfo && hud.status === "playing" && (
          <div
            className={cn(
              "flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium transition-opacity",
              GLASS_PILL,
            )}
          >
            <span
              className="h-2.5 w-2.5 rounded-full ring-1 ring-white/30"
              style={{ backgroundColor: hoverInfo.color }}
              aria-hidden="true"
            />
            <span className="text-[#fffaf0]">{hoverInfo.label}</span>
            {hoverInfo.detail && (
              <span className="text-[#e6af53]">· {hoverInfo.detail}</span>
            )}
          </div>
        )}

        {/* Mobile-only pip pill sits in open orchard air above the dock */}
        <div
          aria-label={`Stack height ${hud.trayCount} of ${hud.trayCapacity}`}
          className={cn(
            "flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-semibold sm:hidden",
            GLASS_PILL,
            hud.trayCount >= hud.trayCapacity && "border-[#ff7d7d]/60 text-[#ffd1d1]",
          )}
        >
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {Array.from({ length: hud.trayCapacity }).map((_, idx) => {
              const col = hud.trayColors[idx];
              return (
                <span
                  key={idx}
                  className={cn(
                    "h-2.5 w-2.5 rounded-full border transition-all",
                    col ? "scale-105 border-white/40" : "border-white/25 bg-white/10",
                  )}
                  style={col ? { backgroundColor: col } : undefined}
                />
              );
            })}
          </div>
          <span className="dv-mono tabular-nums">
            {hud.trayCount}/{hud.trayCapacity}
          </span>
        </div>

        <div
          className={cn(
            "pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-full p-1.5",
            GLASS_PILL,
          )}
        >
          {/* Desktop inline pip gauge keeps the glass tube's brass base collar 100% unobstructed */}
          <div
            aria-label={`Stack height ${hud.trayCount} of ${hud.trayCapacity}`}
            className={cn(
              "hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold sm:flex",
              hud.trayCount >= hud.trayCapacity && "text-[#ffd1d1]",
            )}
          >
            <div className="flex items-center gap-1" aria-hidden="true">
              {Array.from({ length: hud.trayCapacity }).map((_, idx) => {
                const col = hud.trayColors[idx];
                return (
                  <span
                    key={idx}
                    className={cn(
                      "h-2.5 w-2.5 rounded-full border transition-all",
                      col ? "scale-105 border-white/45" : "border-white/25 bg-white/10",
                    )}
                    style={col ? { backgroundColor: col } : undefined}
                  />
                );
              })}
            </div>
            <span className="dv-mono tabular-nums text-[#f6f1e6]">
              {hud.trayCount}/{hud.trayCapacity}
            </span>
          </div>
          <span className="mx-0.5 hidden h-5 w-px bg-white/15 sm:block" aria-hidden="true" />
          {BOOSTER_ITEMS.map(({ kind, label, Icon }) => {
            const count = hud.boosters[kind];
            const disabled =
              hud.status !== "playing" || count <= 0 || (kind === "undo" && !hud.canUndo);
            return (
              <button
                key={kind}
                type="button"
                disabled={disabled}
                onClick={() => sceneRef.current?.useBooster(kind)}
                title={kind === "undo" ? "Undo (Z)" : label}
                className={cn(
                  "inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-all",
                  disabled
                    ? "cursor-not-allowed text-[#f6f1e6]/55"
                    : "text-[#f6f1e6] hover:bg-white/14 active:scale-95",
                )}
              >
                <Icon
                  className={cn("h-3.5 w-3.5", disabled ? "text-[#f6f1e6]/45" : "text-[#e6af53]")}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">{label}</span>
                <span className="dv-mono rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-[#fffaf0]/90">
                  {count}
                </span>
              </button>
            );
          })}

          <span className="mx-0.5 hidden h-5 w-px bg-white/15 sm:block" aria-hidden="true" />

          <select
            id="fruit-drop-level-select"
            name="level"
            aria-label="Select level"
            value={levelNumber}
            onChange={(e) => setLevelNumber(Number(e.target.value))}
            className="dv-mono h-[38px] rounded-full bg-white/8 px-3 text-xs font-semibold text-[#f6f1e6] outline-none transition-colors hover:bg-white/14 focus:ring-2 focus:ring-[#e6af53]/70"
          >
            {FRUIT_DROP_LEVELS.map((lv) => (
              <option key={lv.level} value={lv.level} className="bg-[#1e1b14] text-[#f6f1e6]">
                {lv.level}. {lv.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Level Cleared / Failed Frosted Overlay */}
      {(hud.status === "cleared" || hud.status === "failed") && (
        <div className="absolute inset-0 z-30 grid place-items-center bg-[#12110c]/55 p-4 backdrop-blur-sm">
          <div className={cn("w-full max-w-sm rounded-[var(--radius-xl)] p-6 text-center", GLASS_PILL)}>
            {hud.status === "cleared" ? (
              <>
                <div className="flex justify-center gap-1.5" aria-label={`${hud.stars} of 3 stars`}>
                  {[1, 2, 3].map((n) => (
                    <Star
                      key={n}
                      className={cn(
                        "h-7 w-7",
                        n <= hud.stars ? "fill-[#e6af53] text-[#e6af53]" : "text-white/25",
                      )}
                      aria-hidden="true"
                    />
                  ))}
                </div>
                <h2 className="mt-3 font-display text-2xl font-semibold text-[#fffaf0]">
                  Level {hud.level} cleared!
                </h2>
                <p className="dv-mono mt-1 text-sm text-[#e8dfcf]/85">
                  Score {hud.score.toLocaleString()} · Max combo ×{Math.max(1, hud.comboMax)}
                </p>
                <p className="mt-1.5 text-xs text-[#e8dfcf]/65">
                  Solo preview (+{previewXp} XP preview — server XP persistence coming next)
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                  {hud.level < FRUIT_DROP_LEVELS.length ? (
                    <Button size="lg" onClick={() => sceneRef.current?.nextLevel()}>
                      Next level
                    </Button>
                  ) : (
                    <Button
                      size="lg"
                      onClick={() => {
                        setLevelNumber(1);
                        sceneRef.current?.restart();
                      }}
                    >
                      Play again from Lv 1
                    </Button>
                  )}
                  <Button
                    size="lg"
                    variant="secondary"
                    onClick={() => sceneRef.current?.restart()}
                  >
                    Replay
                  </Button>
                </div>
              </>
            ) : (
              <>
                <h2 className="font-display text-2xl font-semibold text-[#fffaf0]">
                  Tube overflowed!
                </h2>
                <p className="mt-1.5 text-sm text-[#e8dfcf]/85">
                  The tube stacks up to 4 fruits tall. Drop matching fruits back-to-back to turn them into juice — at 4/4, matching the top fruit saves you!
                </p>
                <div className="mt-5 flex justify-center gap-2.5">
                  <Button size="lg" onClick={() => sceneRef.current?.restart()}>
                    Try again
                  </Button>
                  <Button asChild size="lg" variant="secondary">
                    <Link href={ROUTES.play}>Back to Play</Link>
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

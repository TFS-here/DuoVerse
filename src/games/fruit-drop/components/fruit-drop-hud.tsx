"use client";

import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import {
  ArrowLeft,
  Bomb,
  Hand,
  Magnet,
  RotateCcw,
  Shuffle,
  Star,
  Undo2,
  Volume2,
  VolumeX,
  Wrench,
} from "lucide-react";
import { FruitDropSceneDynamic } from "@/components/shared/dynamic-3d";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/constants/routes";
import {
  computeLevelXp,
  FRUIT_DROP_LEVELS,
  type BoosterKind,
  type HandSkin,
} from "../../../../packages/game-engines/src/fruit-drop.ts";
import type { FruitDropHudSnapshot, FruitDropSceneHandle } from "./fruit-drop-scene";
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

export function FruitDropExperience() {
  const sceneRef = useRef<FruitDropSceneHandle>(null);
  const [levelNumber, setLevelNumber] = useState(1);
  const [handSkin, setHandSkin] = useState<HandSkin>("glove");
  const [muted, setMuted] = useState(false);
  const [hud, setHud] = useState<FruitDropHudSnapshot>(INITIAL_HUD);

  const handleHudChange = useCallback((snapshot: FruitDropHudSnapshot) => {
    setHud(snapshot);
  }, []);

  const clearedPairs = Math.max(0, Math.floor((hud.totalFruits - hud.remainingFruits) / 2));
  const totalPairs = Math.max(1, Math.floor(hud.totalFruits / 2));
  const previewXp = computeLevelXp(hud.level, hud.stars);

  return (
    <div className="mx-auto flex h-[calc(100dvh-var(--topbar)-var(--activity)-16px)] min-h-[560px] max-w-[960px] flex-col gap-2.5 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1 sm:gap-3 sm:px-4">
      {/* Compact Header Bar */}
      <header className="dv-surface flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Button asChild variant="ghost" size="sm" className="h-9 px-2">
            <Link href={ROUTES.play} transitionTypes={["nav-back"]} aria-label="Back to Play">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Play</span>
            </Link>
          </Button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate font-display text-sm font-semibold text-text-primary sm:text-base">
                Fruit Funnel
              </h1>
              <span className="dv-mono rounded-full border border-border-subtle bg-bg-raised px-2 py-0.5 text-[11px] font-semibold text-primary">
                Lv {hud.level}/{FRUIT_DROP_LEVELS.length}
              </span>
            </div>
            <p className="hidden truncate text-[11px] text-text-muted sm:block">
              {hud.title} · {hud.theme}
            </p>
          </div>
        </div>

        {/* Live Telemetry + Skin & Sound Toggles */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <div className="dv-mono rounded-[var(--radius-sm)] bg-bg-raised px-2.5 py-1 text-xs font-semibold text-text-primary">
            {hud.score.toLocaleString()}
          </div>
          {hud.combo >= 2 && (
            <span className="dv-mono rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-text-on-accent">
              ×{hud.combo}
            </span>
          )}
          <span className="dv-mono hidden rounded-[var(--radius-sm)] border border-border-subtle px-2 py-1 text-[11px] text-text-secondary md:inline-block">
            {clearedPairs}/{totalPairs} pairs
          </span>

          <button
            type="button"
            onClick={() => setHandSkin((s) => (s === "glove" ? "tongs" : "glove"))}
            aria-label={`Switch release tool (currently ${handSkin === "glove" ? "Glove Flick" : "Brass Tongs"})`}
            title={handSkin === "glove" ? "Skin: Glove Flick" : "Skin: Brass Tongs"}
            className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-sm)] border border-border-subtle bg-bg-raised px-2.5 text-xs font-semibold text-text-primary transition-colors hover:border-primary"
          >
            {handSkin === "glove" ? (
              <Hand className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            ) : (
              <Wrench className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {handSkin === "glove" ? "Glove" : "Tongs"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? "Unmute sound effects" : "Mute sound effects"}
            className="inline-grid h-9 w-9 place-items-center rounded-[var(--radius-sm)] border border-border-subtle bg-bg-raised text-text-secondary hover:text-text-primary"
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
            className="inline-grid h-9 w-9 place-items-center rounded-[var(--radius-sm)] border border-border-subtle bg-bg-raised text-text-secondary hover:text-text-primary"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Main 3D Stage */}
      <div className="dv-surface relative min-h-[380px] flex-1 overflow-hidden rounded-[var(--radius-xl)] bg-[radial-gradient(circle_at_50%_20%,#1e242e_0%,#111419_68%,#0d0f13_100%)]">
        <FruitDropSceneDynamic
          ref={sceneRef}
          levelNumber={levelNumber}
          handSkin={handSkin}
          muted={muted}
          onHudChange={handleHudChange}
          onLevelChange={setLevelNumber}
        />

        {hud.overflowSeconds > 0.25 && hud.status === "playing" && (
          <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-3">
            <span className="dv-mono rounded-full border border-danger/60 bg-bg-overlay/90 px-3 py-1 text-xs font-semibold text-danger backdrop-blur-md">
              Overflow in {Math.max(0, 3 - hud.overflowSeconds).toFixed(1)}s — clear pairs!
            </span>
          </div>
        )}

        {(hud.status === "cleared" || hud.status === "failed") && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-bg-base/70 p-4 backdrop-blur-sm">
            <div className="dv-surface w-full max-w-sm rounded-[var(--radius-xl)] p-6 text-center shadow-overlay-panel">
              {hud.status === "cleared" ? (
                <>
                  <div className="flex justify-center gap-1.5" aria-label={`${hud.stars} of 3 stars`}>
                    {[1, 2, 3].map((n) => (
                      <Star
                        key={n}
                        className={cn(
                          "h-7 w-7",
                          n <= hud.stars
                            ? "fill-primary text-primary"
                            : "text-border-strong",
                        )}
                        aria-hidden="true"
                      />
                    ))}
                  </div>
                  <h2 className="mt-3 font-display text-2xl font-semibold text-text-primary">
                    Level {hud.level} cleared!
                  </h2>
                  <p className="dv-mono mt-1 text-sm text-text-secondary">
                    Score {hud.score.toLocaleString()} · Max combo ×{Math.max(1, hud.comboMax)}
                  </p>
                  <p className="mt-1.5 text-xs text-text-muted">
                    Solo preview (+{previewXp} XP preview — server XP persistence coming in Phase 4)
                  </p>
                  <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                    {hud.level < FRUIT_DROP_LEVELS.length ? (
                      <Button size="lg" onClick={() => sceneRef.current?.nextLevel()}>
                        Next level
                      </Button>
                    ) : (
                      <Button size="lg" onClick={() => { setLevelNumber(1); sceneRef.current?.restart(); }}>
                        Play again from Lv 1
                      </Button>
                    )}
                    <Button size="lg" variant="secondary" onClick={() => sceneRef.current?.restart()}>
                      Replay
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <h2 className="font-display text-2xl font-semibold text-text-primary">
                    Pit overflowed!
                  </h2>
                  <p className="mt-1.5 text-sm text-text-secondary">
                    Keep matching pairs before the glass pit fills above the brass rim.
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

      {/* Bottom Booster Dock + Quick Level Jump */}
      <footer className="dv-surface flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] px-3 py-2 sm:px-4">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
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
                className={cn(
                  "inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] border px-2.5 text-xs font-semibold transition-colors sm:px-3",
                  disabled
                    ? "cursor-not-allowed border-border-subtle text-text-muted opacity-50"
                    : "border-border-subtle bg-bg-raised text-text-primary hover:border-primary active:scale-95",
                )}
              >
                <Icon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>{label}</span>
                <span className="dv-mono rounded-full bg-bg-base px-1.5 text-[10px] text-text-secondary">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-text-secondary">
          <span className="hidden sm:inline">Level</span>
          <select
            aria-label="Select level"
            value={levelNumber}
            onChange={(e) => setLevelNumber(Number(e.target.value))}
            className="dv-mono h-9 rounded-[var(--radius-sm)] border border-border-subtle bg-bg-raised px-2 text-xs font-semibold text-text-primary"
          >
            {FRUIT_DROP_LEVELS.map((lv) => (
              <option key={lv.level} value={lv.level}>
                {lv.level}. {lv.title}
              </option>
            ))}
          </select>
        </label>
      </footer>
    </div>
  );
}

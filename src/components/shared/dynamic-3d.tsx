"use client";

import dynamic from "next/dynamic";
import { GameArt } from "@/components/shared/game-art";
import { Logo } from "@/components/shared/logo";

export const DuoMedallion3DDynamic = dynamic(
  () => import("@/components/shared/duo-medallion-3d").then((m) => m.DuoMedallion3D),
  {
    ssr: false,
    loading: () => (
      <div className="grid h-[76px] w-[76px] shrink-0 place-items-center">
        <Logo size={48} />
      </div>
    ),
  },
);

export const GameOrbitPreview3DDynamic = dynamic(
  () => import("@/components/shared/game-orbit-preview-3d").then((m) => m.GameOrbitPreview3D),
  {
    ssr: false,
    loading: () => <GameArt gameId="tic-tac-toe" className="h-full" />,
  },
);

export const PlayerToken3DDynamic = dynamic(
  () => import("@/components/shared/player-token-3d").then((m) => m.PlayerToken3D),
  {
    ssr: false,
    loading: () => <span className="block h-11 w-11 shrink-0 rounded-full bg-bg-raised" />,
  },
);

export const TicTacToeBoard3DDynamic = dynamic(
  () =>
    import("@/games/tic-tac-toe/components/tic-tac-toe-board-3d").then(
      (m) => m.TicTacToeBoard3D,
    ),
  { ssr: false },
);

export const FourInARowBoard3DDynamic = dynamic(
  () =>
    import("@/games/four-in-a-row/components/four-in-a-row-board-3d").then(
      (m) => m.FourInARowBoard3D,
    ),
  { ssr: false },
);

export const MemoryMatchBoard3DDynamic = dynamic(
  () =>
    import("@/games/memory-match/components/memory-match-board-3d").then(
      (m) => m.MemoryMatchBoard3D,
    ),
  { ssr: false },
);

export const FruitDropSceneDynamic = dynamic(
  () =>
    import("@/games/fruit-drop/components/fruit-drop-scene").then(
      (m) => m.FruitDropScene,
    ),
  { ssr: false },
);

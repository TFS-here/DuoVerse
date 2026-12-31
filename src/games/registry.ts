import type { CatalogGameId, GameCategory, GameId } from "@/types";
import { ROUTES } from "@/lib/constants/routes";

export type GameMode = "local_2p" | "simulated_peer";

export interface GameRegistryEntry {
  readonly id: CatalogGameId;
  readonly name: string;
  readonly category: GameCategory;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly playersLabel: string;
  readonly roundLengthLabel: string;
  readonly description: string;
  readonly howToPlay: readonly [string, string, string];
  readonly artKey: CatalogGameId;
  readonly modes: readonly GameMode[];
  readonly turnTimerSeconds: number;
  readonly status: "playable" | "preview_only" | "coming_soon";
  readonly detailRoute: string;
  readonly canCreateRoom: boolean;
}

/**
 * Modular Game Registry — single source of truth for game metadata, supported modes,
 * player counts, art keys, and routes. No dynamic/untrusted code loading is used;
 * each game's engine and UI live in an isolated statically imported module under `src/games/`.
 */
export const GAME_REGISTRY: Readonly<Record<CatalogGameId, GameRegistryEntry>> = {
  "fruit-drop": {
    id: "fruit-drop",
    name: "Fruit Funnel 3D",
    category: "arcade",
    minPlayers: 1,
    maxPlayers: 1,
    playersLabel: "Solo · 12 lv",
    roundLengthLabel: "2–4 min",
    description:
      "Flick hanging fruits down brass chutes into a glass pit — match identical pairs before it overflows.",
    howToPlay: [
      "Tap stuck fruits to knock them down the walnut & brass sloped funnel.",
      "Two matching fruits touching in the glass pit pop together for combo points.",
      "Clear ice coatings, roped pairs, moving rails, and mystery orbs across 12 levels.",
    ],
    artKey: "fruit-drop",
    modes: [],
    turnTimerSeconds: 0,
    status: "playable",
    detailRoute: "/play/fruit-drop",
    canCreateRoom: false,
  },
  "tic-tac-toe": {
    id: "tic-tac-toe",
    name: "Tic Tac Toe",
    category: "strategy",
    minPlayers: 2,
    maxPlayers: 2,
    playersLabel: "2 players",
    roundLengthLabel: "1 min",
    description: "Classic three-in-a-row duels with quick rematches.",
    howToPlay: [
      "Take turns placing your X or O mark on an empty square of the 3×3 board.",
      "Line up three of your marks horizontally, vertically, or diagonally to win.",
      "Rematch right away — the starting player alternates each round.",
    ],
    artKey: "tic-tac-toe",
    modes: ["simulated_peer", "local_2p"],
    turnTimerSeconds: 30,
    status: "playable",
    detailRoute: ROUTES.gameDetail("tic-tac-toe"),
    canCreateRoom: true,
  },
  "four-in-a-row": {
    id: "four-in-a-row",
    name: "Four in a Row",
    category: "strategy",
    minPlayers: 2,
    maxPlayers: 2,
    playersLabel: "2 players",
    roundLengthLabel: "3 min",
    description: "Drop discs into columns and connect four before your friend does.",
    howToPlay: [
      "Pick one of the seven columns to drop your disc to the lowest open slot.",
      "Build a run of four solid cyan or ringed amber discs in any direction.",
      "Block your opponent’s lines while setting up two threats at once.",
    ],
    artKey: "four-in-a-row",
    modes: ["simulated_peer", "local_2p"],
    turnTimerSeconds: 30,
    status: "playable",
    detailRoute: ROUTES.gameDetail("four-in-a-row"),
    canCreateRoom: true,
  },
  "memory-match": {
    id: "memory-match",
    name: "Memory Match",
    category: "memory",
    minPlayers: 2,
    maxPlayers: 2,
    playersLabel: "2 players",
    roundLengthLabel: "3 min",
    description:
      "Take turns flipping cards. Remember what your friend reveals and claim more pairs.",
    howToPlay: [
      "Flip two face-down cards on your turn to look for a matching pair.",
      "Find a pair to keep the point and earn another turn right away.",
      "Misses flip back after one second — remember positions to win the most pairs.",
    ],
    artKey: "memory-match",
    modes: ["simulated_peer", "local_2p"],
    turnTimerSeconds: 20,
    status: "playable",
    detailRoute: ROUTES.gameDetail("memory-match"),
    canCreateRoom: true,
  },
  "fruit-slicer": {
    id: "fruit-slicer",
    name: "Fruit Slicer",
    category: "arcade",
    minPlayers: 2,
    maxPlayers: 2,
    playersLabel: "2 players",
    roundLengthLabel: "TBD",
    description: "Planned for a future release after Release 1 launch.",
    howToPlay: [
      "Planned arcade score race for a future release.",
      "Not open during Release 1.",
      "Stay tuned after the core board games ship.",
    ],
    artKey: "fruit-slicer",
    modes: [],
    turnTimerSeconds: 0,
    status: "coming_soon",
    detailRoute: ROUTES.gameDetail("fruit-slicer"),
    canCreateRoom: false,
  },
};

export const ALL_CATALOG_GAME_IDS: readonly CatalogGameId[] = [
  "fruit-drop",
  "tic-tac-toe",
  "four-in-a-row",
  "memory-match",
];

export const ROOM_SUPPORTED_GAME_IDS: readonly GameId[] = [
  "tic-tac-toe",
  "four-in-a-row",
  "memory-match",
];

export const GAME_CATEGORIES: readonly { id: "all" | GameCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "strategy", label: "Strategy" },
  { id: "memory", label: "Memory" },
  { id: "arcade", label: "Arcade" },
];

export function isCatalogGameId(value: string): value is CatalogGameId {
  return value in GAME_REGISTRY;
}

export function isRoomSupportedGameId(value: string): value is GameId {
  return ROOM_SUPPORTED_GAME_IDS.includes(value as GameId);
}

export function getGamesByCategory(category: "all" | GameCategory): GameRegistryEntry[] {
  const entries = ALL_CATALOG_GAME_IDS.map((id) => GAME_REGISTRY[id]);
  if (category === "all") return entries;
  return entries.filter((entry) => entry.category === category);
}

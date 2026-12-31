import type { CatalogGameId, GameDefinition, GameId } from "@/types";

export const GAMES: Record<CatalogGameId, GameDefinition> = {
  "fruit-drop": {
    id: "fruit-drop",
    name: "Fruit Funnel 3D",
    category: "arcade",
    playersLabel: "Solo · 12 lv",
    roundLengthLabel: "2–4 min",
    description:
      "Flick hanging fruits down brass chutes into a glass pit — match identical pairs before it overflows.",
  },
  "tic-tac-toe": {
    id: "tic-tac-toe",
    name: "Tic Tac Toe",
    category: "strategy",
    playersLabel: "2 players",
    roundLengthLabel: "1 min",
    description: "Classic three-in-a-row duels with quick rematches.",
  },
  "four-in-a-row": {
    id: "four-in-a-row",
    name: "Four in a Row",
    category: "strategy",
    playersLabel: "2 players",
    roundLengthLabel: "3 min",
    description: "Drop discs into columns and connect four before your friend does.",
  },
  "memory-match": {
    id: "memory-match",
    name: "Memory Match",
    category: "memory",
    playersLabel: "2 players",
    roundLengthLabel: "3 min",
    description:
      "Take turns flipping cards. Remember what your friend reveals and claim more pairs.",
  },
  "fruit-slicer": {
    id: "fruit-slicer",
    name: "Fruit Slicer",
    category: "arcade",
    playersLabel: "2 players",
    roundLengthLabel: "TBD",
    description: "Planned for a future release after Release 1 launch.",
    comingSoon: true,
  },
};

export const PLAYABLE_GAME_IDS: readonly GameId[] = [
  "tic-tac-toe",
  "four-in-a-row",
  "memory-match",
];

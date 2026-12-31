/**
 * Centralized SVG artwork palettes — Midnight Tabletop direction.
 * Obsidian-slate neutrals, teal-ceramic Player 1, brushed brass-amber Player 2,
 * warm rose strictly for mutual Duo identity.
 */

export const ART_TOKENS = {
  ink: "#0E1013",
  primary: "#F0A44D",
  duo: "#EE8A8E",
  player1: "#4DD0C4",
  player2: "#F0A44D",
  success: "#3ED598",
  surface: "#15181E",
  overlay: "#252A34",
  borderStrong: "#636A78",
  textPrimary: "#F4F2EC",
  textMuted: "#949AA6",
} as const;

export const GAME_ART_PALETTES = {
  "tic-tac-toe": {
    bg: "#13171D",
    glowCircle: "#1D242E",
    gridLine: "#38414E",
    p1: ART_TOKENS.player1,
    p2: ART_TOKENS.player2,
    strike: ART_TOKENS.textPrimary,
  },
  "four-in-a-row": {
    bg: "#151412",
    glowCircle: "#24201B",
    board: "#232832",
    emptyHole: "#111419",
    p1: ART_TOKENS.player1,
    p2: ART_TOKENS.player2,
    ink: ART_TOKENS.ink,
  },
  "memory-match": {
    bg: "#101718",
    glowCircle: "#162426",
    cardBack: "#222832",
    cardFront: ART_TOKENS.textPrimary,
    cardIcon: ART_TOKENS.player2,
    sparkle: ART_TOKENS.player1,
    ink: ART_TOKENS.ink,
  },
  "fruit-drop": {
    bg: "#12161C",
    glowCircle: "#1E2A2B",
    walnut: "#5C4028",
    brass: ART_TOKENS.player2,
    teal: ART_TOKENS.player1,
    ink: ART_TOKENS.ink,
  },
  "fruit-slicer": {
    bg: "#191516",
    glowCircle: "#2A2022",
    accent: ART_TOKENS.duo,
    highlight: ART_TOKENS.player2,
  },
} as const;

export const AVATAR_PRESET_PALETTES = {
  tasnim: {
    bg: "#1F2C33",
    skin: "#C98E66",
    hair: "#16181E",
    outfit: "#4DD0C4",
    hairStyle: "short" as const,
    accessory: "phones" as const,
  },
  nusrat: {
    bg: "#3B2428",
    skin: "#E0AC85",
    hair: "#211618",
    outfit: "#EE8A8E",
    hairStyle: "long" as const,
    accessory: "glasses" as const,
  },
  rafi: {
    bg: "#1A323A",
    skin: "#B57C55",
    hair: "#14171D",
    outfit: "#4DD0C4",
    hairStyle: "spike" as const,
    accessory: "none" as const,
  },
  mahin: {
    bg: "#362B1D",
    skin: "#D29A72",
    hair: "#2B1E14",
    outfit: "#F0A44D",
    hairStyle: "short" as const,
    accessory: "glasses" as const,
  },
  sadia: {
    bg: "#1A332A",
    skin: "#EBBD98",
    hair: "#1D1A18",
    outfit: "#3ED598",
    hairStyle: "bun" as const,
    accessory: "none" as const,
  },
  arif: {
    bg: "#262B35",
    skin: "#A87250",
    hair: "#121418",
    outfit: "#B2B6BE",
    hairStyle: "spike" as const,
    accessory: "phones" as const,
  },
  kamal: {
    bg: "#2E2620",
    skin: "#B9805C",
    hair: "#181512",
    outfit: "#F0A44D",
    hairStyle: "short" as const,
    accessory: "none" as const,
  },
} as const;

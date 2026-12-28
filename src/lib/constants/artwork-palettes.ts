/**
 * Centralized SVG artwork palettes extracted verbatim from the HTML prototype.
 * Keeping illustration pigments here avoids scattering raw hex codes across components
 * while strictly matching DuoVerse's visual identity.
 */

export const ART_TOKENS = {
  ink: "#150F2E",
  primary: "#A78BFA",
  duo: "#F7A8D2",
  player1: "#5EDDF0",
  player2: "#FFC857",
  success: "#4ADE9A",
  surface: "#181433",
  overlay: "#2C2657",
  borderStrong: "#7A72B8",
  textPrimary: "#F5F3FF",
  textMuted: "#A29CCB",
} as const;

export const GAME_ART_PALETTES = {
  "tic-tac-toe": {
    bg: "#1C2250",
    glowCircle: "#26306A",
    gridLine: ART_TOKENS.borderStrong,
    p1: ART_TOKENS.player1,
    p2: ART_TOKENS.player2,
    strike: ART_TOKENS.textPrimary,
  },
  "four-in-a-row": {
    bg: "#2A1F55",
    glowCircle: "#35286C",
    board: "#4B3A9B",
    emptyHole: "#1C163F",
    p1: ART_TOKENS.player1,
    p2: ART_TOKENS.player2,
    ink: ART_TOKENS.ink,
  },
  "memory-match": {
    bg: "#123A4A",
    glowCircle: "#17495A",
    cardBack: ART_TOKENS.primary,
    cardFront: ART_TOKENS.textPrimary,
    cardIcon: ART_TOKENS.player2,
    sparkle: ART_TOKENS.player1,
    ink: ART_TOKENS.ink,
  },
  "fruit-slicer": {
    bg: "#2B1B42",
    glowCircle: "#3D255B",
    accent: ART_TOKENS.duo,
    highlight: ART_TOKENS.player2,
  },
} as const;

export const AVATAR_PRESET_PALETTES = {
  tasnim: {
    bg: "#3D3178",
    skin: "#C98E66",
    hair: "#1D1530",
    outfit: "#A78BFA",
    hairStyle: "short" as const,
    accessory: "phones" as const,
  },
  nusrat: {
    bg: "#5A2F5C",
    skin: "#E0AC85",
    hair: "#2A1620",
    outfit: "#F7A8D2",
    hairStyle: "long" as const,
    accessory: "glasses" as const,
  },
  rafi: {
    bg: "#1F4A63",
    skin: "#B57C55",
    hair: "#171226",
    outfit: "#5EDDF0",
    hairStyle: "spike" as const,
    accessory: "none" as const,
  },
  mahin: {
    bg: "#4D3A1F",
    skin: "#D29A72",
    hair: "#3A2414",
    outfit: "#FFC857",
    hairStyle: "short" as const,
    accessory: "glasses" as const,
  },
  sadia: {
    bg: "#1F4D3D",
    skin: "#EBBD98",
    hair: "#241733",
    outfit: "#4ADE9A",
    hairStyle: "bun" as const,
    accessory: "none" as const,
  },
  arif: {
    bg: "#2F2A52",
    skin: "#A87250",
    hair: "#100C1C",
    outfit: "#C4BFE6",
    hairStyle: "spike" as const,
    accessory: "phones" as const,
  },
  kamal: {
    bg: "#3E2C59",
    skin: "#B9805C",
    hair: "#1E1426",
    outfit: "#A78BFA",
    hairStyle: "short" as const,
    accessory: "none" as const,
  },
} as const;

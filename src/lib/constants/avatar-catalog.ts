/**
 * Configurable placeholder avatar catalog and built-in profile covers for M2.
 * Uses DuoVerse-compatible tones and explicitly avoids custom image uploads.
 * Final illustrated assets are pending (Stage 7).
 */

import type { AvatarAccessoryId, AvatarConfig, AvatarHairId } from "@/types";

export interface SwatchOption {
  id: string;
  label: string;
  value: string;
}

export interface HairStyleOption {
  id: AvatarHairId;
  label: string;
}

export interface AccessoryOption {
  id: AvatarAccessoryId;
  label: string;
  description: string;
}

export interface ProfileCoverPreset {
  id: string;
  label: string;
  bgBase: string;
  shapePrimary: string;
  shapeSecondary: string;
  pattern: "orbits" | "grid" | "waves" | "diamonds";
}

export const AVATAR_SKIN_OPTIONS: readonly SwatchOption[] = [
  { id: "warm-1", label: "Porcelain", value: "#EBBD98" },
  { id: "warm-2", label: "Sand", value: "#E0AC85" },
  { id: "warm-3", label: "Honey", value: "#D29A72" },
  { id: "warm-4", label: "Caramel", value: "#C98E66" },
  { id: "warm-5", label: "Chestnut", value: "#B57C55" },
  { id: "warm-6", label: "Espresso", value: "#8E5A3C" },
];

export const AVATAR_HAIR_STYLE_OPTIONS: readonly HairStyleOption[] = [
  { id: "short", label: "Short" },
  { id: "long", label: "Long" },
  { id: "spike", label: "Spiky" },
  { id: "bun", label: "Top bun" },
];

export const AVATAR_HAIR_COLOR_OPTIONS: readonly SwatchOption[] = [
  { id: "midnight", label: "Midnight", value: "#100C1C" },
  { id: "obsidian", label: "Obsidian", value: "#1D1530" },
  { id: "espresso", label: "Dark brown", value: "#2A1620" },
  { id: "chestnut", label: "Chestnut", value: "#3A2414" },
  { id: "auburn", label: "Auburn", value: "#6B2F2F" },
  { id: "silver", label: "Silver", value: "#A29CCB" },
];

export const AVATAR_OUTFIT_OPTIONS: readonly SwatchOption[] = [
  { id: "lavender", label: "Lavender", value: "#A78BFA" },
  { id: "soft-pink", label: "Soft pink", value: "#F7A8D2" },
  { id: "cyan", label: "Sky cyan", value: "#5EDDF0" },
  { id: "amber", label: "Warm amber", value: "#FFC857" },
  { id: "emerald", label: "Mint green", value: "#4ADE9A" },
  { id: "periwinkle", label: "Periwinkle", value: "#C4BFE6" },
];

export const AVATAR_BACKDROP_BY_OUTFIT: Record<string, string> = {
  "#A78BFA": "#3D3178",
  "#F7A8D2": "#5A2F5C",
  "#5EDDF0": "#1F4A63",
  "#FFC857": "#4D3A1F",
  "#4ADE9A": "#1F4D3D",
  "#C4BFE6": "#2F2A52",
};

export const AVATAR_ACCESSORY_OPTIONS: readonly AccessoryOption[] = [
  { id: "none", label: "None", description: "Clean portrait" },
  { id: "glasses", label: "Glasses", description: "Round frames" },
  { id: "phones", label: "Headphones", description: "Studio headset" },
];

export const PROFILE_COVER_PRESETS: readonly ProfileCoverPreset[] = [
  {
    id: "cosmic-orbits",
    label: "Cosmic orbits",
    bgBase: "#1E1942",
    shapePrimary: "#352E66",
    shapeSecondary: "#5EDDF0",
    pattern: "orbits",
  },
  {
    id: "board-grid",
    label: "Strategy grid",
    bgBase: "#1A224D",
    shapePrimary: "#2A3470",
    shapeSecondary: "#A78BFA",
    pattern: "grid",
  },
  {
    id: "calm-waves",
    label: "Deep tide",
    bgBase: "#123446",
    shapePrimary: "#1D4A61",
    shapeSecondary: "#4ADE9A",
    pattern: "waves",
  },
  {
    id: "ember-diamonds",
    label: "Night diamonds",
    bgBase: "#2D214A",
    shapePrimary: "#473573",
    shapeSecondary: "#FFC857",
    pattern: "diamonds",
  },
];

export function createRandomAvatarConfig(): AvatarConfig {
  const pick = <T,>(items: readonly T[]): T =>
    items[Math.floor(Math.random() * items.length)] ?? items[0]!;

  const outfit = pick(AVATAR_OUTFIT_OPTIONS).value;
  return {
    bg: AVATAR_BACKDROP_BY_OUTFIT[outfit] ?? "#3D3178",
    skin: pick(AVATAR_SKIN_OPTIONS).value,
    hair: pick(AVATAR_HAIR_COLOR_OPTIONS).value,
    outfit,
    hairStyle: pick(AVATAR_HAIR_STYLE_OPTIONS).id,
    accessory: pick(AVATAR_ACCESSORY_OPTIONS).id,
  };
}

export function areAvatarsEqual(a: AvatarConfig, b: AvatarConfig): boolean {
  return (
    a.bg === b.bg &&
    a.skin === b.skin &&
    a.hair === b.hair &&
    a.outfit === b.outfit &&
    a.hairStyle === b.hairStyle &&
    a.accessory === b.accessory
  );
}

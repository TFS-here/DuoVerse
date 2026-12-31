/**
 * Pure, framework-free Fruit Drop 3D ("Fruit Funnel: Pair Puzzle") engine & level specs.
 *
 * Guarantees:
 * - Every generated level contains strictly EVEN counts of every fruit type (zero unwinnable odd leftovers).
 * - Seeded deterministic Mulberry32 PRNG so future multiplayer Race / Co-op modes can share exact boards.
 * - Clean world bounds shared identically between Rapier2D physics, Three.js visuals, and 2D fallback.
 */

export const FRUIT_IDS = [
  "peach",
  "dragon",
  "strawberry",
  "orange",
  "blueberry",
  "mango",
  "watermelon",
  "pineapple",
] as const;

export type FruitId = (typeof FRUIT_IDS)[number];

export interface FruitMeta {
  readonly id: FruitId;
  readonly label: string;
  readonly color: string;
  readonly accent: string;
  readonly leafColor: string;
  readonly badge: string;
}

export const FRUIT_META: Readonly<Record<FruitId, FruitMeta>> = {
  peach: {
    id: "peach",
    label: "Peach",
    color: "#FF8FA3",
    accent: "#FFD4C4",
    leafColor: "#52B05B",
    badge: "P",
  },
  dragon: {
    id: "dragon",
    label: "Dragon Fruit",
    color: "#E83882",
    accent: "#FF9AC4",
    leafColor: "#6CD44A",
    badge: "D",
  },
  strawberry: {
    id: "strawberry",
    label: "Strawberry",
    color: "#EA3248",
    accent: "#FF949E",
    leafColor: "#4AB553",
    badge: "S",
  },
  orange: {
    id: "orange",
    label: "Orange",
    color: "#FF8B1F",
    accent: "#FFD07D",
    leafColor: "#4DA84B",
    badge: "O",
  },
  blueberry: {
    id: "blueberry",
    label: "Blueberry",
    color: "#5A6DF2",
    accent: "#A4B8FF",
    leafColor: "#4863C4",
    badge: "B",
  },
  mango: {
    id: "mango",
    label: "Mango",
    color: "#FFB72B",
    accent: "#FF785A",
    leafColor: "#4A9E4E",
    badge: "M",
  },
  watermelon: {
    id: "watermelon",
    label: "Watermelon",
    color: "#33A852",
    accent: "#FF6B7A",
    leafColor: "#216E35",
    badge: "W",
  },
  pineapple: {
    id: "pineapple",
    label: "Pineapple",
    color: "#F5B828",
    accent: "#FFE885",
    leafColor: "#2F9E6E",
    badge: "N",
  },
};

export const FRUIT_DROP_TRAY_CAPACITY = 4;

export const FRUIT_DROP_WORLD = {
  halfWidth: 3.65,
  topY: 5.0,
  bottomY: -4.85,
  /** Narrow 1-fruit-wide vertical glass cylinder (`x = 0`) — zero side space! */
  pitHalfWidth: 0.56,
  pitFloorY: -4.68,
  pitMouthY: -1.78,
  overflowLineY: -1.78,
  slotBottomY: -4.28,
  slotStepY: 0.68,
  trayCapacity: FRUIT_DROP_TRAY_CAPACITY,
  overflowFailSeconds: 0.1,
  fruitRadius: 0.35,
  rackMinY: 0.95,
  rackMaxY: 4.55,
} as const;

/** Exact Y center of vertical stack slot `0..3` (0 = bottom floor, 3 = top rim). */
export function getStackSlotY(slotIndex: number): number {
  const clamped = Math.max(0, Math.min(FRUIT_DROP_TRAY_CAPACITY - 1, slotIndex));
  return FRUIT_DROP_WORLD.slotBottomY + clamped * FRUIT_DROP_WORLD.slotStepY;
}

/**
 * Returns the lower index `i` of the top-most consecutive matching pair inside the vertical stack,
 * or `-1` when no two adjacent stacked fruits share the same `fruitId`.
 * Non-consecutive matches (with another fruit stacked between them) DO NOT match.
 */
export function findAdjacentTrayMatchIndex<T extends { readonly fruitId: FruitId }>(
  stack: readonly T[],
): number {
  for (let i = stack.length - 2; i >= 0; i -= 1) {
    if (stack[i]!.fruitId === stack[i + 1]!.fruitId) return i;
  }
  return -1;
}

/**
 * Option B vertical stack push rule:
 * - If stack has `< 4` fruits: stacks on top (`outcome: "stacked"`).
 * - If stack already has `4` fruits AND incoming fruit matches the TOP (`stack[3]`) fruit:
 *   RESCUE MATCH! Both turn to juice together, dropping stack to `3/4` (`outcome: "rescue_match"`).
 * - Otherwise (5th fruit doesn't match top): OVERFLOW LOSE (`outcome: "overflow"`).
 */
export type StackPushResult<T> =
  | { outcome: "stacked"; stack: T[] }
  | { outcome: "rescue_match"; stack: T[]; matchedTop: T; incoming: T }
  | { outcome: "overflow"; stack: T[]; incoming: T };

export function tryPushOntoStack<T extends { readonly fruitId: FruitId }>(
  stack: readonly T[],
  item: T,
  capacity = FRUIT_DROP_TRAY_CAPACITY,
): StackPushResult<T> {
  if (stack.length < capacity) {
    return { outcome: "stacked", stack: [...stack, item] };
  }
  const top = stack[stack.length - 1]!;
  if (top.fruitId === item.fruitId) {
    return {
      outcome: "rescue_match",
      stack: stack.slice(0, stack.length - 1),
      matchedTop: top,
      incoming: item,
    };
  }
  return { outcome: "overflow", stack: [...stack], incoming: item };
}

/** Removes the top-most consecutive matching pair from the vertical stack so fruits above drop down. */
export function removeAdjacentTrayPair<T extends { readonly fruitId: FruitId }>(
  stack: readonly T[],
): { matched: [T, T]; matchIndex: number; tray: T[] } | null {
  const idx = findAdjacentTrayMatchIndex(stack);
  if (idx === -1) return null;
  const matched: [T, T] = [stack[idx]!, stack[idx + 1]!];
  const nextStack = [...stack.slice(0, idx), ...stack.slice(idx + 2)];
  return { matched, matchIndex: idx, tray: nextStack };
}

export type FruitModifier = "normal" | "ice" | "rope" | "mystery";
export type HandSkin = "glove" | "tongs";
export type BoosterKind = "magnet" | "shuffle" | "bomb" | "undo";

export interface RampSpec {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly thickness: number;
  readonly style: "walnut" | "brass";
}

export interface PegSpec {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface MovingRailSpec {
  readonly baseX: number;
  readonly y: number;
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly amplitudeX: number;
  readonly speedHz: number;
  readonly phase: number;
}

export interface FruitSlotSpec {
  readonly x: number;
  readonly y: number;
  readonly modifier: FruitModifier;
  readonly ropeGroup?: number;
}

export interface FruitDropLevelSpec {
  readonly level: number;
  readonly title: string;
  readonly theme: string;
  readonly fruitTypeCount: number;
  readonly slots: readonly FruitSlotSpec[];
  readonly ramps: readonly RampSpec[];
  readonly pegs: readonly PegSpec[];
  readonly movingRails: readonly MovingRailSpec[];
  readonly defaultSeed: number;
  readonly boosters: Readonly<Record<BoosterKind, number>>;
}

export interface GeneratedFruitNode {
  readonly id: string;
  readonly fruitId: FruitId;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly modifier: FruitModifier;
  readonly iceHitsRemaining: number;
  readonly ropePartnerId: string | null;
  readonly mysteryHidden: boolean;
}

export interface FruitDropUndoSnapshot {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly fruitId: FruitId;
  readonly modifier: FruitModifier;
  readonly iceHitsRemaining: number;
  readonly ropePartnerId: string | null;
  readonly mysteryHidden: boolean;
  readonly inTray?: boolean;
}

/** Deterministic Mulberry32 PRNG. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Generates clean staggered non-overlapping hanging rack coordinates. */
function makeGridSlots(
  rows: readonly { y: number; count: number; spanX: number; jitterX?: number }[],
  modifiers?: (index: number, row: number, col: number) => { modifier: FruitModifier; ropeGroup?: number },
): FruitSlotSpec[] {
  const slots: FruitSlotSpec[] = [];
  let idx = 0;
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r]!;
    for (let c = 0; c < row.count; c += 1) {
      const t = row.count === 1 ? 0 : c / (row.count - 1) - 0.5;
      const x = Number((t * row.spanX + (row.jitterX ?? 0)).toFixed(3));
      const y = Number(row.y.toFixed(3));
      const mod = modifiers ? modifiers(idx, r, c) : { modifier: "normal" as const };
      slots.push({ x, y, ...mod });
      idx += 1;
    }
  }
  return slots;
}

// Outer cabinet funnel walls already sweep cleanly from (±halfWidth, 0.72) → (±pitHalfWidth, pitMouthY)
const BASE_FUNNEL_RAMPS: readonly RampSpec[] = [];

const TWIN_CHUTE_RAMPS: readonly RampSpec[] = [
  { x1: -3.55, y1: 0.72, x2: -1.45, y2: -0.45, thickness: 0.16, style: "walnut" },
  { x1: 3.55, y1: 0.72, x2: 1.45, y2: -0.45, thickness: 0.16, style: "walnut" },
  // Lower brass guide shelves stop cleanly above the crystal glass rim (never piercing it!)
  { x1: -2.42, y1: -0.82, x2: -1.42, y2: -1.42, thickness: 0.12, style: "brass" },
  { x1: 2.42, y1: -0.82, x2: 1.42, y2: -1.42, thickness: 0.12, style: "brass" },
];

const SPLIT_RAMP_CHUTES: readonly RampSpec[] = [
  { x1: -3.55, y1: 0.72, x2: -1.85, y2: -0.22, thickness: 0.16, style: "walnut" },
  { x1: 3.55, y1: 0.72, x2: 1.85, y2: -0.22, thickness: 0.16, style: "walnut" },
  // Small center splitter V
  { x1: -0.82, y1: -0.35, x2: 0, y2: 0.16, thickness: 0.12, style: "brass" },
  { x1: 0.82, y1: -0.35, x2: 0, y2: 0.16, thickness: 0.12, style: "brass" },
  // Lower brass deflectors cleanly clear the glass pit rim (`y >= -1.42`)
  { x1: -2.35, y1: -0.88, x2: -1.35, y2: -1.42, thickness: 0.12, style: "brass" },
  { x1: 2.35, y1: -0.88, x2: 1.35, y2: -1.42, thickness: 0.12, style: "brass" },
];

const DEFAULT_BOOSTERS: Readonly<Record<BoosterKind, number>> = {
  magnet: 2,
  shuffle: 2,
  bomb: 1,
  undo: 3,
};

export const FRUIT_DROP_LEVELS: readonly FruitDropLevelSpec[] = [
  {
    level: 1,
    title: "Warm-Up Funnel",
    theme: "Classic V-Chute",
    fruitTypeCount: 4,
    slots: makeGridSlots([
      { y: 3.55, count: 4, spanX: 3.6 },
      { y: 2.65, count: 4, spanX: 3.2 },
      { y: 1.75, count: 4, spanX: 3.8 },
    ]),
    ramps: BASE_FUNNEL_RAMPS,
    pegs: [],
    movingRails: [],
    defaultSeed: 101,
    boosters: { magnet: 2, shuffle: 2, bomb: 1, undo: 3 },
  },
  {
    level: 2,
    title: "Orchard Shelf",
    theme: "First Peg",
    fruitTypeCount: 4,
    slots: makeGridSlots([
      { y: 4.05, count: 4, spanX: 4.0 },
      { y: 3.15, count: 5, spanX: 4.6 },
      { y: 2.25, count: 3, spanX: 2.4 },
      { y: 1.45, count: 4, spanX: 3.6 },
    ]),
    ramps: BASE_FUNNEL_RAMPS,
    pegs: [{ x: 0, y: 0.15, radius: 0.22 }],
    movingRails: [],
    defaultSeed: 202,
    boosters: DEFAULT_BOOSTERS,
  },
  {
    level: 3,
    title: "Twin Chutes",
    theme: "Double Ramps",
    fruitTypeCount: 5,
    slots: makeGridSlots([
      { y: 4.15, count: 5, spanX: 4.6 },
      { y: 3.25, count: 5, spanX: 4.2 },
      { y: 2.35, count: 5, spanX: 4.8 },
      { y: 1.48, count: 5, spanX: 4.1 },
    ]),
    ramps: TWIN_CHUTE_RAMPS,
    pegs: [
      { x: -0.75, y: 0.3, radius: 0.16 },
      { x: 0.75, y: 0.3, radius: 0.16 },
    ],
    movingRails: [],
    defaultSeed: 303,
    boosters: DEFAULT_BOOSTERS,
  },
  {
    level: 4,
    title: "Brass Splitters",
    theme: "Center Divider",
    fruitTypeCount: 5,
    slots: makeGridSlots([
      { y: 4.25, count: 6, spanX: 5.2 },
      { y: 3.35, count: 6, spanX: 4.8 },
      { y: 2.45, count: 6, spanX: 5.2 },
      { y: 1.55, count: 6, spanX: 4.8 },
    ]),
    ramps: SPLIT_RAMP_CHUTES,
    pegs: [
      { x: -1.15, y: -0.92, radius: 0.15 },
      { x: 1.15, y: -0.92, radius: 0.15 },
    ],
    movingRails: [],
    defaultSeed: 404,
    boosters: DEFAULT_BOOSTERS,
  },
  {
    level: 5,
    title: "First Frost",
    theme: "Ice Coating",
    fruitTypeCount: 6,
    slots: makeGridSlots(
      [
        { y: 4.25, count: 6, spanX: 5.2 },
        { y: 3.35, count: 6, spanX: 4.8 },
        { y: 2.45, count: 6, spanX: 5.2 },
        { y: 1.55, count: 6, spanX: 4.8 },
      ],
      (_i, r, c) => ({
        modifier: r === 2 && (c === 1 || c === 4) ? "ice" : "normal",
      }),
    ),
    ramps: TWIN_CHUTE_RAMPS,
    pegs: [{ x: 0, y: 0.05, radius: 0.18 }],
    movingRails: [],
    defaultSeed: 505,
    boosters: DEFAULT_BOOSTERS,
  },
  {
    level: 6,
    title: "Crystal Lattice",
    theme: "Heavy Frost",
    fruitTypeCount: 6,
    slots: makeGridSlots(
      [
        { y: 4.35, count: 6, spanX: 5.3 },
        { y: 3.5, count: 5, spanX: 4.3 },
        { y: 2.65, count: 6, spanX: 5.2 },
        { y: 1.8, count: 5, spanX: 4.3 },
        { y: 1.05, count: 4, spanX: 3.6 },
      ],
      (_i, r, c) => ({
        modifier:
          (r === 1 && (c === 1 || c === 3)) || (r === 3 && (c === 0 || c === 2 || c === 4))
            ? "ice"
            : "normal",
      }),
    ),
    ramps: SPLIT_RAMP_CHUTES,
    pegs: [
      { x: -0.9, y: -0.92, radius: 0.14 },
      { x: 0.9, y: -0.92, radius: 0.14 },
    ],
    movingRails: [],
    defaultSeed: 606,
    boosters: DEFAULT_BOOSTERS,
  },
  {
    level: 7,
    title: "Tangled Vines",
    theme: "Roped Pairs",
    fruitTypeCount: 6,
    slots: makeGridSlots(
      [
        { y: 4.35, count: 6, spanX: 5.2 },
        { y: 3.5, count: 6, spanX: 5.0 },
        { y: 2.65, count: 6, spanX: 5.2 },
        { y: 1.8, count: 6, spanX: 5.0 },
        { y: 1.05, count: 4, spanX: 3.8 },
      ],
      (_i, r, c) => {
        if (r === 1 && (c === 1 || c === 2)) return { modifier: "rope", ropeGroup: 1 };
        if (r === 2 && (c === 3 || c === 4)) return { modifier: "rope", ropeGroup: 2 };
        return { modifier: "normal" };
      },
    ),
    ramps: TWIN_CHUTE_RAMPS,
    pegs: [
      { x: -0.7, y: 0.2, radius: 0.15 },
      { x: 0.7, y: 0.2, radius: 0.15 },
    ],
    movingRails: [],
    defaultSeed: 707,
    boosters: DEFAULT_BOOSTERS,
  },
  {
    level: 8,
    title: "Vine & Frost",
    theme: "Combined Locks",
    fruitTypeCount: 6,
    slots: makeGridSlots(
      [
        { y: 4.35, count: 6, spanX: 5.3 },
        { y: 3.5, count: 6, spanX: 5.0 },
        { y: 2.65, count: 6, spanX: 5.3 },
        { y: 1.8, count: 6, spanX: 5.0 },
        { y: 1.05, count: 6, spanX: 5.1 },
      ],
      (_i, r, c) => {
        if (r === 1 && (c === 0 || c === 1)) return { modifier: "rope", ropeGroup: 1 };
        if (r === 2 && (c === 4 || c === 5)) return { modifier: "rope", ropeGroup: 2 };
        if (r === 3 && (c === 2 || c === 3)) return { modifier: "rope", ropeGroup: 3 };
        if (r === 4 && (c === 1 || c === 4)) return { modifier: "ice" };
        return { modifier: "normal" };
      },
    ),
    ramps: SPLIT_RAMP_CHUTES,
    pegs: [{ x: 0, y: -0.95, radius: 0.17 }],
    movingRails: [],
    defaultSeed: 808,
    boosters: DEFAULT_BOOSTERS,
  },
  {
    level: 9,
    title: "Clockwork Rail",
    theme: "Moving Bar",
    fruitTypeCount: 7,
    slots: makeGridSlots(
      [
        { y: 4.38, count: 6, spanX: 5.3 },
        { y: 3.56, count: 6, spanX: 5.1 },
        { y: 2.74, count: 6, spanX: 5.3 },
        { y: 1.92, count: 6, spanX: 5.1 },
        { y: 1.12, count: 6, spanX: 5.2 },
      ],
      (_i, r, c) => {
        if (r === 2 && (c === 2 || c === 3)) return { modifier: "ice" };
        return { modifier: "normal" };
      },
    ),
    ramps: BASE_FUNNEL_RAMPS,
    pegs: [
      { x: -1.45, y: 0.2, radius: 0.15 },
      { x: 1.45, y: 0.2, radius: 0.15 },
    ],
    movingRails: [
      { baseX: 0, y: -0.35, halfWidth: 0.85, halfHeight: 0.1, amplitudeX: 1.25, speedHz: 0.34, phase: 0 },
    ],
    defaultSeed: 909,
    boosters: { magnet: 2, shuffle: 2, bomb: 2, undo: 3 },
  },
  {
    level: 10,
    title: "Dual Pendulum",
    theme: "Twin Rails",
    fruitTypeCount: 7,
    slots: makeGridSlots(
      [
        { y: 4.42, count: 6, spanX: 5.4 },
        { y: 3.62, count: 6, spanX: 5.0 },
        { y: 2.82, count: 6, spanX: 5.4 },
        { y: 2.02, count: 6, spanX: 5.0 },
        { y: 1.22, count: 6, spanX: 5.2 },
      ],
      (_i, r, c) => {
        if (r === 1 && (c === 1 || c === 2)) return { modifier: "rope", ropeGroup: 1 };
        if (r === 3 && (c === 3 || c === 4)) return { modifier: "rope", ropeGroup: 2 };
        if (r === 4 && (c === 0 || c === 5)) return { modifier: "ice" };
        return { modifier: "normal" };
      },
    ),
    ramps: TWIN_CHUTE_RAMPS,
    pegs: [],
    movingRails: [
      { baseX: -0.65, y: -0.05, halfWidth: 0.65, halfHeight: 0.09, amplitudeX: 0.72, speedHz: 0.38, phase: 0 },
      { baseX: 0.65, y: -1.12, halfWidth: 0.65, halfHeight: 0.09, amplitudeX: 0.78, speedHz: 0.42, phase: Math.PI },
    ],
    defaultSeed: 1010,
    boosters: { magnet: 2, shuffle: 2, bomb: 2, undo: 3 },
  },
  {
    level: 11,
    title: "Orchard Mystery",
    theme: "Hidden Orbs",
    fruitTypeCount: 8,
    slots: makeGridSlots(
      [
        { y: 4.45, count: 6, spanX: 5.4 },
        { y: 3.66, count: 6, spanX: 5.1 },
        { y: 2.87, count: 6, spanX: 5.4 },
        { y: 2.08, count: 6, spanX: 5.1 },
        { y: 1.28, count: 6, spanX: 5.3 },
      ],
      (_i, r, c) => {
        if (r === 1 && (c === 0 || c === 3 || c === 5)) return { modifier: "mystery" };
        if (r === 3 && (c === 1 || c === 4)) return { modifier: "mystery" };
        if (r === 4 && (c === 2 || c === 3)) return { modifier: "ice" };
        return { modifier: "normal" };
      },
    ),
    ramps: SPLIT_RAMP_CHUTES,
    pegs: [],
    movingRails: [
      { baseX: 0, y: -0.82, halfWidth: 0.76, halfHeight: 0.09, amplitudeX: 1.0, speedHz: 0.36, phase: 0.5 },
    ],
    defaultSeed: 1111,
    boosters: { magnet: 2, shuffle: 2, bomb: 2, undo: 3 },
  },
  {
    level: 12,
    title: "Grand Tabletop",
    theme: "All Obstacles",
    fruitTypeCount: 8,
    slots: makeGridSlots(
      [
        { y: 4.58, count: 6, spanX: 5.5 },
        { y: 3.84, count: 6, spanX: 5.1 },
        { y: 3.1, count: 6, spanX: 5.5 },
        { y: 2.36, count: 6, spanX: 5.1 },
        { y: 1.62, count: 6, spanX: 5.4 },
        { y: 0.88, count: 4, spanX: 3.6 },
      ],
      (_i, r, c) => {
        if (r === 0 && (c === 2 || c === 3)) return { modifier: "mystery" };
        if (r === 1 && (c === 0 || c === 1)) return { modifier: "rope", ropeGroup: 1 };
        if (r === 2 && (c === 4 || c === 5)) return { modifier: "rope", ropeGroup: 2 };
        if (r === 3 && (c === 1 || c === 4)) return { modifier: "mystery" };
        if (r === 4 && (c === 0 || c === 5)) return { modifier: "ice" };
        if (r === 5 && (c === 1 || c === 2)) return { modifier: "ice" };
        return { modifier: "normal" };
      },
    ),
    ramps: SPLIT_RAMP_CHUTES,
    pegs: [
      { x: -1.15, y: -0.95, radius: 0.14 },
      { x: 1.15, y: -0.95, radius: 0.14 },
    ],
    movingRails: [
      { baseX: 0, y: -0.45, halfWidth: 0.72, halfHeight: 0.09, amplitudeX: 1.15, speedHz: 0.44, phase: 0.2 },
    ],
    defaultSeed: 1212,
    boosters: { magnet: 3, shuffle: 2, bomb: 2, undo: 4 },
  },
];

export function getFruitDropLevel(levelNumber: number): FruitDropLevelSpec {
  const safeIdx = Math.max(
    0,
    Math.min(FRUIT_DROP_LEVELS.length - 1, Math.floor(levelNumber) - 1),
  );
  return FRUIT_DROP_LEVELS[safeIdx]!;
}

/**
 * Generates deterministic fruit assignments with strictly even counts per fruit type
 * and resolves rope partner links.
 */
export function buildLevelFruits(
  spec: FruitDropLevelSpec,
  seed = spec.defaultSeed,
): GeneratedFruitNode[] {
  const totalSlots = spec.slots.length;
  if (totalSlots % 2 !== 0) {
    throw new Error(`Fruit Drop level ${spec.level} must have an even slot count (got ${totalSlots}).`);
  }

  const rng = createSeededRng(seed);
  const typeCount = Math.max(2, Math.min(FRUIT_IDS.length, spec.fruitTypeCount));
  const poolTypes = FRUIT_IDS.slice(0, typeCount);
  const pairCount = totalSlots / 2;

  const assignedFaces: FruitId[] = [];
  for (let p = 0; p < pairCount; p += 1) {
    const face = poolTypes[p % poolTypes.length]!;
    assignedFaces.push(face, face);
  }

  // Fisher-Yates shuffle
  for (let i = assignedFaces.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = assignedFaces[i]!;
    assignedFaces[i] = assignedFaces[j]!;
    assignedFaces[j] = tmp;
  }

  const nodes: GeneratedFruitNode[] = spec.slots.map((slot, idx) => ({
    id: `f-${spec.level}-${idx}`,
    fruitId: assignedFaces[idx]!,
    x: slot.x,
    y: slot.y,
    radius: FRUIT_DROP_WORLD.fruitRadius,
    modifier: slot.modifier,
    iceHitsRemaining: slot.modifier === "ice" ? 1 : 0,
    ropePartnerId: null,
    mysteryHidden: slot.modifier === "mystery",
  }));

  // Connect ropeGroup pairs symmetrically
  const groups = new Map<number, number[]>();
  spec.slots.forEach((slot, idx) => {
    if (slot.modifier === "rope" && slot.ropeGroup !== undefined) {
      const list = groups.get(slot.ropeGroup) ?? [];
      list.push(idx);
      groups.set(slot.ropeGroup, list);
    }
  });
  for (const indices of groups.values()) {
    if (indices.length === 2) {
      const a = nodes[indices[0]!]!;
      const b = nodes[indices[1]!]!;
      nodes[indices[0]!] = { ...a, ropePartnerId: b.id };
      nodes[indices[1]!] = { ...b, ropePartnerId: a.id };
    }
  }

  return nodes;
}

export function computeComboPoints(combo: number, base = 100): number {
  const safeCombo = Math.max(1, Math.floor(combo));
  return base * Math.min(8, safeCombo);
}

export function computeStarRating(
  overflowTriggered: boolean,
  comboMax: number,
  remainingBoosters: number,
): 1 | 2 | 3 {
  if (!overflowTriggered && (comboMax >= 3 || remainingBoosters >= 5)) return 3;
  if (comboMax >= 2 || remainingBoosters >= 3) return 2;
  return 1;
}

export function computeLevelXp(levelNumber: number, stars: 1 | 2 | 3): number {
  return 10 + Math.min(12, Math.max(1, Math.floor(levelNumber))) * 2 + stars * 4;
}

export function computeMovingRailX(rail: MovingRailSpec, elapsedSec: number): number {
  return rail.baseX + Math.sin(elapsedSec * rail.speedHz * Math.PI * 2 + rail.phase) * rail.amplitudeX;
}

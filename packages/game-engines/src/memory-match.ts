/**
 * Pure, framework-free Memory Match game engine (4 × 4 = 16 cards, 8 pairs).
 *
 * Implements the Stage 5 & 7 rules:
 * - Finding a matching pair scores 1 point and earns another turn.
 * - A mismatch stays revealed briefly (`pendingMismatch`) for 1s before flipping back.
 * - `projectPublicCards()` never exposes `face` on hidden (unrevealed, unmatched) cards.
 *
 * NOTE: Production decks, flips, scores, and XP rewards are server-authoritative.
 */

export type PlayerSeat = 1 | 2;

export const MEMORY_ROWS = 4;
export const MEMORY_COLS = 4;
export const MEMORY_CARD_COUNT = MEMORY_ROWS * MEMORY_COLS;

export const MEMORY_FACE_IDS = [
  "star",
  "heart",
  "moon",
  "sun",
  "diamond",
  "clover",
  "bolt",
  "crown",
] as const;

export type MemoryFaceId = (typeof MEMORY_FACE_IDS)[number];

export const MEMORY_FACE_LABELS: Readonly<Record<MemoryFaceId, string>> = {
  star: "Star",
  heart: "Heart",
  moon: "Moon",
  sun: "Sun",
  diamond: "Diamond",
  clover: "Clover",
  bolt: "Bolt",
  crown: "Crown",
};

export interface InternalMemoryCard {
  readonly face: MemoryFaceId;
  readonly matchedBy: PlayerSeat | null;
}

/** Public wire-safe projection matching Stage 7 (`face: null` while hidden). */
export interface PublicMemoryCard {
  readonly face: MemoryFaceId | null;
  readonly matchedBy: PlayerSeat | null;
}

export type MemoryOutcome =
  | null
  | { type: "win"; winner: PlayerSeat; scores: readonly [number, number] }
  | { type: "draw"; scores: readonly [number, number] }
  | { type: "forfeit"; winner: PlayerSeat };

export interface MemoryMatchState {
  readonly deck: readonly InternalMemoryCard[];
  readonly revealedIndices: readonly number[]; // 0, 1, or 2 cards currently flipped face-up
  readonly pendingMismatch: boolean;
  readonly turn: PlayerSeat;
  readonly startingPlayer: PlayerSeat;
  readonly scores: readonly [number, number]; // [p1Pairs, p2Pairs]
  readonly outcome: MemoryOutcome;
  readonly moveCount: number;
}

export type MemoryMoveErrorReason =
  | "GAME_OVER"
  | "RESOLVING_MISMATCH"
  | "INVALID_INDEX"
  | "WRONG_TURN"
  | "ALREADY_REVEALED"
  | "ALREADY_MATCHED";

export type FlipCardResult =
  | { ok: true; state: MemoryMatchState; matchedPair: boolean; mismatchFound: boolean }
  | { ok: false; reason: MemoryMoveErrorReason; message: string };

export function getNextPlayer(player: PlayerSeat): PlayerSeat {
  return player === 1 ? 2 : 1;
}

export function createShuffledDeck(
  rng: () => number = Math.random,
): InternalMemoryCard[] {
  const faces: MemoryFaceId[] = [...MEMORY_FACE_IDS, ...MEMORY_FACE_IDS];
  for (let i = faces.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = faces[i]!;
    faces[i] = faces[j]!;
    faces[j] = tmp;
  }
  return faces.map((face) => ({ face, matchedBy: null }));
}

export function createInitialMemoryState(
  startingPlayer: PlayerSeat = 1,
  rng: () => number = Math.random,
): MemoryMatchState {
  return {
    deck: createShuffledDeck(rng),
    revealedIndices: [],
    pendingMismatch: false,
    turn: startingPlayer,
    startingPlayer,
    scores: [0, 0],
    outcome: null,
    moveCount: 0,
  };
}

/** Deterministic constructor for unit tests with explicit 16-card face layout. */
export function createMemoryStateFromFaces(
  faces: readonly MemoryFaceId[],
  startingPlayer: PlayerSeat = 1,
): MemoryMatchState {
  if (faces.length !== MEMORY_CARD_COUNT) {
    throw new Error(`Memory Match requires exactly ${MEMORY_CARD_COUNT} faces.`);
  }
  return {
    deck: faces.map((face) => ({ face, matchedBy: null })),
    revealedIndices: [],
    pendingMismatch: false,
    turn: startingPlayer,
    startingPlayer,
    scores: [0, 0],
    outcome: null,
    moveCount: 0,
  };
}

/**
 * Projects game state into the Stage 7 safe card contract:
 * unrevealed, unmatched cards NEVER expose their `face` value.
 */
export function projectPublicCards(state: MemoryMatchState): PublicMemoryCard[] {
  return state.deck.map((card, index) => {
    const isVisible =
      card.matchedBy !== null || state.revealedIndices.includes(index);
    return {
      face: isVisible ? card.face : null,
      matchedBy: card.matchedBy,
    };
  });
}

export function getAvailableCardIndices(state: MemoryMatchState): number[] {
  const available: number[] = [];
  for (let i = 0; i < state.deck.length; i += 1) {
    if (
      state.deck[i]!.matchedBy === null &&
      !state.revealedIndices.includes(i)
    ) {
      available.push(i);
    }
  }
  return available;
}

export function flipCard(
  state: MemoryMatchState,
  index: number,
  player: PlayerSeat,
): FlipCardResult {
  if (state.outcome !== null) {
    return { ok: false, reason: "GAME_OVER", message: "This match is already over." };
  }
  if (state.pendingMismatch) {
    return {
      ok: false,
      reason: "RESOLVING_MISMATCH",
      message: "Wait for the mismatched cards to flip back.",
    };
  }
  if (!Number.isInteger(index) || index < 0 || index >= MEMORY_CARD_COUNT) {
    return { ok: false, reason: "INVALID_INDEX", message: "Choose a valid card." };
  }
  if (player !== state.turn) {
    return { ok: false, reason: "WRONG_TURN", message: "Wait for your turn." };
  }
  const card = state.deck[index]!;
  if (card.matchedBy !== null) {
    return { ok: false, reason: "ALREADY_MATCHED", message: "That pair is already claimed." };
  }
  if (state.revealedIndices.includes(index)) {
    return { ok: false, reason: "ALREADY_REVEALED", message: "Choose a different card." };
  }

  // First card flip of the pair
  if (state.revealedIndices.length === 0) {
    return {
      ok: true,
      matchedPair: false,
      mismatchFound: false,
      state: {
        ...state,
        revealedIndices: [index],
        moveCount: state.moveCount + 1,
      },
    };
  }

  // Second card flip — check for match
  const firstIdx = state.revealedIndices[0]!;
  const firstCard = state.deck[firstIdx]!;
  const isPair = firstCard.face === card.face;

  if (isPair) {
    const nextDeck = state.deck.map((item, idx) =>
      idx === firstIdx || idx === index ? { ...item, matchedBy: player } : item,
    );
    const nextScores: [number, number] = [
      state.scores[0] + (player === 1 ? 1 : 0),
      state.scores[1] + (player === 2 ? 1 : 0),
    ];
    const allMatched = nextDeck.every((item) => item.matchedBy !== null);
    let outcome: MemoryOutcome = null;
    if (allMatched) {
      outcome =
        nextScores[0] === nextScores[1]
          ? { type: "draw", scores: nextScores }
          : {
              type: "win",
              winner: nextScores[0] > nextScores[1] ? 1 : 2,
              scores: nextScores,
            };
    }

    return {
      ok: true,
      matchedPair: true,
      mismatchFound: false,
      state: {
        ...state,
        deck: nextDeck,
        revealedIndices: [],
        pendingMismatch: false,
        // Spec rule: finding a pair earns another turn.
        turn: player,
        scores: nextScores,
        outcome,
        moveCount: state.moveCount + 1,
      },
    };
  }

  // Mismatch — keep both cards visible until `resolveMismatch()` is called after 1s.
  return {
    ok: true,
    matchedPair: false,
    mismatchFound: true,
    state: {
      ...state,
      revealedIndices: [firstIdx, index],
      pendingMismatch: true,
      moveCount: state.moveCount + 1,
    },
  };
}

export function resolveMismatch(state: MemoryMatchState): MemoryMatchState {
  if (!state.pendingMismatch) return state;
  return {
    ...state,
    revealedIndices: [],
    pendingMismatch: false,
    turn: getNextPlayer(state.turn),
  };
}

export function forfeitMemoryMatch(
  state: MemoryMatchState,
  forfeitingPlayer: PlayerSeat,
): MemoryMatchState {
  if (state.outcome !== null) return state;
  return {
    ...state,
    outcome: { type: "forfeit", winner: getNextPlayer(forfeitingPlayer) },
  };
}

export function createMemoryRematchState(
  previousStartingPlayer: PlayerSeat,
  rng: () => number = Math.random,
): MemoryMatchState {
  return createInitialMemoryState(getNextPlayer(previousStartingPlayer), rng);
}

export function formatPairsCount(count: number): string {
  const safe = Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0;
  return `${safe} ${safe === 1 ? "pair" : "pairs"}`;
}

export function describeMemoryCardForA11y(
  index: number,
  card: PublicMemoryCard,
  ownerName?: string,
): string {
  const row = Math.floor(index / MEMORY_COLS) + 1;
  const col = (index % MEMORY_COLS) + 1;
  if (card.matchedBy !== null && card.face !== null) {
    return `Row ${row}, column ${col}, ${MEMORY_FACE_LABELS[card.face]}, matched${ownerName ? ` by ${ownerName}` : ""}`;
  }
  if (card.face !== null) {
    return `Row ${row}, column ${col}, ${MEMORY_FACE_LABELS[card.face]}, revealed`;
  }
  return `Row ${row}, column ${col}, face down`;
}

export function pickSimulatedCardFlip(
  state: MemoryMatchState,
  rng: () => number = Math.random,
): number | null {
  if (state.pendingMismatch || state.outcome !== null) return null;
  const available = getAvailableCardIndices(state);
  if (available.length === 0) return null;
  const idx = Math.floor(rng() * available.length);
  return available[idx] ?? available[0] ?? null;
}

const MEMORY_RECALL_CHANCE = {
  easy: 0.35,
  medium: 0.72,
  hard: 0.96,
} as const;

/**
 * Updates the bot's fair observed-memory map using ONLY currently face-up cards
 * and pruning already-matched cards so stored Redis memory stays tiny.
 */
export function rememberRevealedCards(
  knownFaces: Readonly<Record<number, MemoryFaceId>> | undefined,
  state: MemoryMatchState,
): Record<number, MemoryFaceId> {
  const next: Record<number, MemoryFaceId> = {};
  if (knownFaces) {
    for (const [rawIdx, face] of Object.entries(knownFaces)) {
      const idx = Number(rawIdx);
      if (Number.isInteger(idx) && state.deck[idx]?.matchedBy === null) {
        next[idx] = face;
      }
    }
  }
  for (const idx of state.revealedIndices) {
    const card = state.deck[idx];
    if (card && card.matchedBy === null) {
      next[idx] = card.face;
    }
  }
  return next;
}

/**
 * Strictly fair bot card selector for Memory Match:
 * ONLY inspects `knownFaces` (previously revealed public cards) and the single
 * currently face-up card (`state.revealedIndices[0]`) — NEVER peeks at hidden faces.
 */
export function pickBotCardFlip(
  state: MemoryMatchState,
  knownFaces: Readonly<Record<number, MemoryFaceId>>,
  difficulty: "easy" | "medium" | "hard",
  rng: () => number = Math.random,
): number | null {
  if (state.pendingMismatch || state.outcome !== null) return null;
  const available = getAvailableCardIndices(state);
  if (available.length === 0) return null;

  const recall = MEMORY_RECALL_CHANCE[difficulty];
  const availableSet = new Set(available);

  // Second flip: match the currently revealed face-up card if recalled from `knownFaces`.
  if (state.revealedIndices.length === 1) {
    const firstIdx = state.revealedIndices[0]!;
    const revealedFace = state.deck[firstIdx]?.face;
    if (revealedFace) {
      const rememberedMatch = available.find((idx) => knownFaces[idx] === revealedFace);
      if (rememberedMatch !== undefined && rng() < recall) {
        return rememberedMatch;
      }
    }
    const unseen = available.filter((idx) => !(idx in knownFaces));
    const pool = difficulty !== "easy" && unseen.length > 0 ? unseen : available;
    return pool[Math.floor(rng() * pool.length)] ?? pool[0] ?? null;
  }

  // First flip: if bot recalls any matching unmatched pair in `knownFaces`, start it.
  const seenByFace = new Map<MemoryFaceId, number>();
  let knownPairStart: number | null = null;
  for (const idx of available) {
    const face = knownFaces[idx];
    if (!face || !availableSet.has(idx)) continue;
    if (seenByFace.has(face)) {
      knownPairStart = seenByFace.get(face)!;
      break;
    }
    seenByFace.set(face, idx);
  }
  if (knownPairStart !== null && rng() < recall) {
    return knownPairStart;
  }

  // Otherwise explore unseen cards (medium/hard) to expand memory safely.
  const unseen = available.filter((idx) => !(idx in knownFaces));
  const pool = difficulty !== "easy" && unseen.length > 0 ? unseen : available;
  return pool[Math.floor(rng() * pool.length)] ?? pool[0] ?? null;
}

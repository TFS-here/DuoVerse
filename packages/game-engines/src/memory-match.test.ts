import test from "node:test";
import assert from "node:assert/strict";
import {
  createMemoryRematchState,
  createMemoryStateFromFaces,
  describeMemoryCardForA11y,
  flipCard,
  forfeitMemoryMatch,
  formatPairsCount,
  MEMORY_FACE_IDS,
  pickBotCardFlip,
  projectPublicCards,
  rememberRevealedCards,
  resolveMismatch,
  type MemoryFaceId,
} from "./memory-match.ts";

const ORDERED_PAIRS: MemoryFaceId[] = [
  "star",
  "star",
  "heart",
  "heart",
  "moon",
  "moon",
  "sun",
  "sun",
  "diamond",
  "diamond",
  "clover",
  "clover",
  "bolt",
  "bolt",
  "crown",
  "crown",
];

test("projectPublicCards hides face values of unrevealed cards", () => {
  const state = createMemoryStateFromFaces(ORDERED_PAIRS, 1);
  const initialPublic = projectPublicCards(state);
  assert.equal(initialPublic.length, 16);
  assert.ok(initialPublic.every((card) => card.face === null && card.matchedBy === null));
  assert.equal(
    describeMemoryCardForA11y(5, initialPublic[5]!),
    "Row 2, column 2, face down",
  );

  const f1 = flipCard(state, 0, 1);
  assert.equal(f1.ok, true);
  if (!f1.ok) return;
  const afterOneFlip = projectPublicCards(f1.state);
  assert.equal(afterOneFlip[0]?.face, "star");
  assert.equal(afterOneFlip[1]?.face, null, "Unflipped sibling must stay hidden");
});

test("matching a pair scores a point and grants another turn", () => {
  const s0 = createMemoryStateFromFaces(ORDERED_PAIRS, 1);
  const f1 = flipCard(s0, 0, 1);
  assert.equal(f1.ok, true);
  if (!f1.ok) return;
  assert.equal(s0.revealedIndices.length, 0, "Original state must not mutate");

  const f2 = flipCard(f1.state, 1, 1);
  assert.equal(f2.ok, true);
  if (!f2.ok) return;
  assert.equal(f2.matchedPair, true);
  assert.equal(f2.state.turn, 1, "Matching pair earns another turn");
  assert.deepEqual(f2.state.scores, [1, 0]);
  assert.equal(f2.state.deck[0]?.matchedBy, 1);
  assert.equal(f2.state.deck[1]?.matchedBy, 1);
});

test("mismatch locks further flips until resolveMismatch switches turns", () => {
  const s0 = createMemoryStateFromFaces(ORDERED_PAIRS, 1);
  const f1 = flipCard(s0, 0, 1); // star
  assert.equal(f1.ok, true);
  if (!f1.ok) return;

  const f2 = flipCard(f1.state, 2, 1); // heart
  assert.equal(f2.ok, true);
  if (!f2.ok) return;
  assert.equal(f2.mismatchFound, true);
  assert.equal(f2.state.pendingMismatch, true);
  assert.deepEqual(f2.state.revealedIndices, [0, 2]);

  const blocked = flipCard(f2.state, 3, 1);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.reason, "RESOLVING_MISMATCH");

  const resolved = resolveMismatch(f2.state);
  assert.equal(resolved.pendingMismatch, false);
  assert.deepEqual(resolved.revealedIndices, []);
  assert.equal(resolved.turn, 2);
});

test("invalid flips are rejected cleanly", () => {
  let state = createMemoryStateFromFaces(ORDERED_PAIRS, 1);
  assert.equal(flipCard(state, -1, 1).ok, false);
  assert.equal(flipCard(state, 16, 1).ok, false);
  assert.equal(flipCard(state, 0.5, 1).ok, false);
  assert.equal(flipCard(state, 0, 2).ok, false);

  const f1 = flipCard(state, 0, 1);
  assert.equal(f1.ok, true);
  if (!f1.ok) return;
  const dup = flipCard(f1.state, 0, 1);
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.reason, "ALREADY_REVEALED");

  const f2 = flipCard(f1.state, 1, 1);
  assert.equal(f2.ok, true);
  if (!f2.ok) return;
  state = f2.state;
  const matched = flipCard(state, 0, 1);
  assert.equal(matched.ok, false);
  if (!matched.ok) assert.equal(matched.reason, "ALREADY_MATCHED");
});

test("full game supports draw (4-4) and win outcomes plus alternating rematch", () => {
  // Draw: P1 gets pairs 0..3, P2 gets pairs 4..7
  let s = createMemoryStateFromFaces(ORDERED_PAIRS, 1);
  for (let pair = 0; pair < 4; pair += 1) {
    const a = flipCard(s, pair * 2, 1);
    assert.equal(a.ok, true);
    if (!a.ok) return;
    const b = flipCard(a.state, pair * 2 + 1, 1);
    assert.equal(b.ok, true);
    if (!b.ok) return;
    s = b.state;
  }
  // Force one mismatch so turn passes to P2
  const m1 = flipCard(s, 8, 1);
  assert.equal(m1.ok, true);
  if (!m1.ok) return;
  const m2 = flipCard(m1.state, 10, 1);
  assert.equal(m2.ok, true);
  if (!m2.ok) return;
  s = resolveMismatch(m2.state);
  assert.equal(s.turn, 2);

  for (let pair = 4; pair < MEMORY_FACE_IDS.length; pair += 1) {
    const a = flipCard(s, pair * 2, 2);
    assert.equal(a.ok, true);
    if (!a.ok) return;
    const b = flipCard(a.state, pair * 2 + 1, 2);
    assert.equal(b.ok, true);
    if (!b.ok) return;
    s = b.state;
  }
  assert.deepEqual(s.outcome, { type: "draw", scores: [4, 4] });
  assert.equal(flipCard(s, 0, 2).ok, false);

  // Rematch alternates starter
  const rematch = createMemoryRematchState(1);
  assert.equal(rematch.startingPlayer, 2);
  assert.equal(rematch.turn, 2);
  assert.deepEqual(forfeitMemoryMatch(rematch, 2).outcome, { type: "forfeit", winner: 1 });
});

test("formatPairsCount pluralizes zero, one, and multiple pairs accurately", () => {
  assert.equal(formatPairsCount(0), "0 pairs");
  assert.equal(formatPairsCount(1), "1 pair");
  assert.equal(formatPairsCount(2), "2 pairs");
  assert.equal(formatPairsCount(8), "8 pairs");
  assert.equal(formatPairsCount(-1), "0 pairs");
  assert.equal(formatPairsCount(Number.NaN), "0 pairs");
});

test("pickBotCardFlip only uses observed knownFaces and never peeks at hidden cards", () => {
  const s0 = createMemoryStateFromFaces(ORDERED_PAIRS, 2);
  // With empty memory, hard bot explores legal cards without knowing pairs
  const firstPick = pickBotCardFlip(s0, {}, "hard", () => 0);
  assert.equal(firstPick, 0);

  // Knowing indices 0 and 1 match star lets hard bot pick the known pair
  const known = { 0: "star" as const, 1: "star" as const };
  assert.equal(pickBotCardFlip(s0, known, "hard", () => 0), 0);
  const f1 = flipCard(s0, 0, 2);
  assert.equal(f1.ok, true);
  if (!f1.ok) return;
  assert.equal(pickBotCardFlip(f1.state, known, "hard", () => 0), 1);

  // rememberRevealedCards records only revealed cards and drops matched ones
  const mem = rememberRevealedCards({ 4: "moon" }, f1.state);
  assert.deepEqual(mem, { 0: "star", 4: "moon" });
  const f2 = flipCard(f1.state, 1, 2);
  assert.equal(f2.ok, true);
  if (!f2.ok) return;
  assert.deepEqual(rememberRevealedCards(mem, f2.state), { 4: "moon" });
});

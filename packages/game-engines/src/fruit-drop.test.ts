import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLevelFruits,
  computeComboPoints,
  computeLevelXp,
  computeMovingRailX,
  computeStarRating,
  findAdjacentTrayMatchIndex,
  FRUIT_DROP_LEVELS,
  FRUIT_DROP_TRAY_CAPACITY,
  FRUIT_DROP_WORLD,
  getFruitDropLevel,
  getStackSlotY,
  removeAdjacentTrayPair,
  tryPushOntoStack,
} from "./fruit-drop.ts";

test("all 12 Fruit Drop levels have even slot counts, balanced fruit pairs, and symmetric ropes", () => {
  assert.equal(FRUIT_DROP_LEVELS.length, 12);

  for (const spec of FRUIT_DROP_LEVELS) {
    assert.equal(spec.slots.length % 2, 0, `Level ${spec.level} slot count must be even`);
    const nodes = buildLevelFruits(spec);
    assert.equal(nodes.length, spec.slots.length);

    const counts = new Map<string, number>();
    for (const node of nodes) {
      counts.set(node.fruitId, (counts.get(node.fruitId) ?? 0) + 1);
      assert.ok(node.y >= 0.85 && node.y <= FRUIT_DROP_WORLD.topY, `Level ${spec.level} fruit y out of bounds`);
      if (node.ropePartnerId) {
        const partner = nodes.find((n) => n.id === node.ropePartnerId);
        assert.ok(partner, `Missing rope partner on level ${spec.level}`);
        assert.equal(partner.ropePartnerId, node.id, `Rope link not symmetric on level ${spec.level}`);
      }
      if (node.modifier === "ice") {
        assert.equal(node.iceHitsRemaining, 1);
      }
      if (node.modifier === "mystery") {
        assert.equal(node.mysteryHidden, true);
      }
    }

    for (const [fruitId, count] of counts.entries()) {
      assert.equal(count % 2, 0, `Level ${spec.level} fruit ${fruitId} has odd count ${count}`);
    }
  }
});

test("buildLevelFruits is deterministic for a given seed and clamps getFruitDropLevel", () => {
  const spec = getFruitDropLevel(5);
  const runA = buildLevelFruits(spec, 999);
  const runB = buildLevelFruits(spec, 999);
  assert.deepEqual(runA, runB);

  assert.equal(getFruitDropLevel(0).level, 1);
  assert.equal(getFruitDropLevel(999).level, 12);
});

test("scoring, stars, XP, and moving rail helpers behave predictably", () => {
  assert.equal(computeComboPoints(1), 100);
  assert.equal(computeComboPoints(4), 400);
  assert.equal(computeComboPoints(99), 800);
  assert.equal(computeStarRating(false, 4, 6), 3);
  assert.equal(computeStarRating(true, 2, 3), 2);
  assert.equal(computeStarRating(true, 1, 0), 1);
  assert.ok(computeLevelXp(12, 3) > computeLevelXp(1, 1));

  const rail = FRUIT_DROP_LEVELS[8]!.movingRails[0]!;
  assert.equal(computeMovingRailX(rail, 0), rail.baseX);
});

test("vertical 1-column stack enforces consecutive match, Option B rescue match at 4/4, and overflow lose", () => {
  assert.equal(FRUIT_DROP_TRAY_CAPACITY, 4);
  assert.ok(
    getStackSlotY(0) < getStackSlotY(1) &&
      getStackSlotY(1) < getStackSlotY(2) &&
      getStackSlotY(2) < getStackSlotY(3),
  );
  assert.ok(getStackSlotY(3) < FRUIT_DROP_WORLD.pitMouthY);

  let stack: Array<{ id: string; fruitId: "peach" | "dragon" | "strawberry" | "orange" | "mango" }> = [];
  // Interleaved Peach -> Orange -> Peach does NOT match (Orange sits between them)
  let res = tryPushOntoStack(stack, { id: "1", fruitId: "peach" });
  assert.equal(res.outcome, "stacked");
  stack = res.stack;
  res = tryPushOntoStack(stack, { id: "2", fruitId: "orange" });
  assert.equal(res.outcome, "stacked");
  stack = res.stack;
  res = tryPushOntoStack(stack, { id: "3", fruitId: "peach" });
  assert.equal(res.outcome, "stacked");
  stack = res.stack;
  assert.equal(findAdjacentTrayMatchIndex(stack), -1);

  // 4th fruit Strawberry fills vertical tube (4/4)
  res = tryPushOntoStack(stack, { id: "4", fruitId: "strawberry" });
  assert.equal(res.outcome, "stacked");
  stack = res.stack;
  assert.equal(stack.length, 4);

  // Option B: 5th fruit matching TOP (Strawberry) RESCUES player and drops stack to 3/4!
  const rescue = tryPushOntoStack(stack, { id: "5", fruitId: "strawberry" });
  assert.equal(rescue.outcome, "rescue_match");
  assert.equal(rescue.stack.length, 3);
  assert.equal(rescue.matchedTop.id, "4");
  assert.equal(rescue.incoming.id, "5");

  // 5th fruit NOT matching TOP (Dragon) overflows -> LOSE!
  const overflow = tryPushOntoStack(stack, { id: "6", fruitId: "dragon" });
  assert.equal(overflow.outcome, "overflow");
  assert.equal(overflow.stack.length, 4);

  // Consecutive pair removal pops top-most pair so fruits above drop down cleanly
  const cascade = [
    { id: "a", fruitId: "peach" as const },
    { id: "b", fruitId: "peach" as const },
  ];
  const popped = removeAdjacentTrayPair(cascade);
  assert.ok(popped);
  assert.deepEqual(
    popped.matched.map((x) => x.id),
    ["a", "b"],
  );
  assert.equal(popped.tray.length, 0);
});

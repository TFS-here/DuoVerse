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
  getTraySlotX,
  removeAdjacentTrayPair,
  tryAppendToTray,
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

test("4-slot vessel only matches adjacent fruits, stacks interleaved fruits, and loses on 5th fruit", () => {
  assert.equal(FRUIT_DROP_TRAY_CAPACITY, 4);
  assert.ok(getTraySlotX(0) < getTraySlotX(1) && getTraySlotX(1) < getTraySlotX(2) && getTraySlotX(2) < getTraySlotX(3));

  let tray: Array<{ id: string; fruitId: "apple" | "lemon" | "kiwi" | "pear" }> = [];
  // Interleaved Apple -> Lemon -> Apple does NOT match (Lemon is between the Apples!)
  let res = tryAppendToTray(tray, { id: "1", fruitId: "apple" });
  assert.equal(res.ok, true);
  tray = res.tray;
  res = tryAppendToTray(tray, { id: "2", fruitId: "lemon" });
  assert.equal(res.ok, true);
  tray = res.tray;
  res = tryAppendToTray(tray, { id: "3", fruitId: "apple" });
  assert.equal(res.ok, true);
  tray = res.tray;
  assert.equal(findAdjacentTrayMatchIndex(tray), -1);

  // 4th fruit Kiwi fills vessel (4/4) with no adjacent match
  res = tryAppendToTray(tray, { id: "4", fruitId: "kiwi" });
  assert.equal(res.ok, true);
  tray = res.tray;
  assert.equal(tray.length, 4);
  assert.equal(findAdjacentTrayMatchIndex(tray), -1);

  // 5th fruit overflows -> lose!
  const overflow = tryAppendToTray(tray, { id: "5", fruitId: "pear" });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.overflowed, true);
  assert.equal(overflow.tray.length, 4);

  // Dropping matching Kiwi next to Kiwi at slot 3 clears only that adjacent pair (cascade-ready)
  const almostFull = [
    { id: "a", fruitId: "apple" as const },
    { id: "b", fruitId: "lemon" as const },
    { id: "c", fruitId: "kiwi" as const },
    { id: "d", fruitId: "kiwi" as const },
  ];
  const popped = removeAdjacentTrayPair(almostFull);
  assert.ok(popped);
  assert.deepEqual(popped.matched.map((x) => x.id), ["c", "d"]);
  assert.equal(popped.tray.length, 2);

  // Removing a middle fruit lets outer identical fruits slide adjacent and match
  const cascadeReady = [
    { id: "x", fruitId: "apple" as const },
    { id: "y", fruitId: "apple" as const },
  ];
  const cascadePop = removeAdjacentTrayPair(cascadeReady);
  assert.ok(cascadePop);
  assert.equal(cascadePop.tray.length, 0);
});

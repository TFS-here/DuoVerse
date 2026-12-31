import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLevelFruits,
  computeComboPoints,
  computeLevelXp,
  computeMovingRailX,
  computeStarRating,
  FRUIT_DROP_LEVELS,
  FRUIT_DROP_WORLD,
  getFruitDropLevel,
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

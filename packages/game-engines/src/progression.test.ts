import test from "node:test";
import assert from "node:assert/strict";
import { applyXpGain, getXpRequiredForLevel, MATCH_XP_REWARDS } from "./progression.ts";

test("getXpRequiredForLevel follows level * 100 rule", () => {
  assert.equal(getXpRequiredForLevel(1), 100);
  assert.equal(getXpRequiredForLevel(5), 500);
  assert.equal(getXpRequiredForLevel(0), 100);
});

test("applyXpGain handles single and multi-level rollovers cleanly", () => {
  assert.deepEqual(applyXpGain(1, 80, MATCH_XP_REWARDS.win), {
    level: 2,
    xp: 10,
    leveledUp: true,
  });
  // Level 1 needs 100, Level 2 needs 200 (300 total)
  assert.deepEqual(applyXpGain(1, 0, 320), {
    level: 3,
    xp: 20,
    leveledUp: true,
  });
  assert.deepEqual(applyXpGain(2, 50, 0), {
    level: 2,
    xp: 50,
    leveledUp: false,
  });
});

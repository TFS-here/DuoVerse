import test from "node:test";
import assert from "node:assert/strict";
import {
  applyXpGain,
  BOT_XP_REWARDS,
  computeBotMatchXp,
  DAILY_BOT_XP_CAP,
  getXpRequiredForLevel,
  MATCH_XP_REWARDS,
} from "./progression.ts";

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

test("computeBotMatchXp scales by difficulty and returns 0 on forfeit loss or void", () => {
  assert.equal(DAILY_BOT_XP_CAP, 150);
  assert.equal(computeBotMatchXp("easy", "win"), BOT_XP_REWARDS.easy.win);
  assert.equal(computeBotMatchXp("medium", "draw"), 10);
  assert.equal(computeBotMatchXp("hard", "win"), 25);
  assert.equal(computeBotMatchXp("hard", "loss"), 8);
  assert.equal(computeBotMatchXp("hard", "forfeit_loser"), 0);
  assert.equal(computeBotMatchXp("medium", "void"), 0);
});

import test from "node:test";
import assert from "node:assert/strict";
import { computeWinRatePercent, rankLeaderboardEntries } from "./ranking.ts";

const DUMMY_AVATAR = {
  bg: "#3D3178",
  skin: "#C98E66",
  hair: "#1D1530",
  outfit: "#A78BFA",
  hairStyle: "short" as const,
  accessory: "none" as const,
};

test("computeWinRatePercent handles zero matches, invalid numbers, and rounding", () => {
  assert.equal(computeWinRatePercent(0, 0, 0), 0);
  assert.equal(computeWinRatePercent(3, 0, 1), 75);
  assert.equal(computeWinRatePercent(1, 1, 1), 33);
  assert.equal(computeWinRatePercent(-5, 0, 2), 0);
  assert.equal(computeWinRatePercent(Number.NaN, 1, 1), 0);
  assert.equal(computeWinRatePercent(Number.POSITIVE_INFINITY, 0, 2), 0);
});

test("rankLeaderboardEntries handles same wins with different win rates", () => {
  const ranked = rankLeaderboardEntries([
    { uid: "DV-1", nickname: "LowRate", avatar: DUMMY_AVATAR, wins: 5, draws: 0, losses: 15 }, // 25%
    { uid: "DV-2", nickname: "HighRate", avatar: DUMMY_AVATAR, wins: 5, draws: 0, losses: 0 }, // 100%
    { uid: "DV-3", nickname: "MidRate", avatar: DUMMY_AVATAR, wins: 5, draws: 0, losses: 5 }, // 50%
  ]);
  assert.deepEqual(
    ranked.map((r) => [r.nickname, r.winRatePercent, r.position]),
    [
      ["HighRate", 100, 1],
      ["MidRate", 50, 2],
      ["LowRate", 25, 3],
    ],
  );
});

test("rankLeaderboardEntries shares rank position when wins and win rate tie", () => {
  const ranked = rankLeaderboardEntries([
    { uid: "DV-1", nickname: "Rafi", avatar: DUMMY_AVATAR, wins: 5, draws: 0, losses: 5 }, // 50%
    { uid: "DV-2", nickname: "Nusrat", avatar: DUMMY_AVATAR, wins: 8, draws: 0, losses: 2 }, // 80%
    { uid: "DV-3", nickname: "Sadia", avatar: DUMMY_AVATAR, wins: 5, draws: 0, losses: 5 }, // 50% tie
    { uid: "DV-4", nickname: "Arif", avatar: DUMMY_AVATAR, wins: 2, draws: 2, losses: 6 }, // 20%
  ]);

  assert.deepEqual(
    ranked.map((r) => [r.nickname, r.wins, r.winRatePercent, r.position]),
    [
      ["Nusrat", 8, 80, 1],
      ["Rafi", 5, 50, 2],
      ["Sadia", 5, 50, 2],
      ["Arif", 2, 20, 4],
    ],
  );
});

test("rankLeaderboardEntries handles zero matches and empty leaderboard", () => {
  assert.deepEqual(rankLeaderboardEntries([]), []);

  const zeroMatches = rankLeaderboardEntries([
    { uid: "DV-1", nickname: "A", avatar: DUMMY_AVATAR, wins: 0, draws: 0, losses: 0 },
    { uid: "DV-2", nickname: "B", avatar: DUMMY_AVATAR, wins: 0, draws: 0, losses: 0 },
  ]);
  assert.deepEqual(
    zeroMatches.map((r) => [r.nickname, r.totalMatches, r.winRatePercent, r.position]),
    [
      ["A", 0, 0, 1],
      ["B", 0, 0, 1],
    ],
  );
});

test("rankLeaderboardEntries sanitizes missing or invalid ranking data safely", () => {
  const invalidEntries = [
    {
      uid: "",
      nickname: "MissingUid",
      avatar: DUMMY_AVATAR,
      wins: 10,
      draws: 0,
      losses: 0,
    },
    {
      uid: "DV-BAD-1",
      nickname: "   ",
      avatar: DUMMY_AVATAR,
      wins: -3,
      draws: Number.NaN,
      losses: 2,
    },
    {
      uid: "DV-BAD-2",
      nickname: "ValidPlayer",
      avatar: DUMMY_AVATAR,
      wins: Number.POSITIVE_INFINITY,
      draws: 0,
      losses: Number.NEGATIVE_INFINITY,
    },
  ];

  const ranked = rankLeaderboardEntries(invalidEntries);
  assert.equal(ranked.length, 2, "Entries without a UID must be ignored");
  assert.equal(ranked[0]?.nickname, "Unknown player");
  assert.equal(ranked[0]?.wins, 0);
  assert.equal(ranked[0]?.totalMatches, 2);
  assert.equal(ranked[0]?.winRatePercent, 0);
  assert.equal(ranked[1]?.nickname, "ValidPlayer");
  assert.equal(ranked[1]?.totalMatches, 0);
  assert.equal(ranked[1]?.position, 1);
});

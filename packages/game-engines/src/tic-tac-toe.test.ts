import test from "node:test";
import assert from "node:assert/strict";
import {
  applyMove,
  createInitialGameState,
  createRematchState,
  detectWinner,
  forfeitMatch,
  getLegalMoves,
  isDraw,
  pickBotMove,
  pickSimulatedMove,
  WINNING_LINES,
} from "./tic-tac-toe.ts";

test("createInitialGameState starts with empty board and requested starter", () => {
  const state = createInitialGameState(1);
  assert.equal(state.board.length, 9);
  assert.ok(state.board.every((cell) => cell === null));
  assert.equal(state.turn, 1);
  assert.equal(state.startingPlayer, 1);
  assert.equal(state.outcome, null);
  assert.equal(state.moveCount, 0);

  const p2Start = createInitialGameState(2);
  assert.equal(p2Start.turn, 2);
  assert.equal(p2Start.startingPlayer, 2);
});

test("detectWinner detects all 8 winning lines for both players", () => {
  for (const winner of [1, 2] as const) {
    for (const line of WINNING_LINES) {
      const board: (1 | 2 | null)[] = Array(9).fill(null);
      for (const idx of line) {
        board[idx] = winner;
      }
      const result = detectWinner(board);
      assert.ok(result, `Expected winner for line ${line.join(",")}`);
      assert.equal(result.winner, winner);
      assert.deepEqual(result.line, line);
    }
  }
});

test("applyMove handles alternating turns and full win flow immutably", () => {
  const s0 = createInitialGameState(1);
  const r1 = applyMove(s0, 0, 1);
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  assert.equal(s0.board[0], null, "Original state must not mutate");
  assert.equal(r1.state.board[0], 1);
  assert.equal(r1.state.turn, 2);

  const r2 = applyMove(r1.state, 3, 2);
  assert.equal(r2.ok, true);
  if (!r2.ok) return;

  const r3 = applyMove(r2.state, 1, 1);
  assert.equal(r3.ok, true);
  if (!r3.ok) return;

  const r4 = applyMove(r3.state, 4, 2);
  assert.equal(r4.ok, true);
  if (!r4.ok) return;

  const r5 = applyMove(r4.state, 2, 1);
  assert.equal(r5.ok, true);
  if (!r5.ok) return;

  assert.deepEqual(r5.state.outcome, { type: "win", winner: 1, line: [0, 1, 2] });
  assert.equal(r5.state.moveCount, 5);
});

test("draw detection succeeds when board is full without a winner", () => {
  // X O X
  // X X O
  // O X O
  const sequence: Array<[number, 1 | 2]> = [
    [0, 1],
    [1, 2],
    [2, 1],
    [5, 2],
    [3, 1],
    [6, 2],
    [4, 1],
    [8, 2],
    [7, 1],
  ];

  let state = createInitialGameState(1);
  for (const [cell, player] of sequence) {
    const res = applyMove(state, cell, player);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    state = res.state;
  }

  assert.deepEqual(state.outcome, { type: "draw" });
  assert.equal(isDraw(state.board), true);
  assert.equal(detectWinner(state.board), null);
  assert.deepEqual(getLegalMoves(state.board), []);
});

test("invalid moves are rejected without changing state", () => {
  const s0 = createInitialGameState(1);

  const negative = applyMove(s0, -1, 1);
  assert.equal(negative.ok, false);
  if (!negative.ok) assert.equal(negative.reason, "INVALID_INDEX");

  const overflow = applyMove(s0, 9, 1);
  assert.equal(overflow.ok, false);
  if (!overflow.ok) assert.equal(overflow.reason, "INVALID_INDEX");

  const floatIdx = applyMove(s0, 1.5, 1);
  assert.equal(floatIdx.ok, false);
  if (!floatIdx.ok) assert.equal(floatIdx.reason, "INVALID_INDEX");

  const wrongTurn = applyMove(s0, 0, 2);
  assert.equal(wrongTurn.ok, false);
  if (!wrongTurn.ok) assert.equal(wrongTurn.reason, "WRONG_TURN");

  const first = applyMove(s0, 4, 1);
  assert.equal(first.ok, true);
  if (!first.ok) return;

  const occupied = applyMove(first.state, 4, 2);
  assert.equal(occupied.ok, false);
  if (!occupied.ok) assert.equal(occupied.reason, "CELL_OCCUPIED");

  // Play to win for player 1 and verify post-game moves fail
  let s = first.state;
  const finish: Array<[number, 1 | 2]> = [
    [0, 2],
    [1, 1],
    [2, 2],
    [7, 1],
  ];
  for (const [idx, p] of finish) {
    const res = applyMove(s, idx, p);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    s = res.state;
  }
  assert.equal(s.outcome?.type, "win");

  const afterWin = applyMove(s, 3, 2);
  assert.equal(afterWin.ok, false);
  if (!afterWin.ok) assert.equal(afterWin.reason, "GAME_OVER");
});

test("rematch alternates starting player and forfeit awards win to opponent", () => {
  const rematchFrom1 = createRematchState(1);
  assert.equal(rematchFrom1.startingPlayer, 2);
  assert.equal(rematchFrom1.turn, 2);
  assert.equal(rematchFrom1.moveCount, 0);

  const rematchFrom2 = createRematchState(2);
  assert.equal(rematchFrom2.startingPlayer, 1);
  assert.equal(rematchFrom2.turn, 1);

  const active = createInitialGameState(1);
  const forfeited = forfeitMatch(active, 1);
  assert.deepEqual(forfeited.outcome, { type: "forfeit", winner: 2 });
});

test("pickSimulatedMove wins or blocks when immediate threat exists", () => {
  // P2 can win at index 2
  const winBoard: (1 | 2 | null)[] = [2, 2, null, 1, 1, null, null, null, null];
  assert.equal(pickSimulatedMove(winBoard, 2, () => 0), 2);

  // P2 must block P1 winning at index 2
  const blockBoard: (1 | 2 | null)[] = [1, 1, null, null, 2, null, null, null, null];
  assert.equal(pickSimulatedMove(blockBoard, 2, () => 0), 2);
});

test("pickBotMove hard minimax wins immediately and blocks forks", () => {
  const winBoard: (1 | 2 | null)[] = [2, 2, null, 1, 1, null, null, null, null];
  assert.equal(pickBotMove(winBoard, 2, "hard", () => 0), 2);

  // Classic diagonal fork trap: P1 at 0 and 8, P2 at center 4 -> P2 MUST play an edge (1,3,5,7)
  const forkBoard: (1 | 2 | null)[] = [1, null, null, null, 2, null, null, null, 1];
  const defense = pickBotMove(forkBoard, 2, "hard", () => 0);
  assert.ok(defense !== null && [1, 3, 5, 7].includes(defense), `Expected edge, got ${defense}`);

  // Easy returns a legal move
  const easyMove = pickBotMove(forkBoard, 2, "easy", () => 0);
  assert.ok(easyMove !== null && getLegalMoves(forkBoard).includes(easyMove));
});

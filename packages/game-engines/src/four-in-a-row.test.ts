import test from "node:test";
import assert from "node:assert/strict";
import {
  applyColumnDrop,
  BOARD_CELL_COUNT,
  cellIndex,
  COLS,
  createFourRematchState,
  createInitialFourState,
  describeColumnForA11y,
  detectFourWinner,
  forfeitFourMatch,
  getColumnDiscCount,
  getLegalColumns,
  isFourDraw,
  pickBotColumn,
  pickSimulatedColumn,
  ROWS,
} from "./four-in-a-row.ts";

test("initial Four in a Row state is 7x6 empty and immutable on move", () => {
  const s0 = createInitialFourState(1);
  assert.equal(s0.board.length, BOARD_CELL_COUNT);
  assert.equal(s0.turn, 1);
  assert.equal(s0.outcome, null);
  assert.equal(s0.moveCount, 0);
  assert.deepEqual(getLegalColumns(s0.board), [0, 1, 2, 3, 4, 5, 6]);

  const r1 = applyColumnDrop(s0, 3, 1);
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  assert.equal(r1.landedRow, ROWS - 1);
  assert.equal(r1.landedIndex, cellIndex(5, 3));
  assert.equal(s0.board[cellIndex(5, 3)], null, "Original board must not mutate");
  assert.equal(r1.state.board[cellIndex(5, 3)], 1);
  assert.equal(r1.state.turn, 2);
});

test("horizontal, vertical, and both diagonal wins are detected", () => {
  // Horizontal
  const h: (1 | 2 | null)[] = Array(BOARD_CELL_COUNT).fill(null);
  for (let c = 1; c <= 4; c += 1) h[cellIndex(5, c)] = 1;
  assert.equal(detectFourWinner(h)?.winner, 1);
  assert.deepEqual(detectFourWinner(h)?.line, [
    cellIndex(5, 1),
    cellIndex(5, 2),
    cellIndex(5, 3),
    cellIndex(5, 4),
  ]);

  // Vertical
  const v: (1 | 2 | null)[] = Array(BOARD_CELL_COUNT).fill(null);
  for (let r = 2; r <= 5; r += 1) v[cellIndex(r, 0)] = 2;
  assert.equal(detectFourWinner(v)?.winner, 2);

  // Diagonal down-right
  const d1: (1 | 2 | null)[] = Array(BOARD_CELL_COUNT).fill(null);
  for (let i = 0; i < 4; i += 1) d1[cellIndex(1 + i, 2 + i)] = 1;
  assert.equal(detectFourWinner(d1)?.winner, 1);

  // Diagonal up-right
  const d2: (1 | 2 | null)[] = Array(BOARD_CELL_COUNT).fill(null);
  for (let i = 0; i < 4; i += 1) d2[cellIndex(5 - i, 1 + i)] = 2;
  assert.equal(detectFourWinner(d2)?.winner, 2);
});

test("invalid moves, wrong turn, full column, and post-game moves are rejected", () => {
  let state = createInitialFourState(1);

  assert.equal(applyColumnDrop(state, -1, 1).ok, false);
  assert.equal(applyColumnDrop(state, COLS, 1).ok, false);
  assert.equal(applyColumnDrop(state, 1.5, 1).ok, false);
  assert.equal(applyColumnDrop(state, 0, 2).ok, false);

  // Fill column 0 alternating turns (6 discs)
  for (let i = 0; i < ROWS; i += 1) {
    const res = applyColumnDrop(state, 0, state.turn);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    state = res.state;
  }
  assert.equal(getColumnDiscCount(state.board, 0), ROWS);
  assert.equal(describeColumnForA11y(state.board, 0), "Column 1, full");
  assert.ok(!getLegalColumns(state.board).includes(0));

  const fullCol = applyColumnDrop(state, 0, state.turn);
  assert.equal(fullCol.ok, false);
  if (!fullCol.ok) assert.equal(fullCol.reason, "COLUMN_FULL");

  // Play a vertical win in column 1 and verify post-game moves fail
  let s = createInitialFourState(1);
  const moves: Array<[number, 1 | 2]> = [
    [1, 1],
    [2, 2],
    [1, 1],
    [2, 2],
    [1, 1],
    [2, 2],
    [1, 1],
  ];
  for (const [col, player] of moves) {
    const res = applyColumnDrop(s, col, player);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    s = res.state;
  }
  assert.equal(s.outcome?.type, "win");
  const afterWin = applyColumnDrop(s, 3, 2);
  assert.equal(afterWin.ok, false);
  if (!afterWin.ok) assert.equal(afterWin.reason, "GAME_OVER");
});

test("full board without four-in-a-row registers as a draw", () => {
  // Known draw pattern for 6x7 (blocks of 2 rows alternating pairs)
  const board: (1 | 2 | null)[] = [];
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const group = Math.floor(r / 2);
      const val = (c + group) % 2 === 0 ? 1 : 2;
      board.push(val);
    }
  }
  // Flip column 6 carefully so no horizontal 4 exists (alternating works for cols 0..6? verify!)
  // Wait: if (c + group)%2===0, horizontal alternates 1,2,1,2,1,2,1 and vertical has max 2 identical -> ZERO 4-in-a-rows? Check diagonals:
  // Diagonal check with group: r=0..5 -> 0,0,1,1,2,2 -> (c+0)%2,(c+1+0)%2,(c+2+1)%2,(c+3+1)%2 => 0,1,1,0 -> no 4!
  assert.equal(detectFourWinner(board), null);
  assert.equal(isFourDraw(board), true);
});

test("rematch alternates starter, forfeit awards opponent, and AI wins/blocks", () => {
  assert.equal(createFourRematchState(1).startingPlayer, 2);
  assert.equal(createFourRematchState(2).startingPlayer, 1);

  const forfeited = forfeitFourMatch(createInitialFourState(1), 2);
  assert.deepEqual(forfeited.outcome, { type: "forfeit", winner: 1 });

  // Win opportunity in col 3
  const winBoard: (1 | 2 | null)[] = Array(BOARD_CELL_COUNT).fill(null);
  winBoard[cellIndex(5, 0)] = 2;
  winBoard[cellIndex(5, 1)] = 2;
  winBoard[cellIndex(5, 2)] = 2;
  assert.equal(pickSimulatedColumn(winBoard, 2, () => 0), 3);

  // Block opportunity in col 3
  const blockBoard: (1 | 2 | null)[] = Array(BOARD_CELL_COUNT).fill(null);
  blockBoard[cellIndex(5, 0)] = 1;
  blockBoard[cellIndex(5, 1)] = 1;
  blockBoard[cellIndex(5, 2)] = 1;
  assert.equal(pickSimulatedColumn(blockBoard, 2, () => 0), 3);
});

test("pickBotColumn respects easy/medium/hard tactical priorities", () => {
  const winBoard: (1 | 2 | null)[] = Array(BOARD_CELL_COUNT).fill(null);
  winBoard[cellIndex(5, 0)] = 2;
  winBoard[cellIndex(5, 1)] = 2;
  winBoard[cellIndex(5, 2)] = 2;
  assert.equal(pickBotColumn(winBoard, 2, "medium", () => 0), 3);
  assert.equal(pickBotColumn(winBoard, 2, "hard", () => 0), 3);

  const blockBoard: (1 | 2 | null)[] = Array(BOARD_CELL_COUNT).fill(null);
  blockBoard[cellIndex(5, 0)] = 1;
  blockBoard[cellIndex(5, 1)] = 1;
  blockBoard[cellIndex(5, 2)] = 1;
  assert.equal(pickBotColumn(blockBoard, 2, "hard", () => 0), 3);

  // Easy stays legal
  const easyCol = pickBotColumn(blockBoard, 2, "easy", () => 0);
  assert.ok(easyCol !== null && getLegalColumns(blockBoard).includes(easyCol));
});

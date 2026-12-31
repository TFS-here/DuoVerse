/**
 * Pure, framework-free Four in a Row game engine (7 columns × 6 rows).
 * Kept strictly separate from React UI so rules are unit-testable independently
 * and mirror the future NestJS server implementation.
 *
 * NOTE: Production moves, wins, timers, and XP rewards are server-authoritative.
 */

export type PlayerSeat = 1 | 2;
export type FourCell = PlayerSeat | null;
export type FourBoard = readonly FourCell[]; // 42 items, row-major (row 0 = top, row 5 = bottom)

export const COLS = 7;
export const ROWS = 6;
export const BOARD_CELL_COUNT = COLS * ROWS;
export const CONNECT_LENGTH = 4;

export type FourOutcome =
  | null
  | { type: "win"; winner: PlayerSeat; line: readonly [number, number, number, number] }
  | { type: "draw" }
  | { type: "forfeit"; winner: PlayerSeat };

export interface FourInARowState {
  readonly board: FourBoard;
  readonly turn: PlayerSeat;
  readonly startingPlayer: PlayerSeat;
  readonly outcome: FourOutcome;
  readonly moveCount: number;
  readonly lastMoveIndex: number | null;
}

export type FourMoveErrorReason =
  | "GAME_OVER"
  | "INVALID_COLUMN"
  | "WRONG_TURN"
  | "COLUMN_FULL";

export type FourMoveResult =
  | { ok: true; state: FourInARowState; landedIndex: number; landedRow: number }
  | { ok: false; reason: FourMoveErrorReason; message: string };

export function cellIndex(row: number, col: number): number {
  return row * COLS + col;
}

export function getNextPlayer(player: PlayerSeat): PlayerSeat {
  return player === 1 ? 2 : 1;
}

export function createInitialFourState(startingPlayer: PlayerSeat = 1): FourInARowState {
  return {
    board: Array.from({ length: BOARD_CELL_COUNT }, () => null),
    turn: startingPlayer,
    startingPlayer,
    outcome: null,
    moveCount: 0,
    lastMoveIndex: null,
  };
}

export function getColumnDiscCount(board: FourBoard, col: number): number {
  if (!Number.isInteger(col) || col < 0 || col >= COLS) return 0;
  let count = 0;
  for (let row = 0; row < ROWS; row += 1) {
    if (board[cellIndex(row, col)] !== null) count += 1;
  }
  return count;
}

export function getLowestEmptyRow(board: FourBoard, col: number): number | null {
  if (!Number.isInteger(col) || col < 0 || col >= COLS) return null;
  for (let row = ROWS - 1; row >= 0; row -= 1) {
    if (board[cellIndex(row, col)] === null) return row;
  }
  return null;
}

export function getLegalColumns(board: FourBoard): number[] {
  const cols: number[] = [];
  for (let col = 0; col < COLS; col += 1) {
    if (getLowestEmptyRow(board, col) !== null) cols.push(col);
  }
  return cols;
}

const DIRECTIONS: readonly (readonly [number, number])[] = [
  [0, 1], // horizontal right
  [1, 0], // vertical down
  [1, 1], // diagonal down-right
  [-1, 1], // diagonal up-right
];

export function detectFourWinner(
  board: FourBoard,
): { winner: PlayerSeat; line: readonly [number, number, number, number] } | null {
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      const seat = board[cellIndex(row, col)];
      if (seat !== 1 && seat !== 2) continue;

      for (const [dRow, dCol] of DIRECTIONS) {
        const endRow = row + dRow * (CONNECT_LENGTH - 1);
        const endCol = col + dCol * (CONNECT_LENGTH - 1);
        if (endRow < 0 || endRow >= ROWS || endCol < 0 || endCol >= COLS) continue;

        const indices: number[] = [cellIndex(row, col)];
        let matches = true;
        for (let step = 1; step < CONNECT_LENGTH; step += 1) {
          const nextIdx = cellIndex(row + dRow * step, col + dCol * step);
          if (board[nextIdx] !== seat) {
            matches = false;
            break;
          }
          indices.push(nextIdx);
        }

        if (matches && indices.length === 4) {
          return {
            winner: seat,
            line: [indices[0]!, indices[1]!, indices[2]!, indices[3]!],
          };
        }
      }
    }
  }
  return null;
}

export function isFourBoardFull(board: FourBoard): boolean {
  return board.length === BOARD_CELL_COUNT && board.every((cell) => cell === 1 || cell === 2);
}

export function isFourDraw(board: FourBoard): boolean {
  return isFourBoardFull(board) && detectFourWinner(board) === null;
}

export function applyColumnDrop(
  state: FourInARowState,
  col: number,
  player: PlayerSeat,
): FourMoveResult {
  if (state.outcome !== null) {
    return {
      ok: false,
      reason: "GAME_OVER",
      message: "This match is already over.",
    };
  }
  if (!Number.isInteger(col) || col < 0 || col >= COLS) {
    return {
      ok: false,
      reason: "INVALID_COLUMN",
      message: "Choose a column from 1 to 7.",
    };
  }
  if (player !== state.turn) {
    return {
      ok: false,
      reason: "WRONG_TURN",
      message: "Wait for your turn.",
    };
  }

  const targetRow = getLowestEmptyRow(state.board, col);
  if (targetRow === null) {
    return {
      ok: false,
      reason: "COLUMN_FULL",
      message: "That column is full.",
    };
  }

  const landedIndex = cellIndex(targetRow, col);
  const nextBoard = [...state.board];
  nextBoard[landedIndex] = player;

  const win = detectFourWinner(nextBoard);
  const outcome: FourOutcome = win
    ? { type: "win", winner: win.winner, line: win.line }
    : isFourDraw(nextBoard)
      ? { type: "draw" }
      : null;

  return {
    ok: true,
    landedIndex,
    landedRow: targetRow,
    state: {
      board: nextBoard,
      turn: outcome ? state.turn : getNextPlayer(state.turn),
      startingPlayer: state.startingPlayer,
      outcome,
      moveCount: state.moveCount + 1,
      lastMoveIndex: landedIndex,
    },
  };
}

export function forfeitFourMatch(
  state: FourInARowState,
  forfeitingPlayer: PlayerSeat,
): FourInARowState {
  if (state.outcome !== null) return state;
  return {
    ...state,
    outcome: { type: "forfeit", winner: getNextPlayer(forfeitingPlayer) },
  };
}

export function createFourRematchState(previousStartingPlayer: PlayerSeat): FourInARowState {
  return createInitialFourState(getNextPlayer(previousStartingPlayer));
}

export function describeColumnForA11y(board: FourBoard, col: number): string {
  const count = getColumnDiscCount(board, col);
  if (count === ROWS) return `Column ${col + 1}, full`;
  if (count === 0) return `Column ${col + 1}, empty`;
  if (count === 1) return `Column ${col + 1}, 1 disc`;
  return `Column ${col + 1}, ${count} discs`;
}

/**
 * Simple simulated opponent move picker for local preview / timeout fallback.
 * Checks immediate win, immediate block, then prefers center columns.
 */
export function pickSimulatedColumn(
  board: FourBoard,
  player: PlayerSeat,
  rng: () => number = Math.random,
): number | null {
  const legal = getLegalColumns(board);
  if (legal.length === 0) return null;

  const opponent = getNextPlayer(player);

  // 1. Immediate win
  for (const col of legal) {
    const row = getLowestEmptyRow(board, col);
    if (row === null) continue;
    const test = [...board];
    test[cellIndex(row, col)] = player;
    if (detectFourWinner(test)?.winner === player) return col;
  }

  // 2. Block opponent win
  for (const col of legal) {
    const row = getLowestEmptyRow(board, col);
    if (row === null) continue;
    const test = [...board];
    test[cellIndex(row, col)] = opponent;
    if (detectFourWinner(test)?.winner === opponent) return col;
  }

  // 3. Prefer center column, else pick using rng
  if (legal.includes(3)) return 3;
  const pickIdx = Math.floor(rng() * legal.length);
  return legal[pickIdx] ?? legal[0] ?? null;
}

const COLUMN_ORDER = [3, 2, 4, 1, 5, 0, 6] as const;

function scoreWindow(
  a: FourCell,
  b: FourCell,
  c: FourCell,
  d: FourCell,
  botSeat: PlayerSeat,
): number {
  const opp = getNextPlayer(botSeat);
  let botCount = 0;
  let oppCount = 0;
  let emptyCount = 0;
  const vals = [a, b, c, d];
  for (const v of vals) {
    if (v === botSeat) botCount += 1;
    else if (v === opp) oppCount += 1;
    else emptyCount += 1;
  }
  if (botCount === 4) return 1000;
  if (botCount === 3 && emptyCount === 1) return 12;
  if (botCount === 2 && emptyCount === 2) return 4;
  if (oppCount === 3 && emptyCount === 1) return -14;
  if (oppCount === 2 && emptyCount === 2) return -3;
  return 0;
}

function evaluateFourBoard(board: FourBoard, botSeat: PlayerSeat): number {
  let score = 0;
  // Center column control bonus
  for (let row = 0; row < ROWS; row += 1) {
    if (board[cellIndex(row, 3)] === botSeat) score += 3;
  }
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      for (const [dRow, dCol] of DIRECTIONS) {
        const endRow = row + dRow * 3;
        const endCol = col + dCol * 3;
        if (endRow < 0 || endRow >= ROWS || endCol < 0 || endCol >= COLS) continue;
        score += scoreWindow(
          board[cellIndex(row, col)] ?? null,
          board[cellIndex(row + dRow, col + dCol)] ?? null,
          board[cellIndex(row + dRow * 2, col + dCol * 2)] ?? null,
          board[cellIndex(endRow, endCol)] ?? null,
          botSeat,
        );
      }
    }
  }
  return score;
}

function negamaxFour(
  board: FourCell[],
  depth: number,
  alpha: number,
  beta: number,
  player: PlayerSeat,
  botSeat: PlayerSeat,
): number {
  const win = detectFourWinner(board);
  if (win) {
    const raw = win.winner === player ? 10_000 + depth * 50 : -(10_000 + depth * 50);
    return raw;
  }
  const legal = COLUMN_ORDER.filter((c) => getLowestEmptyRow(board, c) !== null);
  if (legal.length === 0) return 0;
  if (depth === 0) {
    const val = evaluateFourBoard(board, botSeat);
    return player === botSeat ? val : -val;
  }

  let maxVal = -Infinity;
  let localAlpha = alpha;
  const opp = getNextPlayer(player);

  for (const col of legal) {
    const row = getLowestEmptyRow(board, col)!;
    const idx = cellIndex(row, col);
    board[idx] = player;
    const score = -negamaxFour(board, depth - 1, -beta, -localAlpha, opp, botSeat);
    board[idx] = null;
    if (score > maxVal) maxVal = score;
    if (score > localAlpha) localAlpha = score;
    if (localAlpha >= beta) break;
  }
  return maxVal;
}

/**
 * Difficulty-scaled deterministic bot column selector for Four in a Row.
 * - `easy`: random legal column.
 * - `medium`: immediate win/block + avoids gifting opponent instant win + center preference.
 * - `hard`: depth-4 negamax with alpha-beta pruning and open-window heuristic.
 */
export function pickBotColumn(
  board: FourBoard,
  player: PlayerSeat,
  difficulty: "easy" | "medium" | "hard",
  rng: () => number = Math.random,
): number | null {
  const legal = getLegalColumns(board);
  if (legal.length === 0) return null;

  if (difficulty === "easy") {
    return legal[Math.floor(rng() * legal.length)] ?? legal[0] ?? null;
  }

  const opponent = getNextPlayer(player);

  // Immediate win check (both medium & hard)
  for (const col of COLUMN_ORDER) {
    if (!legal.includes(col)) continue;
    const row = getLowestEmptyRow(board, col);
    if (row === null) continue;
    const test = [...board];
    test[cellIndex(row, col)] = player;
    if (detectFourWinner(test)?.winner === player) return col;
  }

  // Immediate block check (both medium & hard)
  for (const col of COLUMN_ORDER) {
    if (!legal.includes(col)) continue;
    const row = getLowestEmptyRow(board, col);
    if (row === null) continue;
    const test = [...board];
    test[cellIndex(row, col)] = opponent;
    if (detectFourWinner(test)?.winner === opponent) return col;
  }

  if (difficulty === "medium") {
    const safeCols = legal.filter((col) => {
      const row = getLowestEmptyRow(board, col);
      if (row === null || row === 0) return true;
      const test = [...board];
      test[cellIndex(row, col)] = player;
      test[cellIndex(row - 1, col)] = opponent;
      return detectFourWinner(test)?.winner !== opponent;
    });
    const pool = safeCols.length > 0 ? safeCols : legal;
    const ordered = COLUMN_ORDER.filter((c) => pool.includes(c));
    if (ordered.length > 0 && rng() < 0.65) {
      return ordered[0] ?? pool[0] ?? null;
    }
    return pool[Math.floor(rng() * pool.length)] ?? pool[0] ?? null;
  }

  // Hard: depth-4 alpha-beta negamax
  const scratch: FourCell[] = [...board];
  let bestScore = -Infinity;
  const bestCols: number[] = [];
  for (const col of COLUMN_ORDER) {
    if (!legal.includes(col)) continue;
    const row = getLowestEmptyRow(scratch, col)!;
    const idx = cellIndex(row, col);
    scratch[idx] = player;
    const score = -negamaxFour(scratch, 3, -Infinity, Infinity, opponent, player);
    scratch[idx] = null;
    if (score > bestScore) {
      bestScore = score;
      bestCols.length = 0;
      bestCols.push(col);
    } else if (score === bestScore) {
      bestCols.push(col);
    }
  }
  return bestCols[Math.floor(rng() * bestCols.length)] ?? bestCols[0] ?? legal[0] ?? null;
}

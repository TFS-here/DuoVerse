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

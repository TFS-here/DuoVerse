/**
 * Pure, framework-free Tic Tac Toe game engine.
 * Kept strictly separate from React presentation so rules and transitions
 * can be unit-tested independently and mirrored by the future NestJS server.
 *
 * NOTE: In production, the server is authoritative over moves, timers, wins,
 * and XP rewards. Client evaluation here is for local/mock preview only.
 */

export type PlayerSeat = 1 | 2;
export type TicTacToeCell = PlayerSeat | null;
export type TicTacToeBoard = readonly TicTacToeCell[];

export type TicTacToeOutcome =
  | null
  | { type: "win"; winner: PlayerSeat; line: readonly [number, number, number] }
  | { type: "draw" }
  | { type: "forfeit"; winner: PlayerSeat };

export interface TicTacToeState {
  readonly board: TicTacToeBoard;
  readonly turn: PlayerSeat;
  readonly startingPlayer: PlayerSeat;
  readonly outcome: TicTacToeOutcome;
  readonly moveCount: number;
}

export type MoveErrorReason =
  | "GAME_OVER"
  | "INVALID_INDEX"
  | "WRONG_TURN"
  | "CELL_OCCUPIED";

export type ApplyMoveResult =
  | { ok: true; state: TicTacToeState }
  | { ok: false; reason: MoveErrorReason; message: string };

export const BOARD_SIZE = 9;

export const WINNING_LINES: readonly (readonly [number, number, number])[] = [
  // Rows
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  // Columns
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  // Diagonals
  [0, 4, 8],
  [2, 4, 6],
];

export const CELL_POSITION_LABELS: readonly string[] = [
  "Top left",
  "Top center",
  "Top right",
  "Middle left",
  "Center",
  "Middle right",
  "Bottom left",
  "Bottom center",
  "Bottom right",
];

export function createEmptyBoard(): TicTacToeBoard {
  return Array.from({ length: BOARD_SIZE }, () => null);
}

export function createInitialGameState(startingPlayer: PlayerSeat = 1): TicTacToeState {
  return {
    board: createEmptyBoard(),
    turn: startingPlayer,
    startingPlayer,
    outcome: null,
    moveCount: 0,
  };
}

export function getNextPlayer(player: PlayerSeat): PlayerSeat {
  return player === 1 ? 2 : 1;
}

export function detectWinner(
  board: TicTacToeBoard,
): { winner: PlayerSeat; line: readonly [number, number, number] } | null {
  for (const line of WINNING_LINES) {
    const [a, b, c] = line;
    const cellA = board[a];
    if (cellA !== null && cellA !== undefined && cellA === board[b] && cellA === board[c]) {
      return { winner: cellA, line };
    }
  }
  return null;
}

export function isBoardFull(board: TicTacToeBoard): boolean {
  return board.length === BOARD_SIZE && board.every((cell) => cell === 1 || cell === 2);
}

export function isDraw(board: TicTacToeBoard): boolean {
  return isBoardFull(board) && detectWinner(board) === null;
}

export function getLegalMoves(board: TicTacToeBoard): number[] {
  const moves: number[] = [];
  for (let i = 0; i < BOARD_SIZE; i += 1) {
    if (board[i] === null) moves.push(i);
  }
  return moves;
}

export function applyMove(
  state: TicTacToeState,
  index: number,
  player: PlayerSeat,
): ApplyMoveResult {
  if (state.outcome !== null) {
    return {
      ok: false,
      reason: "GAME_OVER",
      message: "This match is already over.",
    };
  }

  if (!Number.isInteger(index) || index < 0 || index >= BOARD_SIZE) {
    return {
      ok: false,
      reason: "INVALID_INDEX",
      message: "Choose a valid square on the board.",
    };
  }

  if (player !== state.turn) {
    return {
      ok: false,
      reason: "WRONG_TURN",
      message: "Wait for your turn.",
    };
  }

  if (state.board[index] !== null) {
    return {
      ok: false,
      reason: "CELL_OCCUPIED",
      message: "That square is already taken.",
    };
  }

  const nextBoard = [...state.board];
  nextBoard[index] = player;

  const winResult = detectWinner(nextBoard);
  const outcome: TicTacToeOutcome = winResult
    ? { type: "win", winner: winResult.winner, line: winResult.line }
    : isDraw(nextBoard)
      ? { type: "draw" }
      : null;

  return {
    ok: true,
    state: {
      board: nextBoard,
      turn: outcome ? state.turn : getNextPlayer(state.turn),
      startingPlayer: state.startingPlayer,
      outcome,
      moveCount: state.moveCount + 1,
    },
  };
}

export function forfeitMatch(state: TicTacToeState, forfeitingPlayer: PlayerSeat): TicTacToeState {
  if (state.outcome !== null) return state;
  return {
    ...state,
    outcome: {
      type: "forfeit",
      winner: getNextPlayer(forfeitingPlayer),
    },
  };
}

export function createRematchState(previousStartingPlayer: PlayerSeat): TicTacToeState {
  return createInitialGameState(getNextPlayer(previousStartingPlayer));
}

export function describeCellForA11y(index: number, value: TicTacToeCell): string {
  const position = CELL_POSITION_LABELS[index] ?? `Square ${index + 1}`;
  const mark = value === 1 ? "X" : value === 2 ? "O" : "empty";
  return `${position}, ${mark}`;
}

/**
 * Simple deterministic-friendly move picker for the simulated opponent and
 * turn-timeout fallback preview. Picks center/win/block/random legal square.
 */
export function pickSimulatedMove(
  board: TicTacToeBoard,
  player: PlayerSeat,
  rng: () => number = Math.random,
): number | null {
  const legal = getLegalMoves(board);
  if (legal.length === 0) return null;

  const opponent = getNextPlayer(player);

  // 1. Take immediate winning move if available
  for (const idx of legal) {
    const test = [...board];
    test[idx] = player;
    if (detectWinner(test)?.winner === player) return idx;
  }

  // 2. Block opponent's immediate winning move
  for (const idx of legal) {
    const test = [...board];
    test[idx] = opponent;
    if (detectWinner(test)?.winner === opponent) return idx;
  }

  // 3. Prefer center, otherwise pick a legal square using rng
  if (legal.includes(4)) return 4;
  const choiceIndex = Math.floor(rng() * legal.length);
  return legal[choiceIndex] ?? legal[0] ?? null;
}

function minimaxTicTacToe(
  board: TicTacToeCell[],
  turn: PlayerSeat,
  botSeat: PlayerSeat,
  depth: number,
): number {
  const win = detectWinner(board);
  if (win) {
    return win.winner === botSeat ? 10 - depth : depth - 10;
  }
  const legal = getLegalMoves(board);
  if (legal.length === 0) return 0;

  const maximizing = turn === botSeat;
  let best = maximizing ? -Infinity : Infinity;
  const nextTurn = getNextPlayer(turn);

  for (const idx of legal) {
    board[idx] = turn;
    const score = minimaxTicTacToe(board, nextTurn, botSeat, depth + 1);
    board[idx] = null;
    if (maximizing) {
      if (score > best) best = score;
    } else if (score < best) {
      best = score;
    }
  }
  return best;
}

/**
 * Difficulty-scaled deterministic bot move selector for Tic Tac Toe.
 * - `easy`: random legal square.
 * - `medium`: takes wins, usually blocks (20% slip), prefers center & corners.
 * - `hard`: exact minimax (unbeatable, prefers faster wins & slower losses).
 */
export function pickBotMove(
  board: TicTacToeBoard,
  player: PlayerSeat,
  difficulty: "easy" | "medium" | "hard",
  rng: () => number = Math.random,
): number | null {
  const legal = getLegalMoves(board);
  if (legal.length === 0) return null;

  if (difficulty === "easy") {
    return legal[Math.floor(rng() * legal.length)] ?? legal[0] ?? null;
  }

  const opponent = getNextPlayer(player);

  if (difficulty === "medium") {
    for (const idx of legal) {
      const test = [...board];
      test[idx] = player;
      if (detectWinner(test)?.winner === player) return idx;
    }
    if (rng() >= 0.2) {
      for (const idx of legal) {
        const test = [...board];
        test[idx] = opponent;
        if (detectWinner(test)?.winner === opponent) return idx;
      }
    }
    if (legal.includes(4)) return 4;
    const corners = [0, 2, 6, 8].filter((c) => legal.includes(c));
    if (corners.length > 0 && rng() < 0.7) {
      return corners[Math.floor(rng() * corners.length)] ?? corners[0] ?? null;
    }
    return legal[Math.floor(rng() * legal.length)] ?? legal[0] ?? null;
  }

  // Hard: exact minimax
  const scratch: TicTacToeCell[] = [...board];
  let bestScore = -Infinity;
  const bestMoves: number[] = [];
  for (const idx of legal) {
    scratch[idx] = player;
    const score = minimaxTicTacToe(scratch, opponent, player, 0);
    scratch[idx] = null;
    if (score > bestScore) {
      bestScore = score;
      bestMoves.length = 0;
      bestMoves.push(idx);
    } else if (score === bestScore) {
      bestMoves.push(idx);
    }
  }
  return bestMoves[Math.floor(rng() * bestMoves.length)] ?? bestMoves[0] ?? legal[0] ?? null;
}

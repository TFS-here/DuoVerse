# Milestone 12 — Server-Authoritative Game Authority Model

## Shared Canonical Engines (`@duoverse/game-engines`)
- **Tic Tac Toe** (`tic-tac-toe.ts`): 3×3 board, 8 win lines, draw/forfeit, alternating rematch starter.
- **Four in a Row** (`four-in-a-row.ts`): 7×6 gravity board, 4-in-a-row detection across all 4 axes, draw/forfeit.
- **Memory Match** (`memory-match.ts`): 4×4 (8 pairs), extra turn on match, 1s `pendingMismatch` lock, `projectPublicCards()` wire projection.
- **Progression** (`progression.ts`): `level × 100 XP` curve, `MATCH_XP_REWARDS` (`win: 30`, `draw: 20`, `loss: 10`, `forfeit_loser: 0`, `forfeit_winner: 30`, `void: 0`).
- Frontend `src/games/*/engine.ts` re-exports directly from `packages/game-engines/src/` so client preview and server authority share one canonical rule set.

## Server Validation Checklist (`MatchEngineService.applyAction`)
Every `match:action` must pass:
1. Authenticated session owns seat `1` or `2` in the room.
2. Active match exists and matches `matchId` & `gameId`.
3. Room status is `"playing"` and match has no `outcome`.
4. `expectedVersion === room.version` (monotonic conflict rejection).
5. `idempotencyKey` has not been seen before (`SET NX EX 300`).
6. Server UTC `turnDeadlineIso` has not expired.
7. Engine validates turn ownership, bounds, occupancy, or `pendingMismatch` lock.

## Memory Match Secrecy Guarantee
- Deck order is shuffled server-side with Node `crypto.randomInt`.
- Full `deck` exists **only** inside Redis `ServerMatchRecord`.
- Every outbound `room:state`, `match:state`, `room:resync`, and REST `GET /rooms/:code` response passes through `memoryMatch.projectPublicCards()` — unrevealed, unmatched cards transmit `face: null`.

## Server-Owned Timers
- Countdown: `3s` server timer transitions `countdown` → `playing`.
- Turn deadlines: `30s` (Tic Tac Toe / Four in a Row), `20s` (Memory Match).
- Memory Match mismatch flip-back: `1s` server timer.
- Disconnect grace period: `30s` (`reconnecting` → automatic forfeit if player stays offline).
- Instant 0-move forfeits yield `result: "void"` and `0 XP` (prevents win-trading exploits).

## Idempotent Persistent Finalization (`PrismaGamesRepository`)
- Runs inside a single PostgreSQL `$transaction` with canonical advisory locks (`progression:<low>`, `progression:<high>`).
- Unique primary key `matches.id` (`matchId`) + sentinel `MatchAlreadyFinalizedSentinel` guarantees duplicate finalizations return `alreadyFinalized: true` with zero extra XP, zero duplicate stat increments, and zero duplicate UTC daily quest completions.
- No client `POST /games/result` endpoint exists.

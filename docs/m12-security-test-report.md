# Milestone 12 — Security & Test Report

## 1. Test Results Executed Locally

| Suite | Command | Result | Exit Code |
| --- | --- | --- | --- |
| Prisma Schema Validation | `pnpm --filter @duoverse/api prisma:validate` | Valid | `0` |
| Prisma Client Generation | `pnpm --filter @duoverse/api prisma:generate` | Generated (`v6.19.3`) | `0` |
| Shared Contracts Build & Test | `pnpm contracts:build; pnpm contracts:test` | **5 / 5 passed** | `0` |
| Shared Game Engines Build & Test | `pnpm engines:build; pnpm engines:test` | **20 / 20 passed** | `0` |
| NestJS API Build | `pnpm api:build` | Clean `nest build` | `0` |
| NestJS API Security & Unit Suite | `pnpm api:test` | **22 / 22 passed** (includes 5 new M12 realtime/games tests) | `0` |
| CI Integration Spec Typecheck | `tsc --noEmit test/realtime.infra.integration.spec.ts` | Clean strict typecheck | `0` |
| Root Frontend/Engine/Social Tests | `pnpm test` | **34 / 34 passed** | `0` |
| Workspace-Wide Typecheck | `pnpm typecheck:all` | Clean (`root` + `contracts` + `game-engines` + `api`) | `0` |
| ESLint | `pnpm lint` + targeted lint after warning fix | Clean (0 errors; 2 unused-param warnings in `src/lib/socket/client.ts` fixed and re-linted cleanly) | `0` |
| Next.js Production Build | `pnpm build` | **39 routes built** | `0` |

## 2. Bug Caught & Fixed During Testing
- **Zero-move forfeit quest exploit (`rooms.service.ts`):** Test 13 (`Server-authoritative Memory Match NEVER leaks hidden faces...`) caught that leaving a match after `0` moves awarded `0 XP` via `computeXpForSeat`, yet stored `dbStatus: "forfeit"` instead of `"void"`, allowing `finalizeMatchAtomic` to advance the `play_matches` daily quest (causing the next win to grant `30 + 40 = 70 XP`). Fixed so 0-move forfeits persist as `status: "void"` with `winnerUid: null`, `0 XP`, zero stat deltas, and zero quest increments.

## 3. Not Tested Locally (Environment Blockers)
Docker Desktop, PostgreSQL (`psql` / port `5432`), Redis (port `6379`), and Playwright are **not installed** on this Windows host. The following tests are implemented and typechecked but **NOT RUN**:
- `apps/api/test/realtime.infra.integration.spec.ts` (`RUN_DB_TESTS=1`, `RUN_REDIS_TESTS=1`) — live PostgreSQL concurrent `finalizeMatchAtomic` & live Redis TTL/Lua matchmaking.
- `apps/api/test/social.postgres.integration.spec.ts` (M11 CI release gate — still **NOT RUN** locally).
- Live multi-browser WebSocket E2E tests via Playwright.

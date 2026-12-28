import { Controller, Get, HttpStatus, Param, Query, Req, UseGuards } from "@nestjs/common";
import {
  CursorPaginationQuerySchema,
  RankingGameFilterSchema,
} from "@duoverse/contracts";
import {
  AccountStatusGuard,
  AuthGuard,
  type AuthenticatedRequest,
} from "../auth/auth.guards";
import { ApiException } from "../common/api-exception";
import { GamesService } from "./games.service";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller()
@UseGuards(AuthGuard, AccountStatusGuard)
export class GamesController {
  constructor(private readonly games: GamesService) {}

  @Get("me/match-history")
  getMatchHistory(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    const parsed = CursorPaginationQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "Invalid pagination parameters.",
      });
    }
    return this.games.getMatchHistory(req.auth!.user.uid, parsed.data.limit, parsed.data.cursor);
  }

  @Get("matches/:matchId")
  getMatch(@Req() req: AuthenticatedRequest, @Param("matchId") matchId: string) {
    if (!UUID_REGEX.test(matchId)) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "Invalid match ID.",
      });
    }
    return this.games.getMatchResultForPlayer(req.auth!.user.uid, matchId);
  }

  @Get("quests")
  getDailyQuests(@Req() req: AuthenticatedRequest) {
    return this.games.getDailyQuests(req.auth!.user.uid);
  }

  @Get("rankings")
  getRankings(@Req() req: AuthenticatedRequest, @Query("gameId") rawGameId?: string) {
    const parsed = RankingGameFilterSchema.safeParse(rawGameId ?? "all");
    if (!parsed.success) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "GAME_NOT_SUPPORTED",
        message: "Unsupported game filter.",
      });
    }
    return this.games.getLeaderboard(req.auth!.user.uid, parsed.data);
  }
}

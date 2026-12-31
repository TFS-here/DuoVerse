import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  CreateRoomInviteRequestSchema,
  CreateRoomRequestSchema,
  JoinQueueRequestSchema,
  RoomCodeSchema,
} from "@duoverse/contracts";
import {
  AccountStatusGuard,
  AuthGuard,
  type AuthenticatedRequest,
  CsrfOriginGuard,
  EmailVerifiedGuard,
} from "../auth/auth.guards";
import { ApiException } from "../common/api-exception";
import { MatchmakingService } from "./matchmaking.service";
import { RealtimeGateway } from "./realtime.gateway";
import { RoomsService } from "./rooms.service";

function parseRoomCode(raw: string): string {
  const parsed = RoomCodeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiException({
      status: HttpStatus.BAD_REQUEST,
      code: "VALIDATION_ERROR",
      message: "Invalid room code.",
    });
  }
  return parsed.data;
}

@Controller("rooms")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class RoomsController {
  constructor(
    private readonly rooms: RoomsService,
    private readonly gateway: RealtimeGateway,
  ) {}

  @Post()
  @UseGuards(EmailVerifiedGuard)
  createRoom(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const parsed = CreateRoomRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "GAME_NOT_SUPPORTED",
        message: "Unsupported or invalid game.",
      });
    }
    return this.rooms.createRoom(
      req.auth!.user.uid,
      parsed.data.gameId,
      undefined,
      parsed.data.botDifficulty,
    );
  }

  @Get(":code")
  getRoom(@Req() req: AuthenticatedRequest, @Param("code") rawCode: string) {
    return this.rooms.getRoomForPlayer(req.auth!.user.uid, parseRoomCode(rawCode));
  }

  @Post(":code/join")
  @UseGuards(EmailVerifiedGuard)
  joinRoom(@Req() req: AuthenticatedRequest, @Param("code") rawCode: string) {
    return this.rooms.joinRoom(req.auth!.user.uid, parseRoomCode(rawCode));
  }

  @Post(":code/leave")
  async leaveRoom(@Req() req: AuthenticatedRequest, @Param("code") rawCode: string) {
    const res = await this.rooms.leaveRoom(req.auth!.user.uid, parseRoomCode(rawCode));
    return { ok: true, forfeited: res.forfeited };
  }

  @Post(":code/invites")
  @UseGuards(EmailVerifiedGuard)
  async invite(
    @Req() req: AuthenticatedRequest,
    @Param("code") rawCode: string,
    @Body() body: unknown,
  ) {
    const parsed = CreateRoomInviteRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "Invalid invitation payload.",
      });
    }
    const invite = await this.rooms.sendInvite(
      req.auth!.user.uid,
      parseRoomCode(rawCode),
      parsed.data.targetUid,
    );
    this.gateway.emitRoomInviteReceived(parsed.data.targetUid, invite);
    return invite;
  }
}

@Controller("matchmaking")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard, EmailVerifiedGuard)
export class MatchmakingController {
  constructor(private readonly matchmaking: MatchmakingService) {}

  @Post("queue")
  @HttpCode(HttpStatus.ACCEPTED)
  joinQueue(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const parsed = JoinQueueRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "GAME_NOT_SUPPORTED",
        message: "Unsupported or invalid game.",
      });
    }
    return this.matchmaking.joinQueue(req.auth!.user.uid, parsed.data.gameId);
  }

  @Delete("queue")
  @HttpCode(HttpStatus.NO_CONTENT)
  async leaveQueue(@Req() req: AuthenticatedRequest) {
    await this.matchmaking.cancelQueue(req.auth!.user.uid);
  }

  @Get("queue")
  status(@Req() req: AuthenticatedRequest) {
    return this.matchmaking.getStatus(req.auth!.user.uid);
  }
}

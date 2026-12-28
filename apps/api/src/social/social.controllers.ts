import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import {
  CreateBlockRequestSchema,
  CreateDuoRequestSchema,
  CreateFriendRequestSchema,
  CreateReportRequestSchema,
  CursorPaginationQuerySchema,
  NotificationsQuerySchema,
  SearchPlayersQuerySchema,
  UidSchema,
  UpdateSettingsRequestSchema,
} from "@duoverse/contracts";
import {
  AccountStatusGuard,
  type AuthenticatedRequest,
  AuthGuard,
  CsrfOriginGuard,
  EmailVerifiedGuard,
} from "../auth/auth.guards";
import { ApiException } from "../common/api-exception";
import { SocialService } from "./social.service";

const UuidParamSchema = z.string().uuid("Invalid identifier format.");

function parseInput<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".") || "_root";
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    throw new ApiException({
      status: HttpStatus.BAD_REQUEST,
      code: "VALIDATION_ERROR",
      message: "Please check the submitted fields.",
      fieldErrors,
    });
  }
  return parsed.data;
}

/**
 * NOTE on X-Request-Id:
 * RequestIdMiddleware propagates X-Request-Id strictly for correlation/logging.
 * It is NOT a replay-protection idempotency mechanism until Redis-backed idempotency
 * storage is implemented.
 */

@Controller("players")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class PlayersController {
  constructor(private readonly social: SocialService) {}

  @Get("search")
  search(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    const parsed = parseInput(SearchPlayersQuerySchema, query);
    return this.social.searchPlayers(req.auth!.user.uid, parsed.q, parsed.limit);
  }

  @Get(":uid")
  getProfile(@Req() req: AuthenticatedRequest, @Param("uid") uid: string) {
    const validUid = parseInput(UidSchema, uid);
    return this.social.getPublicProfile(req.auth!.user.uid, validUid);
  }
}

@Controller("friends")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class FriendsController {
  constructor(private readonly social: SocialService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest) {
    return this.social.listFriends(req.auth!.user.uid);
  }

  @Delete(":uid")
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Req() req: AuthenticatedRequest, @Param("uid") uid: string) {
    const validUid = parseInput(UidSchema, uid);
    await this.social.unfriend(req.auth!.user.uid, validUid);
  }
}

@Controller("friend-requests")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class FriendRequestsController {
  constructor(private readonly social: SocialService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest, @Query("direction") direction?: string) {
    const dir = direction === "outgoing" ? "outgoing" : "incoming";
    return this.social.listFriendRequests(req.auth!.user.uid, dir);
  }

  @Post()
  @UseGuards(EmailVerifiedGuard)
  @HttpCode(HttpStatus.CREATED)
  send(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const dto = parseInput(CreateFriendRequestSchema, body);
    return this.social.sendFriendRequest(
      req.auth!.user.uid,
      dto.targetUid,
      req.auth!.user.nickname ?? "Player",
    );
  }

  @Post(":id/accept")
  @UseGuards(EmailVerifiedGuard)
  @HttpCode(HttpStatus.OK)
  accept(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const validId = parseInput(UuidParamSchema, id);
    return this.social.acceptFriendRequest(
      req.auth!.user.uid,
      validId,
      req.auth!.user.nickname ?? "Player",
    );
  }

  @Post(":id/decline")
  @HttpCode(HttpStatus.NO_CONTENT)
  async decline(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const validId = parseInput(UuidParamSchema, id);
    await this.social.declineFriendRequest(req.auth!.user.uid, validId);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancel(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const validId = parseInput(UuidParamSchema, id);
    await this.social.cancelFriendRequest(req.auth!.user.uid, validId);
  }
}

@Controller("duo")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class DuoController {
  constructor(private readonly social: SocialService) {}

  @Get()
  overview(@Req() req: AuthenticatedRequest) {
    return this.social.getDuoOverview(req.auth!.user.uid);
  }

  @Post("requests")
  @UseGuards(EmailVerifiedGuard)
  @HttpCode(HttpStatus.CREATED)
  send(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const dto = parseInput(CreateDuoRequestSchema, body);
    return this.social.sendDuoRequest(
      req.auth!.user.uid,
      dto.partnerUid,
      req.auth!.user.nickname ?? "Player",
    );
  }

  @Post("requests/:id/accept")
  @UseGuards(EmailVerifiedGuard)
  @HttpCode(HttpStatus.OK)
  accept(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const validId = parseInput(UuidParamSchema, id);
    return this.social.acceptDuoRequest(req.auth!.user.uid, validId);
  }

  @Post("requests/:id/decline")
  @HttpCode(HttpStatus.NO_CONTENT)
  async decline(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const validId = parseInput(UuidParamSchema, id);
    await this.social.declineDuoRequest(req.auth!.user.uid, validId);
  }

  @Delete("requests/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancel(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const validId = parseInput(UuidParamSchema, id);
    await this.social.cancelDuoRequest(req.auth!.user.uid, validId);
  }

  @Post("end")
  @HttpCode(HttpStatus.OK)
  end(@Req() req: AuthenticatedRequest) {
    return this.social.endDuo(req.auth!.user.uid);
  }
}

@Controller("blocks")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class BlocksController {
  constructor(private readonly social: SocialService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest) {
    return this.social.listBlocked(req.auth!.user.uid);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  block(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const dto = parseInput(CreateBlockRequestSchema, body);
    return this.social.blockPlayer(req.auth!.user.uid, dto.targetUid);
  }

  @Delete(":uid")
  @HttpCode(HttpStatus.NO_CONTENT)
  async unblock(@Req() req: AuthenticatedRequest, @Param("uid") uid: string) {
    const validUid = parseInput(UidSchema, uid);
    await this.social.unblockPlayer(req.auth!.user.uid, validUid);
  }
}

@Controller()
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class ReportsController {
  constructor(private readonly social: SocialService) {}

  @Post("reports")
  @UseGuards(EmailVerifiedGuard)
  @HttpCode(HttpStatus.CREATED)
  submit(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const dto = parseInput(CreateReportRequestSchema, body);
    return this.social.submitReport(req.auth!.user.uid, dto, req.requestId ?? "unknown");
  }

  @Get("me/reports")
  listMine(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    const parsed = parseInput(CursorPaginationQuerySchema, query);
    return this.social.listMyReports(req.auth!.user.uid, parsed.limit, parsed.cursor);
  }
}

@Controller("notifications")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class NotificationsController {
  constructor(private readonly social: SocialService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    const parsed = parseInput(NotificationsQuerySchema, query);
    return this.social.listNotifications(
      req.auth!.user.uid,
      parsed.filter,
      parsed.limit,
      parsed.cursor,
    );
  }

  @Post("read-all")
  @HttpCode(HttpStatus.OK)
  markAllRead(@Req() req: AuthenticatedRequest) {
    return this.social.markAllNotificationsRead(req.auth!.user.uid);
  }

  @Post(":id/read")
  @HttpCode(HttpStatus.OK)
  markRead(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const validId = parseInput(UuidParamSchema, id);
    return this.social.markNotificationRead(req.auth!.user.uid, validId);
  }
}

@Controller("me/settings")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class SettingsController {
  constructor(private readonly social: SocialService) {}

  @Get()
  get(@Req() req: AuthenticatedRequest) {
    return this.social.getSettings(req.auth!.user.uid);
  }

  @Patch()
  update(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const dto = parseInput(UpdateSettingsRequestSchema, body);
    return this.social.updateSettings(req.auth!.user.uid, dto);
  }
}

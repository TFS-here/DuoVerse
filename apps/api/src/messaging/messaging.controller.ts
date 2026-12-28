import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Res,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import {
  CursorPaginationQuerySchema,
  MarkConversationReadRequestSchema,
  MessagesQuerySchema,
  OpenConversationRequestSchema,
  SendMessageRequestSchema,
  UpdateConversationPrefsRequestSchema,
  validateMessageBody,
} from "@duoverse/contracts";
import {
  AccountStatusGuard,
  type AuthenticatedRequest,
  AuthGuard,
  CsrfOriginGuard,
  EmailVerifiedGuard,
  RequireScope,
  ScopeRestrictionGuard,
} from "../auth/auth.guards";
import { ApiException } from "../common/api-exception";
import { MessagingService } from "./messaging.service";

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
 * M13.2 REST Messaging Controller (`/api/v1/conversations`).
 * All mutating routes require HttpOnly `dv_session`, allowed `Origin`, and HMAC-bound `X-CSRF-Token`.
 * Static route `GET unread-count` is declared strictly before parameterized `GET :id`.
 */
@Controller("conversations")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    const parsed = parseInput(CursorPaginationQuerySchema, query);
    return this.messaging.listConversations(req.auth!.user.uid, parsed.limit, parsed.cursor);
  }

  @Post()
  @UseGuards(EmailVerifiedGuard, ScopeRestrictionGuard)
  @RequireScope("chat")
  @HttpCode(HttpStatus.OK)
  open(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const dto = parseInput(OpenConversationRequestSchema, body);
    return this.messaging.openConversation(req.auth!.user.uid, dto.peerUid);
  }

  @Get("unread-count")
  unreadCount(@Req() req: AuthenticatedRequest) {
    return this.messaging.getUnreadCount(req.auth!.user.uid);
  }

  @Get(":id")
  getOne(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const conversationId = parseInput(UuidParamSchema, id);
    return this.messaging.getConversation(req.auth!.user.uid, conversationId);
  }

  @Get(":id/messages")
  listMessages(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    const conversationId = parseInput(UuidParamSchema, id);
    const parsed = parseInput(MessagesQuerySchema, query);
    return this.messaging.listMessages(req.auth!.user.uid, conversationId, parsed);
  }

  @Post(":id/messages")
  @UseGuards(EmailVerifiedGuard, ScopeRestrictionGuard)
  @RequireScope("chat")
  async sendMessage(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const conversationId = parseInput(UuidParamSchema, id);
    const parsed = SendMessageRequestSchema.safeParse(body);
    if (!parsed.success) {
      const rawBodyObj =
        typeof body === "object" && body !== null ? (body as { body?: unknown }) : undefined;
      const bodyOnlyError =
        parsed.error.issues.length === 1 && parsed.error.issues[0]?.path[0] === "body";
      if (bodyOnlyError && typeof rawBodyObj?.body === "string") {
        const check = validateMessageBody(rawBodyObj.body);
        if (!check.ok && check.reason !== "empty") {
          throw new ApiException({
            status: HttpStatus.BAD_REQUEST,
            code: "MESSAGE_TOO_LONG",
            message: check.message,
            fieldErrors: { body: check.message },
          });
        }
      }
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
    const result = await this.messaging.sendMessage(
      req.auth!.user.uid,
      conversationId,
      parsed.data,
    );
    res.status(result.idempotentReplay ? HttpStatus.OK : HttpStatus.CREATED);
    return result.message;
  }

  @Post(":id/read")
  @HttpCode(HttpStatus.OK)
  markRead(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const conversationId = parseInput(UuidParamSchema, id);
    const dto = parseInput(MarkConversationReadRequestSchema, body);
    return this.messaging.markRead(req.auth!.user.uid, conversationId, dto.lastReadMessageId);
  }

  @Patch(":id/preferences")
  updatePreferences(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const conversationId = parseInput(UuidParamSchema, id);
    const dto = parseInput(UpdateConversationPrefsRequestSchema, body);
    return this.messaging.updatePreferences(req.auth!.user.uid, conversationId, dto);
  }
}

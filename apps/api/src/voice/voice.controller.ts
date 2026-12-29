import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  AccountStatusGuard,
  AuthGuard,
  CsrfOriginGuard,
  EmailVerifiedGuard,
  Public,
  RequireMfa,
  RequireScope,
  Roles,
  RolesGuard,
  ScopeRestrictionGuard,
  type AuthenticatedRequest,
} from "../auth/auth.guards";
import { ApiException } from "../common/api-exception";
import type { RequestWithId } from "../common/request-id.middleware";
import { VoiceService } from "./voice.service";

interface RawBodyRequest extends RequestWithId {
  rawBody?: Buffer;
}

@Controller("api/v1")
export class VoiceController {
  constructor(private readonly voiceService: VoiceService) {}

  @Post("parties/:partyId/voice-token")
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard, EmailVerifiedGuard, ScopeRestrictionGuard)
  @RequireScope("voice")
  async mintVoiceToken(
    @Param("partyId") partyId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.voiceService.mintVoiceToken(req.auth!, partyId, req.requestId ?? "unknown");
  }

  /**
   * LiveKit Cloud webhook endpoint.
   * Exempt from session auth & CSRF Origin guards; strictly verified via HMAC-SHA256
   * signature over the raw request wire bytes (`req.rawBody`) and `Authorization` header.
   */
  @Post("voice/webhook")
  @Public()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(@Req() req: RawBodyRequest) {
    const rawBody = req.rawBody
      ? req.rawBody.toString("utf8")
      : typeof req.body === "string"
        ? req.body
        : JSON.stringify(req.body ?? {});
    const authHeader =
      typeof req.headers.authorization === "string" ? req.headers.authorization : undefined;
    return this.voiceService.handleWebhook(rawBody, authHeader, req.requestId ?? "unknown");
  }

  @Post("admin/voice-revocations/:eventId/replay")
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard, RolesGuard)
  @Roles("admin")
  @RequireMfa()
  async replayRevocation(
    @Param("eventId") eventId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    if (!eventId || eventId.length > 160) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "Invalid revocation eventId.",
      });
    }
    return this.voiceService.replayRevocation(req.auth!, eventId, req.requestId ?? "unknown");
  }
}

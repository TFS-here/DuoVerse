import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import {
  UpdatePasswordRequestSchema,
  ForgotPasswordRequestSchema,
  LoginRequestSchema,
  OnboardingNicknameRequestSchema,
  ReauthRequestSchema,
  RegisterRequestSchema,
  ResetPasswordRequestSchema,
  UpdateAvatarRequestSchema,
  UpdateProfileRequestSchema,
  VerifyTokenRequestSchema,
} from "@duoverse/contracts";
import { ApiException } from "../common/api-exception";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from "./auth.constants";
import {
  AccountStatusGuard,
  AllowSuspended,
  type AuthenticatedRequest,
  AuthGuard,
  CsrfOriginGuard,
  Public,
} from "./auth.guards";
import { AuthService, type RequestMeta } from "./auth.service";
import { createSignedAnonCsrfToken, deriveSessionBoundCsrfToken } from "./crypto.util";

function parseBody<T>(schema: z.ZodType<T>, raw: unknown): T {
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

function extractMeta(req: AuthenticatedRequest): RequestMeta {
  return {
    requestId: req.requestId ?? "unknown",
    ipAddress: req.ip ?? null,
    userAgent: req.header("user-agent") ?? null,
  };
}

@Controller("auth")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard)
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  private setSessionCookie(res: Response, token: string, expiresAt: Date): void {
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: this.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: expiresAt,
    });
  }

  private setCsrfCookie(res: Response, csrfToken: string): void {
    res.cookie(CSRF_COOKIE_NAME, csrfToken, {
      httpOnly: false, // Intentionally readable by frontend double-submit client
      secure: this.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    });
  }

  private clearSessionCookie(res: Response): void {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: this.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    });
    res.clearCookie(CSRF_COOKIE_NAME, {
      httpOnly: false,
      secure: this.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    });
  }

  @Get("csrf")
  @Public()
  getCsrf(@Req() req: AuthenticatedRequest, @Res({ passthrough: true }) res: Response) {
    const rawSession = req.cookies?.[SESSION_COOKIE_NAME];
    const csrfToken = rawSession
      ? deriveSessionBoundCsrfToken(this.env.SESSION_SECRET, rawSession)
      : createSignedAnonCsrfToken(this.env.SESSION_SECRET);
    this.setCsrfCookie(res, csrfToken);
    return { csrfToken };
  }

  @Post("register")
  @Public()
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const dto = parseBody(RegisterRequestSchema, body);
    const result = await this.authService.register(
      dto,
      extractMeta(req),
      req.cookies?.[SESSION_COOKIE_NAME],
    );
    this.setSessionCookie(res, result.sessionToken, result.expiresAt);
    const csrfToken = deriveSessionBoundCsrfToken(this.env.SESSION_SECRET, result.sessionToken);
    this.setCsrfCookie(res, csrfToken);
    return {
      user: result.user,
      emailVerificationSent: result.emailVerificationSent,
      csrfToken,
    };
  }

  @Post("login")
  @Public()
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const dto = parseBody(LoginRequestSchema, body);
    const result = await this.authService.login(
      dto,
      extractMeta(req),
      req.cookies?.[SESSION_COOKIE_NAME],
    );
    this.setSessionCookie(res, result.sessionToken, result.expiresAt);
    const csrfToken = deriveSessionBoundCsrfToken(this.env.SESSION_SECRET, result.sessionToken);
    this.setCsrfCookie(res, csrfToken);
    return { user: result.user, csrfToken };
  }

  @Post("logout")
  @AllowSuspended()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: AuthenticatedRequest, @Res({ passthrough: true }) res: Response) {
    if (req.auth) {
      await this.authService.logout(req.auth, extractMeta(req));
    }
    this.clearSessionCookie(res);
  }

  @Post("logout-all")
  @AllowSuspended()
  @HttpCode(HttpStatus.OK)
  async logoutAll(@Req() req: AuthenticatedRequest, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.logoutAll(req.auth!, extractMeta(req));
    this.clearSessionCookie(res);
    return result;
  }

  @Get("me")
  @AllowSuspended()
  getMe(@Req() req: AuthenticatedRequest) {
    return this.authService.getMe(req.auth!);
  }

  @Patch("me/profile")
  @HttpCode(HttpStatus.OK)
  updateProfile(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const dto = parseBody(UpdateProfileRequestSchema, body);
    return this.authService.updateProfile(req.auth!, dto, extractMeta(req));
  }

  @Patch("me/avatar")
  @HttpCode(HttpStatus.OK)
  updateAvatar(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const dto = parseBody(UpdateAvatarRequestSchema, body);
    return this.authService.updateAvatar(req.auth!, dto.avatar, extractMeta(req));
  }

  @Post("me/onboarding/nickname")
  @HttpCode(HttpStatus.OK)
  saveOnboardingNickname(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const dto = parseBody(OnboardingNicknameRequestSchema, body);
    return this.authService.saveOnboardingNickname(req.auth!, dto.nickname, extractMeta(req));
  }

  @Post("me/export")
  @HttpCode(HttpStatus.OK)
  exportMyData(@Req() req: AuthenticatedRequest) {
    return this.authService.exportMyData(req.auth!, extractMeta(req));
  }

  @Post("me/deletion")
  @HttpCode(HttpStatus.OK)
  scheduleDeletion(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const dto = parseBody(ReauthRequestSchema, body);
    return this.authService.scheduleAccountDeletion(
      req.auth!,
      dto.currentPassword,
      extractMeta(req),
    );
  }

  @Delete("me/deletion")
  @HttpCode(HttpStatus.OK)
  cancelDeletion(@Req() req: AuthenticatedRequest) {
    return this.authService.cancelAccountDeletion(req.auth!, extractMeta(req));
  }

  @Post("verify-email/resend")
  @HttpCode(HttpStatus.ACCEPTED)
  resendVerification(@Req() req: AuthenticatedRequest) {
    return this.authService.resendVerification(req.auth!, extractMeta(req));
  }

  @Post("verify-email/confirm")
  @Public()
  @HttpCode(HttpStatus.OK)
  confirmVerification(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const dto = parseBody(VerifyTokenRequestSchema, body);
    return this.authService.confirmVerification(dto.token, extractMeta(req));
  }

  @Post("password/forgot")
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  forgotPassword(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const dto = parseBody(ForgotPasswordRequestSchema, body);
    return this.authService.requestPasswordReset(dto.email, extractMeta(req));
  }

  @Post("password/reset")
  @Public()
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const dto = parseBody(ResetPasswordRequestSchema, body);
    const result = await this.authService.resetPassword(dto, extractMeta(req));
    this.clearSessionCookie(res);
    return result;
  }

  @Post("password/change")
  @HttpCode(HttpStatus.OK)
  changePassword(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const dto = parseBody(UpdatePasswordRequestSchema, body);
    return this.authService.changePassword(req.auth!, dto, extractMeta(req));
  }

  @Post("reauth")
  @HttpCode(HttpStatus.OK)
  reauth(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const dto = parseBody(ReauthRequestSchema, body);
    return this.authService.reauth(req.auth!, dto.currentPassword, extractMeta(req));
  }
}

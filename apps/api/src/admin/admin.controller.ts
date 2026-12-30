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
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { UidSchema } from "@duoverse/contracts";
import {
  AccountStatusGuard,
  type AuthenticatedRequest,
  AuthGuard,
  CsrfOriginGuard,
  RequireMfa,
  Roles,
  RolesGuard,
} from "../auth/auth.guards";
import { ApiException } from "../common/api-exception";
import { AdminService, type AdminReportStatus, type AdminRequestMeta } from "./admin.service";

const ReportStatusSchema = z.enum(["received", "under_review", "closed"]);
const UpdateReportSchema = z
  .object({
    status: ReportStatusSchema,
    moderatorNote: z.string().max(1000).nullable().optional(),
    assignedToUid: UidSchema.nullable().optional(),
  })
  .strict();

const RestrictionBodySchema = z
  .object({
    scope: z.enum(["chat", "voice", "chat_and_voice"]).nullable(),
    durationMinutes: z.number().int().min(5).max(60 * 24 * 365).nullable().optional(),
    reason: z.string().max(300).nullable().optional(),
  })
  .strict();

const SuspensionBodySchema = z
  .object({
    suspended: z.boolean(),
    durationHours: z.number().int().min(1).max(24 * 365).nullable().optional(),
    reason: z.string().max(300).nullable().optional(),
  })
  .strict();

const UuidParamSchema = z.string().uuid();

function parseBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiException({
      status: HttpStatus.BAD_REQUEST,
      code: "VALIDATION_ERROR",
      message: "Invalid admin request payload.",
    });
  }
  return parsed.data;
}

function extractMeta(req: AuthenticatedRequest): AdminRequestMeta {
  return {
    requestId: req.requestId ?? "unknown",
    ipAddress: req.ip ?? null,
    userAgent: req.header("user-agent") ?? null,
  };
}

/**
 * MFA-enforced Admin & Moderation API.
 * Remains blocked publicly at the Caddy edge (/api/v1/admin/* -> 404) during Closed Beta.
 */
@Controller("admin")
@UseGuards(CsrfOriginGuard, AuthGuard, AccountStatusGuard, RolesGuard)
@Roles("admin", "moderator")
@RequireMfa()
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get("overview")
  getOverview() {
    return this.adminService.getOverview();
  }

  @Get("reports")
  listReports(@Query("status") rawStatus?: string) {
    let status: AdminReportStatus | undefined;
    if (rawStatus) {
      const parsed = ReportStatusSchema.safeParse(rawStatus);
      if (!parsed.success) {
        throw new ApiException({
          status: HttpStatus.BAD_REQUEST,
          code: "VALIDATION_ERROR",
          message: "Invalid report status filter.",
        });
      }
      status = parsed.data;
    }
    return this.adminService.listReports(status);
  }

  @Patch("reports/:id")
  @HttpCode(HttpStatus.OK)
  updateReport(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    if (!UuidParamSchema.safeParse(id).success) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "Invalid report ID.",
      });
    }
    const dto = parseBody(UpdateReportSchema, body);
    return this.adminService.updateReport(req.auth!, id, dto, extractMeta(req));
  }

  @Post("users/:uid/restriction")
  @HttpCode(HttpStatus.OK)
  setUserRestriction(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsedUid = UidSchema.safeParse(uid);
    if (!parsedUid.success) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "Invalid player UID.",
      });
    }
    const dto = parseBody(RestrictionBodySchema, body);
    return this.adminService.setUserRestriction(
      req.auth!,
      parsedUid.data,
      dto,
      extractMeta(req),
    );
  }

  @Post("users/:uid/suspension")
  @Roles("admin")
  @RequireMfa()
  @HttpCode(HttpStatus.OK)
  setUserSuspension(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsedUid = UidSchema.safeParse(uid);
    if (!parsedUid.success) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "Invalid player UID.",
      });
    }
    const dto = parseBody(SuspensionBodySchema, body);
    return this.adminService.setUserSuspension(
      req.auth!,
      parsedUid.data,
      dto,
      extractMeta(req),
    );
  }

  @Get("voice-revocations")
  listVoiceRevocations(@Query("status") status?: string) {
    return this.adminService.listVoiceRevocations(status);
  }
}

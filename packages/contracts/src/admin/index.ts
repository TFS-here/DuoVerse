import { z } from "zod";
import {
  createCursorPageSchema,
  IsoDateTimeSchema,
  NonEmptyIdSchema,
  UidSchema,
} from "../common/index.ts";
import { ReportReasonSchema, ReportStatusSchema } from "../reports/index.ts";
import { UserRoleSchema } from "../users/index.ts";

export const AdminOverviewSchema = z.object({
  openReports: z.number().int().nonnegative(),
  pendingAppeals: z.number().int().nonnegative(),
  activeSuspensions: z.number().int().nonnegative(),
});

export const AdminReportSummarySchema = z.object({
  id: NonEmptyIdSchema,
  reporterUid: UidSchema,
  targetUid: UidSchema,
  reason: ReportReasonSchema,
  status: ReportStatusSchema,
  createdAtIso: IsoDateTimeSchema,
});

export const AdminReportDetailSchema = AdminReportSummarySchema.extend({
  note: z.string(),
  moderatorNote: z.string().nullable(),
  assignedToUid: UidSchema.nullable(),
  updatedAtIso: IsoDateTimeSchema,
});

export const ReportDecisionRequestSchema = z
  .object({
    status: z.enum(["under_review", "closed"]),
    moderatorNote: z.string().trim().min(3).max(1000),
  })
  .strict();

export const AppealDecisionRequestSchema = z
  .object({
    decision: z.enum(["approved", "denied"]),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();

export const AdminUserActionRequestSchema = z
  .object({
    action: z.enum(["restrict_chat_voice", "suspend", "unsuspend", "permanent_ban"]),
    reason: z.string().trim().min(3).max(500),
    durationHours: z.number().int().positive().max(8760).optional(),
  })
  .strict();

export const CreateAnnouncementRequestSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    body: z.string().trim().min(3).max(1000),
  })
  .strict();

export const AuditLogEntrySchema = z.object({
  id: NonEmptyIdSchema,
  actorUid: UidSchema,
  actorRole: UserRoleSchema,
  action: z.string().min(1),
  targetType: z.string().min(1),
  targetId: NonEmptyIdSchema,
  reason: z.string(),
  createdAtIso: IsoDateTimeSchema,
});

export const AdminReportsPageSchema = createCursorPageSchema(AdminReportSummarySchema);
export const AuditLogPageSchema = createCursorPageSchema(AuditLogEntrySchema);

export type AdminOverviewDTO = z.infer<typeof AdminOverviewSchema>;
export type AdminReportDetailDTO = z.infer<typeof AdminReportDetailSchema>;
export type AuditLogEntryDTO = z.infer<typeof AuditLogEntrySchema>;

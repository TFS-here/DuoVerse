import { z } from "zod";
import {
  createCursorPageSchema,
  IsoDateTimeSchema,
  NonEmptyIdSchema,
  UidSchema,
} from "../common/index.ts";

export const ReportReasonSchema = z.enum([
  "harassment",
  "offensive_name",
  "cheating",
  "spam",
  "other",
]);

export const ReportStatusSchema = z.enum(["received", "under_review", "closed"]);

export const CreateReportRequestSchema = z
  .object({
    targetUid: UidSchema,
    reason: ReportReasonSchema,
    note: z.string().trim().max(500).default(""),
    alsoBlock: z.boolean().default(false),
  })
  .strict();

/** Reporter-scoped view — never exposes moderator notes or target sanctions. */
export const MyReportSchema = z.object({
  id: NonEmptyIdSchema,
  targetUid: UidSchema,
  reason: ReportReasonSchema,
  status: ReportStatusSchema,
  createdAtIso: IsoDateTimeSchema,
});

export const MyReportsPageSchema = createCursorPageSchema(MyReportSchema);

export type ReportReason = z.infer<typeof ReportReasonSchema>;
export type ReportStatus = z.infer<typeof ReportStatusSchema>;
export type MyReportDTO = z.infer<typeof MyReportSchema>;

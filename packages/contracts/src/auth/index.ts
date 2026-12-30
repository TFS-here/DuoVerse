import { z } from "zod";
import { IsoDateTimeSchema, UtcDateSchema } from "../common/index.ts";
import { CurrentPlayerSchema } from "../profiles/index.ts";
import { AccountDeletionSchema } from "../settings/index.ts";

export const EmailSchema = z.string().trim().min(1).email().max(254);

export const LoginRequestSchema = z
  .object({
    email: EmailSchema,
    password: z.string().min(1).max(256),
  })
  .strict();

export const RegisterRequestSchema = z
  .object({
    email: EmailSchema,
    password: z.string().min(8).max(256),
    birthDate: UtcDateSchema,
    acceptedTerms: z.literal(true),
  })
  .strict();

export const ForgotPasswordRequestSchema = z.object({ email: EmailSchema }).strict();

export const ResetPasswordRequestSchema = z
  .object({
    token: z.string().min(16).max(256),
    newPassword: z.string().min(8).max(256),
  })
  .strict();

export const UpdatePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(256),
    newPassword: z.string().min(8).max(256),
  })
  .strict();

export const VerifyTokenRequestSchema = z
  .object({
    token: z.string().min(16).max(256),
  })
  .strict();

export const ReauthRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(256),
  })
  .strict();

export const CsrfResponseSchema = z.object({
  csrfToken: z.string().min(16),
});

export const AuthSessionResponseSchema = z.object({
  user: CurrentPlayerSchema,
  deletion: AccountDeletionSchema.optional(),
});

export const ReauthResponseSchema = z.object({
  reauthValidUntil: IsoDateTimeSchema,
});

export type LoginRequestDTO = z.infer<typeof LoginRequestSchema>;
export type RegisterRequestDTO = z.infer<typeof RegisterRequestSchema>;
export type ResetPasswordRequestDTO = z.infer<typeof ResetPasswordRequestSchema>;
export type UpdatePasswordRequestDTO = z.infer<typeof UpdatePasswordRequestSchema>;
export type AuthSessionResponseDTO = z.infer<typeof AuthSessionResponseSchema>;

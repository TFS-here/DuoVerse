import { z } from "zod";
import {
  containsPlaceholderBlockedTerm,
  countGraphemes,
  countRawGraphemes,
} from "@/lib/utils/unicode-text";

export const MINIMUM_AGE_YEARS = 13;

export function isAtLeastMinimumAge(birthDateIso: string, today = new Date()): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDateIso);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dob = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(dob.getTime()) ||
    dob.getUTCFullYear() !== year ||
    dob.getUTCMonth() !== month - 1 ||
    dob.getUTCDate() !== day
  ) {
    return false;
  }
  if (dob.getTime() > today.getTime()) return false;

  let age = today.getUTCFullYear() - year;
  const monthDiff = today.getUTCMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && today.getUTCDate() < day)) {
    age -= 1;
  }
  return age >= MINIMUM_AGE_YEARS;
}

export const emailSchema = z
  .string()
  .trim()
  .min(1, "Enter your email address.")
  .email("Enter a valid email address.");

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password."),
});

export const registerSchema = z.object({
  email: emailSchema,
  password: z.string().min(8, "Use at least 8 characters."),
  birthDate: z
    .string()
    .min(1, "Enter your birth date.")
    .refine((val) => /^\d{4}-\d{2}-\d{2}$/.test(val), "Enter a valid birth date.")
    .refine((val) => {
      const dob = new Date(`${val}T00:00:00Z`);
      return !Number.isNaN(dob.getTime()) && dob.getTime() <= Date.now();
    }, "Enter a valid birth date in the past."),
  acceptedTerms: z.literal(true, {
    message: "Agree to the placeholder Terms, Privacy Policy, and Guidelines to continue.",
  }),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z
  .object({
    password: z.string().min(8, "Use at least 8 characters."),
    confirmPassword: z.string().min(1, "Confirm your new password."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export const changeEmailSchema = z.object({
  email: emailSchema,
});

export const nicknameSchema = z
  .string()
  .trim()
  .refine((val) => countGraphemes(val) >= 3, "Use at least 3 characters.")
  .refine((val) => countGraphemes(val) <= 20, "Keep your nickname to 20 characters or fewer.")
  .refine(
    (val) => !containsPlaceholderBlockedTerm(val),
    "That nickname isn’t allowed. Choose another.",
  );

export const bioSchema = z
  .string()
  .refine((val) => countRawGraphemes(val) <= 160, "Keep your bio to 160 characters or fewer.");

export const editProfileSchema = z.object({
  nickname: nicknameSchema,
  bio: bioSchema,
  coverId: z.string().min(1, "Choose a cover."),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type EditProfileInput = z.infer<typeof editProfileSchema>;

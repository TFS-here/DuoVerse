import { z } from "zod";

/**
 * Validated server-side environment configuration for @duoverse/api.
 * Never expose any of these variables through NEXT_PUBLIC_*.
 */
export const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().min(1).default("0.0.0.0"),

  // Core data plane
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required.")
    .refine(
      (val) => val.startsWith("postgresql://") || val.startsWith("postgres://"),
      "DATABASE_URL must be a PostgreSQL connection string.",
    ),
  REDIS_URL: z
    .string()
    .min(1, "REDIS_URL is required.")
    .refine(
      (val) => val.startsWith("redis://") || val.startsWith("rediss://"),
      "REDIS_URL must be a Redis connection string.",
    ),

  // Session & CORS (auth logic deferred to M10)
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters."),
  ALLOWED_ORIGINS: z
    .string()
    .default("http://localhost:3000")
    .transform((raw) =>
      raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),

  // LiveKit voice placeholders (not connected in M9)
  LIVEKIT_URL: z.string().default(""),
  LIVEKIT_API_KEY: z.string().default(""),
  LIVEKIT_API_SECRET: z.string().default(""),

  // Email provider placeholders (not connected in M9)
  EMAIL_PROVIDER: z.enum(["console", "resend", "smtp", "ses"]).default("console"),
  EMAIL_API_KEY: z.string().default(""),
  EMAIL_FROM: z.string().default("DuoVerse <noreply@example.com>"),

  // Private object storage placeholders for future account exports (not connected in M9)
  STORAGE_ENDPOINT: z.string().default(""),
  STORAGE_BUCKET: z.string().default(""),
  STORAGE_ACCESS_KEY: z.string().default(""),
  STORAGE_SECRET_KEY: z.string().default(""),
  STORAGE_REGION: z.string().default("auto"),
}).superRefine((env, ctx) => {
  if (env.NODE_ENV === "production" && env.EMAIL_PROVIDER === "console") {
    ctx.addIssue({
      code: "custom",
      path: ["EMAIL_PROVIDER"],
      message: "Console email sender is restricted to development/test; configure resend, smtp, or ses in production.",
    });
  }
});

export type AppEnv = z.infer<typeof EnvSchema>;

export function validateEnv(raw: Record<string, string | undefined>): AppEnv {
  const parsed = EnvSchema.safeParse(raw);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    // Log only variable names & validation errors — never print raw secret values.
    throw new Error(`Invalid server environment configuration:\n - ${keys.join("\n - ")}`);
  }
  return parsed.data;
}

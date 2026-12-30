import { Inject, Injectable } from "@nestjs/common";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import type { EmailSender } from "./auth.types";

const RESEND_API_ENDPOINT = "https://api.resend.com/emails";
const REQUEST_TIMEOUT_MS = 10_000;
const PLACEHOLDER_API_KEY = "unused-staging";

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Production transactional email adapter powered by Resend's HTTPS API.
 * Uses Node 22 native fetch (zero extra runtime dependencies).
 *
 * Security invariants:
 *  - Never logs EMAIL_API_KEY, raw tokens, verification/reset links, or recipient addresses.
 *  - Rejects empty or placeholder ("unused-staging") API keys before making any network call.
 *  - Builds links strictly from the configured primary ALLOWED_ORIGINS entry.
 */
@Injectable()
export class ResendEmailSenderService implements EmailSender {
  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    private readonly logger: StructuredLoggerService,
  ) {}

  private resolveAppOrigin(): string {
    const primary = this.env.ALLOWED_ORIGINS[0]?.trim().replace(/\/+$/, "");
    if (!primary) {
      throw new Error("ALLOWED_ORIGINS must include a primary origin for email links.");
    }
    return primary;
  }

  private assertConfiguredApiKey(): string {
    const apiKey = this.env.EMAIL_API_KEY.trim();
    if (!apiKey || apiKey === PLACEHOLDER_API_KEY) {
      throw new Error("Resend email API key is not configured.");
    }
    return apiKey;
  }

  private async sendEmail(input: {
    kind: "email_verification" | "password_reset";
    toEmail: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<void> {
    const apiKey = this.assertConfiguredApiKey();
    const res = await fetch(RESEND_API_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: this.env.EMAIL_FROM,
        to: [input.toEmail],
        subject: input.subject,
        text: input.text,
        html: input.html,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      this.logger.warn("auth_email_send_failed", {
        provider: "resend",
        kind: input.kind,
        statusCode: res.status,
      });
      throw new Error(`Email delivery failed (HTTP ${res.status}).`);
    }

    const payload = (await res.json().catch(() => null)) as { id?: string } | null;
    this.logger.info("auth_email_sent", {
      provider: "resend",
      kind: input.kind,
      ...(typeof payload?.id === "string" ? { messageId: payload.id } : {}),
    });
  }

  async sendVerificationEmail(toEmail: string, token: string): Promise<void> {
    const verifyUrl = `${this.resolveAppOrigin()}/verify-email/${encodeURIComponent(token)}`;
    const safeUrl = escapeHtml(verifyUrl);
    await this.sendEmail({
      kind: "email_verification",
      toEmail,
      subject: "Verify your DuoVerse email",
      text: [
        "Welcome to DuoVerse!",
        "",
        "Verify your email address to unlock messaging, friend requests, and party voice:",
        verifyUrl,
        "",
        "This link expires in 24 hours. If you did not create a DuoVerse account, you can safely ignore this email.",
      ].join("\n"),
      html: [
        "<div style=\"font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1b1530\">",
        "<h1 style=\"font-size:20px;margin:0 0 12px\">Welcome to DuoVerse</h1>",
        "<p style=\"font-size:15px;line-height:1.5;margin:0 0 20px\">Verify your email address to unlock messaging, friend requests, and party voice.</p>",
        `<p style="margin:0 0 20px"><a href="${safeUrl}" style="display:inline-block;background:#7c5cff;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">Verify email</a></p>`,
        `<p style="font-size:13px;line-height:1.5;color:#5c5373;word-break:break-all">Or copy this link: ${safeUrl}</p>`,
        "<p style=\"font-size:12px;color:#6f6785;margin-top:24px\">This link expires in 24 hours. If you did not sign up for DuoVerse, you can ignore this email.</p>",
        "</div>",
      ].join(""),
    });
  }

  async sendPasswordResetEmail(toEmail: string, token: string): Promise<void> {
    const resetUrl = `${this.resolveAppOrigin()}/reset-password/${encodeURIComponent(token)}`;
    const safeUrl = escapeHtml(resetUrl);
    await this.sendEmail({
      kind: "password_reset",
      toEmail,
      subject: "Reset your DuoVerse password",
      text: [
        "We received a request to reset your DuoVerse password.",
        "",
        "Use this link within 30 minutes to choose a new password:",
        resetUrl,
        "",
        "Resetting your password signs out all active sessions. If you did not request this, you can safely ignore this email.",
      ].join("\n"),
      html: [
        "<div style=\"font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1b1530\">",
        "<h1 style=\"font-size:20px;margin:0 0 12px\">Reset your password</h1>",
        "<p style=\"font-size:15px;line-height:1.5;margin:0 0 20px\">Use the button below within 30 minutes to set a new DuoVerse password. Resetting signs out all active sessions.</p>",
        `<p style="margin:0 0 20px"><a href="${safeUrl}" style="display:inline-block;background:#7c5cff;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">Reset password</a></p>`,
        `<p style="font-size:13px;line-height:1.5;color:#5c5373;word-break:break-all">Or copy this link: ${safeUrl}</p>`,
        "<p style=\"font-size:12px;color:#6f6785;margin-top:24px\">If you did not request a password reset, you can safely ignore this email.</p>",
        "</div>",
      ].join(""),
    });
  }
}

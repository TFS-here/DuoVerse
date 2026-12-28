import { HttpStatus } from "@nestjs/common";
import { isMinorUtc } from "../auth/crypto.util";
import { ApiException } from "../common/api-exception";
import type { PrivacySettingsRecord } from "./social.types";

/**
 * M13.1 Minor Privacy Policy & Default Initialization (Authoritative M13 Section 3 & Decision 7).
 *
 * Server derives minor eligibility strictly from `birthDate` (UTC).
 * NEVER attaches `birthDate`, numeric age, or `isMinor` to returned DTOs or records.
 */

export function buildInitialPrivacySettings(
  userUid: string,
  birthDate: Date | string,
  now = new Date(),
): PrivacySettingsRecord {
  const minor = isMinorUtc(birthDate, now);
  return {
    userUid,
    findableByNickname: !minor,
    friendRequestPolicy: minor ? "no_one" : "everyone",
    showOnlineStatus: !minor,
    readReceipts: !minor,
    notifyRequests: true,
    notifyInvites: true,
    notifyMessages: true,
    notifyAnnouncements: true,
  };
}

/**
 * Applies mandatory R1 server-side caps for ages 13–17 while leaving
 * `showOnlineStatus` and `readReceipts` user-toggleable (conservative initial defaults).
 */
export function resolveEffectivePrivacy(
  settings: PrivacySettingsRecord,
  birthDate: Date | string,
  now = new Date(),
): PrivacySettingsRecord {
  if (!isMinorUtc(birthDate, now)) {
    return { ...settings };
  }
  return {
    ...settings,
    findableByNickname: false,
    friendRequestPolicy: "no_one",
  };
}

/**
 * Rejects attempts by accounts aged 13–17 to relax server-capped privacy settings
 * with `403 PRIVACY_POLICY_RESTRICTED` (distinct from RBAC `FORBIDDEN_ROLE`).
 */
export function assertMinorPrivacyUpdateAllowed(
  patch: Partial<Omit<PrivacySettingsRecord, "userUid">>,
  birthDate: Date | string,
  now = new Date(),
): void {
  if (!isMinorUtc(birthDate, now)) return;
  if (patch.findableByNickname === true || patch.friendRequestPolicy === "everyone") {
    throw new ApiException({
      status: HttpStatus.FORBIDDEN,
      code: "PRIVACY_POLICY_RESTRICTED",
      message: "This privacy setting cannot be relaxed for accounts under 18.",
    });
  }
}

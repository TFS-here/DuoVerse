import type { AvatarConfig } from "@/types";

const MOCK_LATENCY_MS = 450;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type MockSaveResult<T> =
  | { status: "ok"; data: T }
  | { status: "error"; message: string };

/** Mock onboarding nickname save — no database persistence. */
export async function mockSaveOnboardingNickname(
  nickname: string,
  simulateError = false,
): Promise<MockSaveResult<{ nickname: string }>> {
  await sleep(MOCK_LATENCY_MS);
  if (simulateError) {
    return {
      status: "error",
      message: "Couldn’t save your nickname in mock preview. Please try again.",
    };
  }
  return { status: "ok", data: { nickname: nickname.trim() } };
}

/** Mock profile edit save — no database persistence. */
export async function mockSaveProfile(
  patch: { nickname: string; bio: string; coverId: string },
  simulateError = false,
): Promise<MockSaveResult<{ nickname: string; bio: string; coverId: string }>> {
  await sleep(MOCK_LATENCY_MS);
  if (simulateError) {
    return {
      status: "error",
      message: "Couldn’t save your profile changes. Your edits were kept — try again.",
    };
  }
  return {
    status: "ok",
    data: {
      nickname: patch.nickname.trim(),
      bio: patch.bio.trim(),
      coverId: patch.coverId,
    },
  };
}

/** Mock avatar save — no database persistence. */
export async function mockSaveAvatar(
  avatar: AvatarConfig,
  simulateError = false,
): Promise<MockSaveResult<{ avatar: AvatarConfig }>> {
  await sleep(MOCK_LATENCY_MS);
  if (simulateError) {
    return {
      status: "error",
      message: "Couldn’t save your avatar. Your choices are still selected — try again.",
    };
  }
  return { status: "ok", data: { avatar: { ...avatar } } };
}

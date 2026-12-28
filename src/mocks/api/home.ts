import type { HomePreviewMode } from "@/stores/use-dev-mock-store";
import type { HomeDashboardPayload } from "@/types";
import {
  MOCK_BANGLA_NAME_OVERRIDES,
  MOCK_FRIENDS_RETURNING,
  MOCK_ME_NEW,
  MOCK_ME_RETURNING,
  MOCK_QUESTS_NEW,
  MOCK_QUESTS_RETURNING,
  MOCK_RECENT_GAMES_RETURNING,
} from "@/mocks/fixtures/home";
import { INITIAL_NOTIFICATIONS } from "@/mocks/fixtures/social";

/**
 * Mock Home Dashboard fetcher for Milestone 1.
 * Explicitly returns `dataSource: "mock"` so UI components can distinguish mock fixtures
 * from future NestJS HTTP responses.
 */
export async function fetchMockHomeDashboard(options: {
  mode: HomePreviewMode;
  showBanglaSample: boolean;
}): Promise<HomeDashboardPayload> {
  if (options.mode === "loading") {
    // Hold skeleton state cleanly while developer previews loading mode.
    await new Promise(() => {});
  }

  // Slight delay only if needed — keep instant on initial load to avoid flicker during verification.
  const isNew = options.mode === "new";
  const applyLocale = (uid: string, fallback: string): string => {
    if (!options.showBanglaSample) return fallback;
    if (uid === MOCK_ME_RETURNING.uid) return MOCK_BANGLA_NAME_OVERRIDES.tasnim;
    const match = MOCK_FRIENDS_RETURNING.find((f) => f.uid === uid);
    if (match?.nickname === "Nusrat") return MOCK_BANGLA_NAME_OVERRIDES.nusrat;
    if (match?.nickname === "Rafi") return MOCK_BANGLA_NAME_OVERRIDES.rafi;
    if (match?.nickname === "Sadia") return MOCK_BANGLA_NAME_OVERRIDES.sadia;
    if (match?.nickname === "Mahin") return MOCK_BANGLA_NAME_OVERRIDES.mahin;
    if (match?.nickname === "Arif") return MOCK_BANGLA_NAME_OVERRIDES.arif;
    return fallback;
  };

  const baseMe = isNew ? MOCK_ME_NEW : MOCK_ME_RETURNING;
  const friends = isNew
    ? []
    : MOCK_FRIENDS_RETURNING.map((friend) => ({
        ...friend,
        nickname: applyLocale(friend.uid, friend.nickname),
      }));

  const notifications = isNew
    ? []
    : INITIAL_NOTIFICATIONS.map((item) => ({
        ...item,
        title:
          options.showBanglaSample && item.type === "message"
            ? `${MOCK_BANGLA_NAME_OVERRIDES.nusrat} একটি মেসেজ পাঠিয়েছেন`
            : options.showBanglaSample && item.type === "friend_request"
              ? `${MOCK_BANGLA_NAME_OVERRIDES.kamal} থেকে ফ্রেন্ড রিকোয়েস্ট`
              : item.title,
      }));

  return {
    me: {
      ...baseMe,
      nickname: applyLocale(baseMe.uid, baseMe.nickname),
    },
    friends,
    quests: isNew ? MOCK_QUESTS_NEW : MOCK_QUESTS_RETURNING,
    recentGames: isNew ? [] : MOCK_RECENT_GAMES_RETURNING,
    featuredGameId: "memory-match",
    pendingFriendRequestCount: isNew ? 0 : 1,
    unreadMessageCount: isNew ? 0 : 2,
    notifications,
    dataSource: "mock",
  };
}

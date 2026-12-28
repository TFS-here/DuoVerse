/**
 * Canonical Release 1 sitemap routes.
 * Items marked [1.1] (Shop, Wallet, Inventory) and [later] are intentionally excluded.
 */

export const ROUTES = {
  // Public
  landing: "/",
  login: "/login",
  register: "/register",
  forgotPassword: "/forgot-password",
  resetPassword: (token: string) => `/reset-password/${token}`,
  verifyEmail: "/verify-email",
  verifyEmailToken: (token: string) => `/verify-email/${token}`,
  joinInvite: (code: string) => `/join/${code}`,
  terms: "/terms",
  privacy: "/privacy",
  guidelines: "/guidelines",

  // Onboarding
  welcomeNickname: "/welcome/nickname",
  welcomeAvatar: "/welcome/avatar",
  welcomeFriends: "/welcome/friends",

  // Player app
  home: "/home",
  quests: "/quests",
  play: "/play",
  gameDetail: (gameId: string) => `/play/${gameId}`,
  room: (code: string) => `/room/${code}`,
  friends: "/friends",
  friendsRequests: "/friends/requests",
  friendsFind: "/friends/find",
  friendsDuo: "/friends/duo",
  playerProfile: (uid: string) => `/players/${uid}`,
  messages: "/messages",
  conversation: (conversationId: string) => `/messages/${conversationId}`,
  ranks: "/ranks",
  notifications: "/notifications",
  me: "/me",
  meAvatar: "/me/avatar",
  meHistory: "/me/history",

  // Settings
  settings: "/settings/account",
  settingsAccount: "/settings/account",
  settingsPrivacy: "/settings/privacy",
  settingsAudio: "/settings/audio",
  settingsNotifications: "/settings/notifications",
  settingsAccessibility: "/settings/accessibility",
  settingsBlocked: "/settings/blocked",
  settingsReports: "/settings/reports",

  // Status
  suspended: "/suspended",
  maintenance: "/maintenance",

  // Admin (separate shell)
  admin: "/admin",
  adminReports: "/admin/reports",
  adminReportDetail: (id: string) => `/admin/reports/${id}`,
  adminAppeals: "/admin/appeals",
  adminUsers: "/admin/users",
  adminUserDetail: (uid: string) => `/admin/users/${uid}`,
  adminAnnouncements: "/admin/announcements",
  adminAuditLog: "/admin/audit-log",
} as const;

export type NavIconKey = "home" | "play" | "friends" | "chat" | "ranks" | "settings" | "me";

export interface NavItemConfig {
  key: NavIconKey;
  label: string;
  mobileLabel?: string;
  href: string;
}

export const DESKTOP_PRIMARY_NAV: readonly NavItemConfig[] = [
  { key: "home", label: "Home", href: ROUTES.home },
  { key: "play", label: "Play", href: ROUTES.play },
  { key: "friends", label: "Friends", href: ROUTES.friends },
  { key: "chat", label: "Messages", mobileLabel: "Chats", href: ROUTES.messages },
  { key: "ranks", label: "Ranks", href: ROUTES.ranks },
];

export const DESKTOP_SECONDARY_NAV: readonly NavItemConfig[] = [
  { key: "settings", label: "Settings", href: ROUTES.settingsAccount },
  { key: "me", label: "Me", href: ROUTES.me },
];

export const MOBILE_TAB_NAV: readonly NavItemConfig[] = [
  { key: "home", label: "Home", href: ROUTES.home },
  { key: "play", label: "Play", href: ROUTES.play },
  { key: "friends", label: "Friends", href: ROUTES.friends },
  { key: "chat", label: "Chats", href: ROUTES.messages },
  { key: "me", label: "Me", href: ROUTES.me },
];

/** Hide the right-hand Friends panel on pages that already show friend/message lists. */
export const ROUTES_WITHOUT_FRIENDS_PANEL = [ROUTES.friends, ROUTES.messages];

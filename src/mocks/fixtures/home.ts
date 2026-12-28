import { AVATAR_PRESET_PALETTES } from "@/lib/constants/artwork-palettes";
import type {
  CurrentPlayer,
  FriendSummary,
  NotificationItem,
  PartyMember,
  PlayerCard,
  QuestItem,
  RecentGameItem,
  RoomInviteBannerItem,
} from "@/types";

export const MOCK_PLAYERS: Record<
  "tasnim" | "nusrat" | "rafi" | "sadia" | "mahin" | "arif" | "kamal",
  PlayerCard
> = {
  tasnim: {
    uid: "DV-7K3M-9QPX",
    nickname: "Tasnim",
    avatar: AVATAR_PRESET_PALETTES.tasnim,
    level: 12,
    presence: "in_voice",
  },
  nusrat: {
    uid: "DV-3N7P-4KWA",
    nickname: "Nusrat",
    avatar: AVATAR_PRESET_PALETTES.nusrat,
    level: 14,
    presence: "in_voice",
  },
  rafi: {
    uid: "DV-8R2C-5JYM",
    nickname: "Rafi",
    avatar: AVATAR_PRESET_PALETTES.rafi,
    level: 9,
    presence: "online",
  },
  sadia: {
    uid: "DV-6S5D-2BTH",
    nickname: "Sadia",
    avatar: AVATAR_PRESET_PALETTES.sadia,
    level: 11,
    presence: "online",
  },
  mahin: {
    uid: "DV-9M4F-7GVP",
    nickname: "Mahin",
    avatar: AVATAR_PRESET_PALETTES.mahin,
    level: 15,
    presence: "in_match",
  },
  arif: {
    uid: "DV-5A9Z-3QLE",
    nickname: "Arif",
    avatar: AVATAR_PRESET_PALETTES.arif,
    level: 7,
    presence: "offline",
  },
  // Separate fixture for incoming friend request (fixes overlap in HTML prototype).
  kamal: {
    uid: "DV-4HXD-2MRT",
    nickname: "Kamal R.",
    avatar: AVATAR_PRESET_PALETTES.kamal,
    level: 6,
    presence: "online",
  },
};

export const MOCK_ME_RETURNING: CurrentPlayer = {
  ...MOCK_PLAYERS.tasnim,
  xp: 640, // With level × 100 rule => 640 / 1200 XP
  emailVerified: true,
  onboardingComplete: true,
  suspended: false,
  restriction: null,
};

export const MOCK_ME_NEW: CurrentPlayer = {
  ...MOCK_PLAYERS.tasnim,
  level: 1,
  xp: 0, // 0 / 100 XP
  emailVerified: true,
  onboardingComplete: true,
  suspended: false,
  restriction: null,
};

export const MOCK_FRIENDS_RETURNING: FriendSummary[] = [
  {
    ...MOCK_PLAYERS.nusrat,
    note: "In your party",
    isDuo: true,
    duoStreakDays: 6,
    relationship: "duo",
  },
  {
    ...MOCK_PLAYERS.rafi,
    note: "Online",
    relationship: "friend",
  },
  {
    ...MOCK_PLAYERS.sadia,
    note: "Online",
    relationship: "friend",
  },
  {
    ...MOCK_PLAYERS.mahin,
    note: "Playing Four in a Row",
    relationship: "friend",
  },
  {
    ...MOCK_PLAYERS.arif,
    note: "Offline",
    relationship: "friend",
  },
];

export const MOCK_QUESTS_RETURNING: QuestItem[] = [
  {
    id: "q-play-2",
    icon: "play",
    title: "Play 2 matches",
    xpReward: 40,
    progress: 1,
    target: 2,
  },
  {
    id: "q-win-1",
    icon: "ranks",
    title: "Win 1 match",
    xpReward: 30,
    progress: 1,
    target: 1,
  },
  {
    id: "q-play-friend",
    icon: "friends",
    title: "Play a friend",
    xpReward: 30,
    progress: 0,
    target: 1,
  },
];

export const MOCK_QUESTS_NEW: QuestItem[] = MOCK_QUESTS_RETURNING.map((quest) => ({
  ...quest,
  progress: 0,
}));

export const MOCK_RECENT_GAMES_RETURNING: RecentGameItem[] = [
  { gameId: "four-in-a-row", recencyLabel: "Today" },
  { gameId: "tic-tac-toe", recencyLabel: "Yesterday" },
];

export const MOCK_NOTIFICATIONS_RETURNING: NotificationItem[] = [
  {
    id: "notif-fr-kamal",
    type: "friend_request",
    title: `Friend request from ${MOCK_PLAYERS.kamal.nickname}`,
    subtitle: MOCK_PLAYERS.kamal.uid,
    timestampLabel: "5m ago",
    read: false,
    actor: MOCK_PLAYERS.kamal,
    requestId: "req-kamal-1",
  },
  {
    id: "notif-msg-nusrat",
    type: "message",
    title: "Nusrat sent you a message",
    subtitle: "12 minutes ago",
    timestampLabel: "12m ago",
    read: false,
    actor: MOCK_PLAYERS.nusrat,
  },
];

export const MOCK_PARTY_MEMBERS_RETURNING: PartyMember[] = [
  {
    player: MOCK_PLAYERS.tasnim,
    muted: false,
    deafened: false,
    speaking: true,
  },
  {
    player: MOCK_PLAYERS.nusrat,
    muted: false,
    deafened: false,
    speaking: false,
  },
];

export const MOCK_INCOMING_INVITE: Omit<RoomInviteBannerItem, "expiresAt"> = {
  id: "invite-rafi-preview",
  inviter: MOCK_PLAYERS.rafi,
  gameId: "tic-tac-toe",
  gameName: "Tic Tac Toe",
  roomCode: "K7QM4X",
};

/** Mixed Bangla + English labels toggled by the dev-only preview switcher to verify Unicode fallback. */
export const MOCK_BANGLA_NAME_OVERRIDES = {
  tasnim: "তাসনিম Tasnim",
  nusrat: "নুসরাত Nusrat",
  rafi: "রাফি Rafi",
  sadia: "সাদিয়া Sadia",
  mahin: "মাহিন Mahin",
  arif: "আরিফ Arif",
  kamal: "কামাল R.",
} as const;

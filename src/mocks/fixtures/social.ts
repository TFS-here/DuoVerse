import { AVATAR_PRESET_PALETTES } from "@/lib/constants/artwork-palettes";
import { MOCK_PLAYERS } from "@/mocks/fixtures/home";
import type { MockGameStats } from "@/stores/use-mock-account-store";
import type { NotificationItem, PlayerCard, Relationship, UID } from "@/types";

export interface SocialDirectoryProfile extends PlayerCard {
  note: string;
  bio: string;
  stats: MockGameStats[];
  /** Indicates this player already has a Duo partner (blocks new Duo requests). */
  hasOtherDuo?: boolean;
  /** Simulates "they blocked you" — UI must show only "Player not found". */
  blockedMe?: boolean;
}

export const MOCK_SOCIAL_DIRECTORY: Record<UID, SocialDirectoryProfile> = {
  [MOCK_PLAYERS.nusrat.uid]: {
    ...MOCK_PLAYERS.nusrat,
    note: "In your party",
    bio: "Weekend strategist. Always ready for Memory Match.",
    stats: [
      { gameId: "tic-tac-toe", wins: 19, draws: 4, losses: 8 },
      { gameId: "four-in-a-row", wins: 12, draws: 1, losses: 5 },
      { gameId: "memory-match", wins: 14, draws: 0, losses: 6 },
    ],
  },
  [MOCK_PLAYERS.rafi.uid]: {
    ...MOCK_PLAYERS.rafi,
    note: "Online",
    bio: "Quick 1-minute Tic Tac Toe duels while on break.",
    stats: [
      { gameId: "tic-tac-toe", wins: 11, draws: 6, losses: 9 },
      { gameId: "four-in-a-row", wins: 6, draws: 0, losses: 8 },
    ],
  },
  [MOCK_PLAYERS.sadia.uid]: {
    ...MOCK_PLAYERS.sadia,
    note: "Online",
    bio: "Four in a Row enjoyer. No rematches refused.",
    stats: [
      { gameId: "four-in-a-row", wins: 15, draws: 2, losses: 7 },
      { gameId: "memory-match", wins: 8, draws: 0, losses: 5 },
    ],
  },
  [MOCK_PLAYERS.mahin.uid]: {
    ...MOCK_PLAYERS.mahin,
    note: "Playing Four in a Row",
    bio: "Trying to climb the friends leaderboard this week.",
    hasOtherDuo: true,
    stats: [
      { gameId: "tic-tac-toe", wins: 22, draws: 3, losses: 10 },
      { gameId: "four-in-a-row", wins: 18, draws: 1, losses: 4 },
    ],
  },
  [MOCK_PLAYERS.arif.uid]: {
    ...MOCK_PLAYERS.arif,
    note: "Offline",
    bio: "Usually online after 9pm.",
    stats: [{ gameId: "tic-tac-toe", wins: 5, draws: 2, losses: 6 }],
  },
  [MOCK_PLAYERS.kamal.uid]: {
    ...MOCK_PLAYERS.kamal,
    note: "Online",
    bio: "Private bio — only friends can see this.",
    stats: [{ gameId: "tic-tac-toe", wins: 7, draws: 1, losses: 3 }],
  },
  "DV-2T8Q-6MNP": {
    uid: "DV-2T8Q-6MNP",
    nickname: "তানভীর Tanvir",
    avatar: {
      ...AVATAR_PRESET_PALETTES.rafi,
      outfit: "#A78BFA",
      bg: "#3D3178",
      accessory: "glasses",
    },
    level: 8,
    presence: "online",
    note: "Online",
    bio: "Private bio — only friends can see this.",
    stats: [{ gameId: "four-in-a-row", wins: 4, draws: 0, losses: 5 }],
  },
  "DV-8F3K-5WLP": {
    uid: "DV-8F3K-5WLP",
    nickname: "Farhana",
    avatar: {
      ...AVATAR_PRESET_PALETTES.sadia,
      outfit: "#F7A8D2",
      bg: "#5A2F5C",
      hairStyle: "long",
    },
    level: 10,
    presence: "online",
    note: "Online",
    bio: "Private bio — only friends can see this.",
    stats: [{ gameId: "memory-match", wins: 9, draws: 0, losses: 3 }],
  },
  "DV-9Z1B-4RKD": {
    uid: "DV-9Z1B-4RKD",
    nickname: "Zahin",
    avatar: { ...AVATAR_PRESET_PALETTES.arif },
    level: 5,
    presence: "offline",
    note: "Offline",
    bio: "Hidden",
    stats: [],
    blockedMe: true,
  },
};

export const INITIAL_RELATIONSHIPS: Record<UID, Relationship> = {
  [MOCK_PLAYERS.nusrat.uid]: "duo",
  [MOCK_PLAYERS.rafi.uid]: "friend",
  [MOCK_PLAYERS.sadia.uid]: "friend",
  [MOCK_PLAYERS.mahin.uid]: "friend",
  [MOCK_PLAYERS.arif.uid]: "friend",
  [MOCK_PLAYERS.kamal.uid]: "request_received",
  "DV-2T8Q-6MNP": "request_sent",
  "DV-8F3K-5WLP": "none",
  "DV-9Z1B-4RKD": "none",
};

export const INITIAL_NOTIFICATIONS: NotificationItem[] = [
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
    id: "notif-invite-rafi",
    type: "room_invite",
    title: "Rafi invited you to Tic Tac Toe",
    subtitle: "Room K7QM4X · expires soon",
    timestampLabel: "8m ago",
    read: false,
    actor: MOCK_PLAYERS.rafi,
    roomCode: "K7QM4X",
    roomClosed: false,
  },
  {
    id: "notif-msg-nusrat",
    type: "message",
    title: "Nusrat sent you a message",
    subtitle: "New message (chat arrives in M8)",
    timestampLabel: "12m ago",
    read: false,
    actor: MOCK_PLAYERS.nusrat,
  },
  {
    id: "notif-invite-expired",
    type: "room_invite",
    title: "Sadia invited you to Four in a Row",
    subtitle: "Yesterday",
    timestampLabel: "1d ago",
    read: true,
    actor: MOCK_PLAYERS.sadia,
    roomCode: "OLD4RM",
    roomClosed: true,
  },
  {
    id: "notif-announce-m4",
    type: "announcement",
    title: "DuoVerse Release 1 preview",
    subtitle: "Mock notifications — 30-day retention will be backend-enforced.",
    timestampLabel: "2d ago",
    read: true,
  },
  {
    id: "notif-report-sample",
    type: "report_update",
    title: "Your report update",
    subtitle: "Preview item · real moderation arrives in Milestone 7.",
    timestampLabel: "3d ago",
    read: true,
  },
];

/**
 * Canonical DuoVerse domain types — aligned with Stage 7 of the UI/UX spec
 * and prepared for future NestJS + PostgreSQL/Prisma + Socket.IO + LiveKit integration.
 */

export type UID = string; // e.g. "DV-7K3M-9QPX" (random, omits 0/O/1/I)

export type GameId = "tic-tac-toe" | "four-in-a-row" | "memory-match";
export type CatalogGameId = "fruit-drop" | GameId | "fruit-slicer";

export type GameCategory = "strategy" | "memory" | "arcade";

export type Presence = "online" | "offline" | "in_match" | "in_voice";

export type Relationship =
  | "none"
  | "request_sent"
  | "request_received"
  | "friend"
  | "duo_sent"
  | "duo_received"
  | "duo"
  | "blocked";

export type AvatarSkinId = "warm-1" | "warm-2" | "warm-3" | "warm-4" | "warm-5" | "warm-6";
export type AvatarHairId = "short" | "long" | "spike" | "bun";
export type AvatarAccessoryId = "none" | "glasses" | "phones";

export interface AvatarConfig {
  bg: string;
  skin: string;
  hair: string;
  outfit: string;
  hairStyle: AvatarHairId;
  accessory: AvatarAccessoryId;
}

export interface PlayerCard {
  uid: UID;
  nickname: string;
  avatar: AvatarConfig;
  level: number;
  presence?: Presence; // omitted if hidden by privacy settings
}

export interface CurrentPlayer extends PlayerCard {
  /** Total XP earned toward next level (progress inside current level). */
  xp: number;
  /** Whether email verification is complete (gates messaging, voice, friend requests). */
  emailVerified: boolean;
  /** Whether onboarding nickname step is complete. */
  onboardingComplete: boolean;
  /** Whether account is currently suspended (redirects to /suspended). */
  suspended: boolean;
  /** Optional moderation restriction (chat, voice, or chat_and_voice). */
  restriction?: {
    scope: "chat" | "voice" | "chat_and_voice";
    reason: string;
    untilIso: string | null;
  } | null;
}

export interface FriendSummary extends PlayerCard {
  note: string;
  isDuo?: boolean;
  duoStreakDays?: number;
  relationship: Relationship;
}

export interface GameDefinition {
  id: CatalogGameId;
  name: string;
  category: GameCategory;
  playersLabel: string;
  roundLengthLabel: string;
  description: string;
  comingSoon?: boolean;
}

export interface RecentGameItem {
  gameId: GameId;
  recencyLabel: string; // e.g., "Today", "Yesterday"
}

export type QuestIconKey = "play" | "ranks" | "friends";

export interface QuestItem {
  id: string;
  icon: QuestIconKey;
  title: string;
  xpReward: number;
  progress: number;
  target: number;
}

export type RoomStatus =
  | "waiting"
  | "countdown"
  | "playing"
  | "reconnecting"
  | "result"
  | "closed";

export type Cell = 1 | 2 | null;

export interface MemoryCard {
  face: string | null; // null while hidden — server never sends hidden faces
  matchedBy: 1 | 2 | null;
}

export type MatchOutcome =
  | null
  | { type: "win" | "forfeit"; winnerUid: UID; line?: number[] }
  | { type: "draw" | "void" };

export interface MatchState {
  id: string;
  turnUid: UID;
  board: Cell[] | MemoryCard[];
  outcome: MatchOutcome;
}

export interface RoomSlot {
  player: PlayerCard;
  ready: boolean;
  connected: boolean;
  wantsRematch: boolean;
}

export interface RoomState {
  code: string;
  gameId: GameId;
  hostUid: UID;
  version: number;
  status: RoomStatus;
  slots: [RoomSlot | null, RoomSlot | null];
  match: MatchState | null;
  deadline: string | null; // ISO server timestamp
}

export type VoiceConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "unstable"
  | "reconnecting"
  | "mic_denied"
  | "needs_rejoin"
  | "full"
  | "unsupported";

export interface PartyMember {
  player: PlayerCard;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
}

export interface PartyState {
  id: string;
  members: PartyMember[]; // max 4
}

export type NotificationType =
  | "friend_request"
  | "friend_accepted"
  | "room_invite"
  | "message"
  | "announcement"
  | "report_update"
  | "moderation";

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  subtitle: string;
  timestampLabel: string;
  read: boolean;
  actor?: PlayerCard;
  roomCode?: string;
  roomClosed?: boolean;
  requestId?: string;
}

export interface RoomInviteBannerItem {
  id: string;
  inviter: PlayerCard;
  gameId: GameId;
  gameName: string;
  roomCode: string;
  expiresAt: number; // epoch ms
}

export interface HomeDashboardPayload {
  me: CurrentPlayer;
  friends: FriendSummary[];
  quests: QuestItem[];
  recentGames: RecentGameItem[];
  featuredGameId: GameId;
  pendingFriendRequestCount: number;
  unreadMessageCount: number;
  notifications: NotificationItem[];
  /** Indicates whether payload came from mock fixtures or future backend API. */
  dataSource: "mock" | "http";
}

export interface ApiError {
  code: string;
  message: string;
  status?: number;
  requestId?: string;
}

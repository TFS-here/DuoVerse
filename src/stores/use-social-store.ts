"use client";

import { create } from "zustand";
import {
  acceptDuoRequest,
  acceptFriendRequest,
  blockPlayer,
  cancelDuoRequest,
  cancelFriendRequest,
  declineDuoRequest,
  declineFriendRequest,
  endDuo,
  removeFriend,
  sendDuoRequest,
  sendFriendRequest,
  unblockPlayer,
  type SocialTransitionResult,
} from "@/features/social/relationship";
import {
  INITIAL_NOTIFICATIONS,
  INITIAL_RELATIONSHIPS,
  MOCK_SOCIAL_DIRECTORY,
  type SocialDirectoryProfile,
} from "@/mocks/fixtures/social";
import type { NotificationItem, Relationship, UID } from "@/types";

export interface MockReportRecord {
  id: string;
  targetUid: UID;
  reason: "harassment" | "offensive_name" | "cheating" | "spam" | "other";
  note: string;
  createdAtLabel: string;
  status: "received";
}

interface SocialState {
  directory: Record<UID, SocialDirectoryProfile>;
  relationships: Record<UID, Relationship>;
  duoStreakDays: number;
  notifications: NotificationItem[];
  reports: MockReportRecord[];
  /** Explicit reminder that all actions run in ephemeral client mock state. */
  isMock: boolean;

  getRelationship: (uid: UID) => Relationship;
  hasActiveDuo: () => boolean;

  sendFriendReq: (uid: UID) => SocialTransitionResult;
  acceptFriendReq: (uid: UID) => SocialTransitionResult;
  declineFriendReq: (uid: UID) => SocialTransitionResult;
  cancelFriendReq: (uid: UID) => SocialTransitionResult;
  unfriendPlayer: (uid: UID) => SocialTransitionResult;

  sendDuoReq: (uid: UID) => SocialTransitionResult;
  acceptDuoReq: (uid: UID) => SocialTransitionResult;
  declineDuoReq: (uid: UID) => SocialTransitionResult;
  cancelDuoReq: (uid: UID) => SocialTransitionResult;
  endActiveDuo: (uid: UID) => SocialTransitionResult;

  block: (uid: UID) => SocialTransitionResult;
  unblock: (uid: UID) => SocialTransitionResult;
  submitReport: (input: {
    targetUid: UID;
    reason: MockReportRecord["reason"];
    note: string;
    alsoBlock: boolean;
  }) => void;

  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  removeFriendRequestNotifications: (actorUid: UID) => void;
}

export const useSocialStore = create<SocialState>((set, get) => ({
  directory: MOCK_SOCIAL_DIRECTORY,
  relationships: { ...INITIAL_RELATIONSHIPS },
  duoStreakDays: 6,
  notifications: [...INITIAL_NOTIFICATIONS],
  reports: [],
  isMock: true,

  getRelationship: (uid) => get().relationships[uid] ?? "none",

  hasActiveDuo: () => Object.values(get().relationships).includes("duo"),

  sendFriendReq: (uid) => {
    const current = get().getRelationship(uid);
    const res = sendFriendRequest(current);
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
        notifications:
          res.next === "friend"
            ? state.notifications.filter(
                (n) => !(n.type === "friend_request" && n.actor?.uid === uid),
              )
            : state.notifications,
      }));
    }
    return res;
  },

  acceptFriendReq: (uid) => {
    const res = acceptFriendRequest(get().getRelationship(uid));
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
        notifications: state.notifications.filter(
          (n) => !(n.type === "friend_request" && n.actor?.uid === uid),
        ),
      }));
    }
    return res;
  },

  declineFriendReq: (uid) => {
    const res = declineFriendRequest(get().getRelationship(uid));
    if (res.ok) {
      // Declining sends no notice per Stage 5.
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
        notifications: state.notifications.filter(
          (n) => !(n.type === "friend_request" && n.actor?.uid === uid),
        ),
      }));
    }
    return res;
  },

  cancelFriendReq: (uid) => {
    const res = cancelFriendRequest(get().getRelationship(uid));
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
      }));
    }
    return res;
  },

  unfriendPlayer: (uid) => {
    const current = get().getRelationship(uid);
    const res = removeFriend(current);
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
        duoStreakDays: current === "duo" ? 0 : state.duoStreakDays,
      }));
    }
    return res;
  },

  sendDuoReq: (uid) => {
    const current = get().getRelationship(uid);
    const target = get().directory[uid];
    const res = sendDuoRequest(current, get().hasActiveDuo(), Boolean(target?.hasOtherDuo));
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
      }));
    }
    return res;
  },

  acceptDuoReq: (uid) => {
    const res = acceptDuoRequest(get().getRelationship(uid), get().hasActiveDuo());
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
        duoStreakDays: 0,
      }));
    }
    return res;
  },

  declineDuoReq: (uid) => {
    const res = declineDuoRequest(get().getRelationship(uid));
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
      }));
    }
    return res;
  },

  cancelDuoReq: (uid) => {
    const res = cancelDuoRequest(get().getRelationship(uid));
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
      }));
    }
    return res;
  },

  endActiveDuo: (uid) => {
    const res = endDuo(get().getRelationship(uid));
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
        duoStreakDays: 0,
      }));
    }
    return res;
  },

  block: (uid) => {
    const current = get().getRelationship(uid);
    const res = blockPlayer(current);
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
        duoStreakDays: current === "duo" ? 0 : state.duoStreakDays,
        notifications: state.notifications.filter((n) => n.actor?.uid !== uid),
      }));
    }
    return res;
  },

  unblock: (uid) => {
    const res = unblockPlayer(get().getRelationship(uid));
    if (res.ok) {
      set((state) => ({
        relationships: { ...state.relationships, [uid]: res.next },
      }));
    }
    return res;
  },

  submitReport: ({ targetUid, reason, note, alsoBlock }) => {
    const record: MockReportRecord = {
      id: `rep-${Date.now()}`,
      targetUid,
      reason,
      note: note.trim(),
      createdAtLabel: "Just now",
      status: "received",
    };
    set((state) => ({
      reports: [record, ...state.reports],
    }));
    if (alsoBlock && get().getRelationship(targetUid) !== "blocked") {
      get().block(targetUid);
    }
  },

  markNotificationRead: (id) =>
    set((state) => ({
      notifications: state.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
    })),

  markAllNotificationsRead: () =>
    set((state) => ({
      notifications: state.notifications.map((n) => ({ ...n, read: true })),
    })),

  removeFriendRequestNotifications: (actorUid) =>
    set((state) => ({
      notifications: state.notifications.filter(
        (n) => !(n.type === "friend_request" && n.actor?.uid === actorUid),
      ),
    })),
}));

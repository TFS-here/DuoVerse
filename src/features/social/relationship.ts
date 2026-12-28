/**
 * Pure, framework-free social relationship state logic.
 * Enforces strict separation between Friendships and Duo (Partner) relationships
 * and prevents duplicate or contradictory states.
 *
 * NOTE: Client-side transitions are for mock preview only. Production authorization,
 * blocks, privacy checks, and relationships must be enforced on the backend server.
 */

import type { Relationship } from "@/types";

export type RequestResolution = "pending" | "accepted" | "rejected" | "cancelled" | "removed";

export type SocialTransitionResult =
  | { ok: true; next: Relationship; resolution?: RequestResolution; note?: string }
  | { ok: false; reason: string };

export function canViewProfileBioAndStats(relationship: Relationship): boolean {
  return (
    relationship === "friend" ||
    relationship === "duo_sent" ||
    relationship === "duo_received" ||
    relationship === "duo"
  );
}

export function isAvailableInteractionTarget(relationship: Relationship): boolean {
  return relationship !== "blocked";
}

export function sendFriendRequest(current: Relationship): SocialTransitionResult {
  if (current === "blocked") {
    return { ok: false, reason: "Unblock this player before sending a friend request." };
  }
  if (current === "friend" || current === "duo" || current === "duo_sent" || current === "duo_received") {
    return { ok: false, reason: "You are already friends." };
  }
  if (current === "request_sent") {
    return { ok: false, reason: "Friend request is already pending." };
  }
  // Stage 6 edge case: if both players send requests to each other, they become friends.
  if (current === "request_received") {
    return {
      ok: true,
      next: "friend",
      resolution: "accepted",
      note: "Mutual request accepted — you are now friends.",
    };
  }
  return { ok: true, next: "request_sent", resolution: "pending" };
}

export function acceptFriendRequest(current: Relationship): SocialTransitionResult {
  if (current !== "request_received") {
    return { ok: false, reason: "This friend request is no longer available." };
  }
  return { ok: true, next: "friend", resolution: "accepted" };
}

export function declineFriendRequest(current: Relationship): SocialTransitionResult {
  if (current !== "request_received") {
    return { ok: false, reason: "This friend request is no longer available." };
  }
  return { ok: true, next: "none", resolution: "rejected" };
}

export function cancelFriendRequest(current: Relationship): SocialTransitionResult {
  if (current !== "request_sent") {
    return { ok: false, reason: "No outgoing friend request to cancel." };
  }
  return { ok: true, next: "none", resolution: "cancelled" };
}

export function removeFriend(current: Relationship): SocialTransitionResult {
  if (
    current !== "friend" &&
    current !== "duo_sent" &&
    current !== "duo_received" &&
    current !== "duo"
  ) {
    return { ok: false, reason: "You are not friends with this player." };
  }
  // Per spec: unfriending also ends any Duo or pending Duo request.
  return { ok: true, next: "none", resolution: "removed" };
}

/**
 * Duo (Partner) transitions — strictly separate from Friend requests.
 * Requires existing friendship and neither player already having a Duo.
 */
export function sendDuoRequest(
  current: Relationship,
  selfHasDuo: boolean,
  targetHasDuo: boolean,
): SocialTransitionResult {
  if (current === "duo_sent") {
    return { ok: false, reason: "Duo request is already pending." };
  }
  if (current === "duo_received") {
    return { ok: false, reason: "You already have a pending Duo request from this friend." };
  }
  if (current === "duo") {
    return { ok: false, reason: "You are already Duo partners." };
  }
  if (current !== "friend") {
    return { ok: false, reason: "Only friends can become your Duo." };
  }
  if (selfHasDuo) {
    return { ok: false, reason: "You already have a Duo." };
  }
  if (targetHasDuo) {
    return { ok: false, reason: "This player already has a Duo." };
  }
  return { ok: true, next: "duo_sent", resolution: "pending" };
}

export function acceptDuoRequest(
  current: Relationship,
  selfHasDuo: boolean,
): SocialTransitionResult {
  if (current !== "duo_received") {
    return { ok: false, reason: "This Duo request is no longer available." };
  }
  if (selfHasDuo) {
    return { ok: false, reason: "End your current Duo before accepting another." };
  }
  return { ok: true, next: "duo", resolution: "accepted" };
}

export function declineDuoRequest(current: Relationship): SocialTransitionResult {
  if (current !== "duo_received") {
    return { ok: false, reason: "This Duo request is no longer available." };
  }
  return { ok: true, next: "friend", resolution: "rejected" };
}

export function cancelDuoRequest(current: Relationship): SocialTransitionResult {
  if (current !== "duo_sent") {
    return { ok: false, reason: "No outgoing Duo request to cancel." };
  }
  return { ok: true, next: "friend", resolution: "cancelled" };
}

export function endDuo(current: Relationship): SocialTransitionResult {
  if (current !== "duo") {
    return { ok: false, reason: "You are not currently in a Duo with this player." };
  }
  return { ok: true, next: "friend", resolution: "removed" };
}

/** Blocking removes friendship, Duo, and pending requests immediately. */
export function blockPlayer(current: Relationship): SocialTransitionResult {
  if (current === "blocked") {
    return { ok: false, reason: "This player is already blocked." };
  }
  return { ok: true, next: "blocked", resolution: "removed" };
}

export function unblockPlayer(current: Relationship): SocialTransitionResult {
  if (current !== "blocked") {
    return { ok: false, reason: "This player is not blocked." };
  }
  return { ok: true, next: "none" };
}

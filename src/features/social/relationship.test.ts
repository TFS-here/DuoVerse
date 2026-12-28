import test from "node:test";
import assert from "node:assert/strict";
import {
  acceptDuoRequest,
  acceptFriendRequest,
  blockPlayer,
  cancelDuoRequest,
  cancelFriendRequest,
  canViewProfileBioAndStats,
  declineDuoRequest,
  declineFriendRequest,
  endDuo,
  isAvailableInteractionTarget,
  removeFriend,
  sendDuoRequest,
  sendFriendRequest,
  unblockPlayer,
} from "./relationship.ts";
import type { Relationship } from "../../types/index.ts";

const ALL_STATES: readonly Relationship[] = [
  "none",
  "request_sent",
  "request_received",
  "friend",
  "duo_sent",
  "duo_received",
  "duo",
  "blocked",
];

test("friend request rejects duplicates and contradictory transitions", () => {
  const sent = sendFriendRequest("none");
  assert.equal(sent.ok, true);
  if (!sent.ok) return;
  assert.equal(sent.next, "request_sent");
  assert.equal(sent.resolution, "pending");

  // Duplicate / already connected requests are rejected
  for (const state of ["request_sent", "friend", "duo_sent", "duo_received", "duo"] as const) {
    assert.equal(sendFriendRequest(state).ok, false, `Should reject sendFriendRequest from ${state}`);
  }

  // Contradictory accept / decline / cancel transitions are rejected
  for (const state of ALL_STATES) {
    if (state !== "request_received") {
      assert.equal(acceptFriendRequest(state).ok, false, `acceptFriendRequest invalid from ${state}`);
      assert.equal(declineFriendRequest(state).ok, false, `declineFriendRequest invalid from ${state}`);
    }
    if (state !== "request_sent") {
      assert.equal(cancelFriendRequest(state).ok, false, `cancelFriendRequest invalid from ${state}`);
    }
  }
});

test("friend request supports cancellation, decline, and clean re-requesting", () => {
  // Send -> cancel -> re-request
  const first = sendFriendRequest("none");
  assert.equal(first.ok, true);
  if (!first.ok) return;

  const cancelled = cancelFriendRequest(first.next);
  assert.equal(cancelled.ok, true);
  if (!cancelled.ok) return;
  assert.equal(cancelled.next, "none");
  assert.equal(cancelled.resolution, "cancelled");

  const reSent = sendFriendRequest(cancelled.next);
  assert.equal(reSent.ok, true);
  if (!reSent.ok) return;
  assert.equal(reSent.next, "request_sent");

  // Receive -> decline -> re-request
  const declined = declineFriendRequest("request_received");
  assert.equal(declined.ok, true);
  if (!declined.ok) return;
  assert.equal(declined.next, "none");
  assert.equal(declined.resolution, "rejected");

  const afterDecline = sendFriendRequest(declined.next);
  assert.equal(afterDecline.ok, true);
  if (!afterDecline.ok) return;
  assert.equal(afterDecline.next, "request_sent");
});

test("mutual friend requests auto-accept into friend state", () => {
  const mutual = sendFriendRequest("request_received");
  assert.equal(mutual.ok, true);
  if (!mutual.ok) return;
  assert.equal(mutual.next, "friend");
  assert.equal(mutual.resolution, "accepted");
  assert.ok(mutual.note && mutual.note.length > 0);
});

test("Duo requests enforce existing Duo limits and stay separate from friendships", () => {
  // Non-friend states cannot start Duo
  for (const state of ["none", "request_sent", "request_received", "blocked"] as const) {
    assert.equal(sendDuoRequest(state, false, false).ok, false, `Should reject Duo from ${state}`);
  }

  // Duplicate / active Duo requests return explicit failures
  assert.equal(sendDuoRequest("duo_sent", false, false).ok, false);
  assert.equal(sendDuoRequest("duo_received", false, false).ok, false);
  assert.equal(sendDuoRequest("duo", true, false).ok, false);

  // Existing Duo restrictions (self, target, or both)
  assert.equal(sendDuoRequest("friend", true, false).ok, false);
  assert.equal(sendDuoRequest("friend", false, true).ok, false);
  assert.equal(sendDuoRequest("friend", true, true).ok, false);
  assert.equal(acceptDuoRequest("duo_received", true).ok, false);

  // Cancel and re-request Duo preserves friendship throughout
  const sent = sendDuoRequest("friend", false, false);
  assert.equal(sent.ok, true);
  if (!sent.ok) return;
  assert.equal(sent.next, "duo_sent");

  const cancelled = cancelDuoRequest(sent.next);
  assert.equal(cancelled.ok, true);
  if (!cancelled.ok) return;
  assert.equal(cancelled.next, "friend");

  const resent = sendDuoRequest(cancelled.next, false, false);
  assert.equal(resent.ok, true);
  if (!resent.ok) return;
  assert.equal(resent.next, "duo_sent");

  // Decline preserves friendship; Accept promotes to duo; End returns to friend
  const declined = declineDuoRequest("duo_received");
  assert.equal(declined.ok, true);
  if (!declined.ok) return;
  assert.equal(declined.next, "friend");

  const accepted = acceptDuoRequest("duo_received", false);
  assert.equal(accepted.ok, true);
  if (!accepted.ok) return;
  assert.equal(accepted.next, "duo");
  assert.equal(accepted.resolution, "accepted");

  const ended = endDuo("duo");
  assert.equal(ended.ok, true);
  if (!ended.ok) return;
  assert.equal(ended.next, "friend");
  assert.equal(ended.resolution, "removed");

  // Unfriending from any friend/Duo state clears both friendship and Duo
  for (const state of ["friend", "duo_sent", "duo_received", "duo"] as const) {
    const removed = removeFriend(state);
    assert.equal(removed.ok, true);
    if (removed.ok) {
      assert.equal(removed.next, "none");
      assert.equal(removed.resolution, "removed");
    }
  }
  for (const state of ["none", "request_sent", "request_received", "blocked"] as const) {
    assert.equal(removeFriend(state).ok, false);
  }
});

test("block/unblock transitions clear every relationship and block all interactions", () => {
  for (const state of ALL_STATES) {
    if (state === "blocked") {
      assert.equal(blockPlayer(state).ok, false, "Duplicate block must fail");
      continue;
    }
    const res = blockPlayer(state);
    assert.equal(res.ok, true, `Block must succeed from ${state}`);
    if (!res.ok) continue;
    assert.equal(res.next, "blocked");
    assert.equal(res.resolution, "removed");
  }

  // While blocked, no social transition is allowed except unblock
  assert.equal(isAvailableInteractionTarget("blocked"), false);
  assert.equal(sendFriendRequest("blocked").ok, false);
  assert.equal(acceptFriendRequest("blocked").ok, false);
  assert.equal(declineFriendRequest("blocked").ok, false);
  assert.equal(cancelFriendRequest("blocked").ok, false);
  assert.equal(removeFriend("blocked").ok, false);
  assert.equal(sendDuoRequest("blocked", false, false).ok, false);
  assert.equal(acceptDuoRequest("blocked", false).ok, false);
  assert.equal(declineDuoRequest("blocked").ok, false);
  assert.equal(cancelDuoRequest("blocked").ok, false);
  assert.equal(endDuo("blocked").ok, false);

  // Unblock only valid from blocked, and allows a clean re-request afterward
  for (const state of ALL_STATES) {
    if (state !== "blocked") {
      assert.equal(unblockPlayer(state).ok, false, `unblock invalid from ${state}`);
    }
  }
  const unblocked = unblockPlayer("blocked");
  assert.equal(unblocked.ok, true);
  if (!unblocked.ok) return;
  assert.equal(unblocked.next, "none");
  assert.equal(isAvailableInteractionTarget(unblocked.next), true);

  const reRequest = sendFriendRequest(unblocked.next);
  assert.equal(reRequest.ok, true);
  if (reRequest.ok) assert.equal(reRequest.next, "request_sent");
});

test("privacy visibility gates bio and stats strictly to friends and Duo", () => {
  for (const state of ["none", "request_sent", "request_received", "blocked"] as const) {
    assert.equal(canViewProfileBioAndStats(state), false, `Bio/stats must be hidden for ${state}`);
  }
  for (const state of ["friend", "duo_sent", "duo_received", "duo"] as const) {
    assert.equal(canViewProfileBioAndStats(state), true, `Bio/stats must be visible for ${state}`);
  }
  for (const state of ALL_STATES) {
    assert.equal(isAvailableInteractionTarget(state), state !== "blocked");
  }
});

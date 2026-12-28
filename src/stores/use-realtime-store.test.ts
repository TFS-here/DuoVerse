import assert from "node:assert/strict";
import test from "node:test";
import type { MatchEndedEventDTO } from "@duoverse/contracts";
import { useRealtimeStore } from "./use-realtime-store.ts";

function makeEnded(eventId: string, xp: number): MatchEndedEventDTO {
  return {
    eventId,
    code: "K7QM4X",
    matchId: "11111111-1111-4111-8111-111111111111",
    outcome: { type: "win", winnerUid: "DV-ALCE-2345", line: [0, 1, 2] },
    xpAwardedForYou: xp,
    newLevel: 1,
    newXp: xp,
  };
}

test("useRealtimeStore.applyMatchEndedEvent deduplicates repeated deliveries and caps rolling history at 50", () => {
  useRealtimeStore.setState({ lastMatchEnded: null, seenMatchEndedEventIds: [] });

  const first = makeEnded("evt-1", 30);
  assert.equal(useRealtimeStore.getState().applyMatchEndedEvent(first), true);
  assert.equal(useRealtimeStore.getState().lastMatchEnded?.xpAwardedForYou, 30);

  // Duplicate event (e.g. retried after lost ACK) returns false and prevents repeated UI transition.
  const duplicate = makeEnded("evt-1", 999);
  assert.equal(useRealtimeStore.getState().applyMatchEndedEvent(duplicate), false);
  assert.equal(useRealtimeStore.getState().lastMatchEnded?.xpAwardedForYou, 30);

  // Even after clearing lastMatchEnded (e.g. switching rooms), seen eventId stays suppressed.
  useRealtimeStore.getState().setLastMatchEnded(null);
  assert.equal(useRealtimeStore.getState().applyMatchEndedEvent(duplicate), false);
  assert.equal(useRealtimeStore.getState().lastMatchEnded, null);

  // Rolling window caps at 50 IDs cleanly.
  for (let i = 2; i <= 55; i += 1) {
    assert.equal(useRealtimeStore.getState().applyMatchEndedEvent(makeEnded(`evt-${i}`, 10)), true);
  }
  assert.equal(useRealtimeStore.getState().seenMatchEndedEventIds.length, 50);
  assert.equal(useRealtimeStore.getState().seenMatchEndedEventIds.includes("evt-55"), true);
  assert.equal(useRealtimeStore.getState().seenMatchEndedEventIds.includes("evt-1"), false);
});

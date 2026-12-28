import type { ConversationDetailDTO, MessageDTO, PlayerCardDTO } from "@duoverse/contracts";
import { MOCK_PLAYERS } from "@/mocks/fixtures/home";

/**
 * M13.4 mock messaging fixtures (strictly `@duoverse/contracts`-valid, text-only).
 * Zero `age`, `birthDate`, or `isMinor` fields. Never fabricates presence in `http` mode.
 */

export const MOCK_CONV_IDS = {
  nusrat: "11111111-1111-4111-8111-111111111001",
  rafi: "11111111-1111-4111-8111-111111111002",
  sadia: "11111111-1111-4111-8111-111111111003",
  arif: "11111111-1111-4111-8111-111111111004",
} as const;

export interface MockConversationSeed {
  detail: ConversationDetailDTO;
  messages: MessageDTO[];
  hidden: boolean;
  peerReadReceipts: boolean;
}

function toNeutralCard(player: (typeof MOCK_PLAYERS)[keyof typeof MOCK_PLAYERS]): PlayerCardDTO {
  return {
    uid: player.uid,
    nickname: player.nickname,
    avatar: player.avatar,
    level: player.level,
  };
}

function isoMinutesAgo(minutesAgo: number): string {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

export function buildInitialMockMessagingSeed(selfUid: string): Record<string, MockConversationSeed> {
  // Nusrat (Duo): 36 messages spanning 2 days so older-message cursor pagination works immediately in mock mode.
  // Includes Bangla ZWNJ (\u200C), emoji ZWJ family sequence, and mixed Bangla/English.
  const nusratHistory: MessageDTO[] = [];
  for (let i = 1; i <= 32; i += 1) {
    const isMine = i % 2 === 1;
    const minutesAgo = 1520 - i * 18;
    const bodies = [
      "GG! That Four in a Row comeback was unreal.",
      "রেডি আছো? আজকে আরেকটা ম্যাচ খেলি!",
      "One more quick Memory Match before dinner?",
      "হ্যাঁ, আমি ৫ মিনিটে রুম কোড পাঠাচ্ছি ✨",
      "Nice! Going to keep our 6-day Duo streak alive.",
      "এইবার আমি জিতবো, দেখে নিয়ো!",
    ];
    nusratHistory.push({
      id: `22222222-2222-4222-8222-${String(i).padStart(12, "0")}`,
      conversationId: MOCK_CONV_IDS.nusrat,
      seq: i,
      senderUid: isMine ? selfUid : MOCK_PLAYERS.nusrat.uid,
      kind: "text",
      body: bodies[(i - 1) % bodies.length]!,
      deliveredAtIso: isoMinutesAgo(minutesAgo - 1),
      deliveryStatus: "read",
      createdAtIso: isoMinutesAgo(minutesAgo),
    });
  }

  nusratHistory.push(
    {
      id: "22222222-2222-4222-8222-000000000033",
      conversationId: MOCK_CONV_IDS.nusrat,
      seq: 33,
      senderUid: selfUid,
      kind: "text",
      body: "রুম খোলা আছে — কানেক্ট করো! 👨\u200D👩\u200D👧\u200D👦",
      deliveredAtIso: isoMinutesAgo(20),
      deliveryStatus: "read",
      createdAtIso: isoMinutesAgo(21),
    },
    {
      id: "22222222-2222-4222-8222-000000000034",
      conversationId: MOCK_CONV_IDS.nusrat,
      seq: 34,
      senderUid: MOCK_PLAYERS.nusrat.uid,
      kind: "text",
      body: "আসছি! জাস্ট দুই মিনিট অপেক্ষা\u200C করো।",
      deliveredAtIso: isoMinutesAgo(13),
      deliveryStatus: "delivered",
      createdAtIso: isoMinutesAgo(13),
    },
    {
      id: "22222222-2222-4222-8222-000000000035",
      conversationId: MOCK_CONV_IDS.nusrat,
      seq: 35,
      senderUid: MOCK_PLAYERS.nusrat.uid,
      kind: "text",
      body: "Ready for Four in a Row rematch?",
      deliveredAtIso: isoMinutesAgo(12),
      deliveryStatus: "delivered",
      createdAtIso: isoMinutesAgo(12),
    },
  );

  const rafiMessages: MessageDTO[] = [
    {
      id: "33333333-3333-4333-8333-000000000001",
      conversationId: MOCK_CONV_IDS.rafi,
      seq: 1,
      senderUid: MOCK_PLAYERS.rafi.uid,
      kind: "text",
      body: "Tic Tac Toe room K7QM4X is open whenever you're free.",
      deliveredAtIso: isoMinutesAgo(60),
      deliveryStatus: "read",
      createdAtIso: isoMinutesAgo(62),
    },
    {
      id: "33333333-3333-4333-8333-000000000002",
      conversationId: MOCK_CONV_IDS.rafi,
      seq: 2,
      senderUid: selfUid,
      kind: "text",
      body: "Got the invite! Jumping in right after this round.",
      deliveredAtIso: isoMinutesAgo(44),
      deliveryStatus: "delivered",
      createdAtIso: isoMinutesAgo(45),
    },
    {
      id: "33333333-3333-4333-8333-000000000003",
      conversationId: MOCK_CONV_IDS.rafi,
      seq: 3,
      senderUid: selfUid,
      kind: "text",
      body: "Best of 3? No mercy.",
      deliveredAtIso: null,
      deliveryStatus: "sent",
      createdAtIso: isoMinutesAgo(44),
    },
  ];

  const sadiaMessages: MessageDTO[] = [
    {
      id: "44444444-4444-4444-8444-000000000001",
      conversationId: MOCK_CONV_IDS.sadia,
      seq: 1,
      senderUid: MOCK_PLAYERS.sadia.uid,
      kind: "text",
      body: "Memory Match high score tied! We need a tiebreaker soon.",
      deliveredAtIso: isoMinutesAgo(180),
      deliveryStatus: "read",
      createdAtIso: isoMinutesAgo(180),
    },
  ];

  const arifMessages: MessageDTO[] = [
    {
      id: "55555555-5555-4555-8555-000000000001",
      conversationId: MOCK_CONV_IDS.arif,
      seq: 1,
      senderUid: MOCK_PLAYERS.arif.uid,
      kind: "text",
      body: "Catching you online after 9pm today!",
      deliveredAtIso: isoMinutesAgo(1_600),
      deliveryStatus: "read",
      createdAtIso: isoMinutesAgo(1_600),
    },
  ];

  return {
    [MOCK_CONV_IDS.nusrat]: {
      detail: {
        id: MOCK_CONV_IDS.nusrat,
        peer: toNeutralCard(MOCK_PLAYERS.nusrat),
        lastMessage: nusratHistory[nusratHistory.length - 1]!,
        unreadCount: 2,
        lastDeliveredSeq: 35,
        lastReadSeq: 33,
        peerLastDeliveredSeq: 33,
        peerLastReadSeq: 33,
        mutedUntilIso: null,
        readOnly: false,
      },
      messages: nusratHistory,
      hidden: false,
      peerReadReceipts: true,
    },
    [MOCK_CONV_IDS.rafi]: {
      detail: {
        id: MOCK_CONV_IDS.rafi,
        peer: toNeutralCard(MOCK_PLAYERS.rafi),
        lastMessage: rafiMessages[rafiMessages.length - 1]!,
        unreadCount: 0,
        lastDeliveredSeq: 3,
        lastReadSeq: 1,
        peerLastDeliveredSeq: 2,
        peerLastReadSeq: 1,
        mutedUntilIso: null,
        readOnly: false,
      },
      messages: rafiMessages,
      hidden: false,
      peerReadReceipts: true,
    },
    [MOCK_CONV_IDS.sadia]: {
      detail: {
        id: MOCK_CONV_IDS.sadia,
        peer: toNeutralCard(MOCK_PLAYERS.sadia),
        lastMessage: sadiaMessages[sadiaMessages.length - 1]!,
        unreadCount: 0,
        lastDeliveredSeq: 1,
        lastReadSeq: 1,
        peerLastDeliveredSeq: 0,
        peerLastReadSeq: 0,
        mutedUntilIso: "2099-12-31T23:59:59.999Z",
        readOnly: false,
      },
      messages: sadiaMessages,
      hidden: false,
      peerReadReceipts: false,
    },
    [MOCK_CONV_IDS.arif]: {
      detail: {
        id: MOCK_CONV_IDS.arif,
        peer: toNeutralCard(MOCK_PLAYERS.arif),
        lastMessage: arifMessages[arifMessages.length - 1]!,
        unreadCount: 0,
        lastDeliveredSeq: 1,
        lastReadSeq: 1,
        peerLastDeliveredSeq: 0,
        peerLastReadSeq: 0,
        mutedUntilIso: null,
        readOnly: false,
      },
      messages: arifMessages,
      hidden: false,
      peerReadReceipts: true,
    },
  };
}

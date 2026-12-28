import { Injectable } from "@nestjs/common";
import type { MessageDTO } from "@duoverse/contracts";

export interface MessageCommittedBridgeEvent {
  conversationId: string;
  senderUid: string;
  recipientUid: string;
  message: MessageDTO;
  idempotentReplay: boolean;
}

export interface ConversationReadBridgeEvent {
  conversationId: string;
  readerUid: string;
  peerUid: string;
  lastReadSeq: number;
  unreadCount: number;
  totalUnread: number;
  readAtIso: string;
  mutualReadReceipts: boolean;
}

export interface ConversationRemovedBridgeEvent {
  conversationId: string;
  participantUids: [string, string];
  removedAtIso: string;
}

export interface MessagingRealtimeBridgeHandlers {
  onMessageCommitted?: (event: MessageCommittedBridgeEvent) => void;
  onConversationRead?: (event: ConversationReadBridgeEvent) => void;
  onConversationRemoved?: (event: ConversationRemovedBridgeEvent) => void;
}

/**
 * Global lightweight post-commit bridge decoupling `SocialModule`, `MessagingModule`,
 * and `RealtimeModule` with zero circular NestJS DI dependencies.
 * Matches the existing `RealtimeInfraStatusService` pattern.
 */
@Injectable()
export class MessagingRealtimeBridgeService {
  private handlers: MessagingRealtimeBridgeHandlers = {};

  registerHandlers(handlers: MessagingRealtimeBridgeHandlers): void {
    this.handlers = handlers;
  }

  clearHandlers(): void {
    this.handlers = {};
  }

  notifyMessageCommitted(event: MessageCommittedBridgeEvent): void {
    this.handlers.onMessageCommitted?.(event);
  }

  notifyConversationRead(event: ConversationReadBridgeEvent): void {
    this.handlers.onConversationRead?.(event);
  }

  notifyConversationRemoved(event: ConversationRemovedBridgeEvent): void {
    this.handlers.onConversationRemoved?.(event);
  }
}

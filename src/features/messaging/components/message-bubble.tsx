"use client";

import { motion } from "framer-motion";
import { RotateCcw, Trash2 } from "lucide-react";
import type { MessageDTO } from "@duoverse/contracts";
import { DeliveryIndicator } from "@/features/messaging/components/delivery-indicator";
import {
  formatMessageClock,
  type OutgoingMessageAttempt,
} from "@/features/messaging/messaging-logic";
import { cn } from "@/lib/utils/cn";

interface MessageBubbleProps {
  message: MessageDTO;
  isMine: boolean;
  isGroupStart: boolean;
  isGroupEnd: boolean;
  peerNickname: string;
  allowReadReceipt: boolean;
}

/**
 * Safe text-only message bubble.
 * Always renders `message.body` as plain React text (zero HTML injection),
 * with `dir="auto"` and `whitespace-pre-wrap` preserving Bangla ZWNJ, emoji ZWJ, and line breaks.
 */
export function MessageBubble({
  message,
  isMine,
  isGroupStart,
  isGroupEnd,
  peerNickname,
  allowReadReceipt,
}: MessageBubbleProps) {
  const timeLabel = formatMessageClock(message.createdAtIso);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
      className={cn(
        "flex flex-col",
        isMine ? "items-end" : "items-start",
        isGroupStart ? "mt-3" : "mt-1",
      )}
    >
      {!isMine && isGroupStart && (
        <span className="mb-1 px-1 text-xs font-semibold text-text-secondary">
          {peerNickname}
        </span>
      )}

      <div
        className={cn(
          "max-w-[min(78%,520px)] px-3.5 py-2.5 text-[15px] leading-6 text-text-primary",
          isMine
            ? "border border-[rgb(77_208_196_/_0.18)] bg-bubble-mine"
            : "border border-border-subtle bg-bg-raised",
          message.redacted && "border border-border-subtle italic text-text-muted",
          // Calm asymmetric grouping radii matching modern social chat
          isMine
            ? cn(
                "rounded-l-[18px] rounded-r-[18px]",
                !isGroupStart && "rounded-tr-[6px]",
                !isGroupEnd && "rounded-br-[6px]",
              )
            : cn(
                "rounded-l-[18px] rounded-r-[18px]",
                !isGroupStart && "rounded-tl-[6px]",
                !isGroupEnd && "rounded-bl-[6px]",
              ),
        )}
      >
        <p dir="auto" className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {message.body}
        </p>
      </div>

      {isGroupEnd && (
        <div
          className={cn(
            "mt-1 flex items-center gap-1.5 px-1 text-[11px] text-text-muted",
            isMine ? "justify-end" : "justify-start",
          )}
        >
          {timeLabel && <time className="dv-mono" dateTime={message.createdAtIso}>{timeLabel}</time>}
          {isMine && (
            <DeliveryIndicator
              status={message.deliveryStatus}
              allowReadReceipt={allowReadReceipt}
            />
          )}
        </div>
      )}
    </motion.div>
  );
}

interface OutgoingAttemptBubbleProps {
  attempt: OutgoingMessageAttempt;
  onRetry: (attempt: OutgoingMessageAttempt) => void;
  onDiscard: (idempotencyKey: string) => void;
}

/** Transient bubble for an in-flight, retrying, or failed outgoing message. */
export function OutgoingAttemptBubble({
  attempt,
  onRetry,
  onDiscard,
}: OutgoingAttemptBubbleProps) {
  const isFailed = attempt.state === "failed";
  return (
    <div className="mt-2 flex flex-col items-end">
      <div
        className={cn(
          "max-w-[min(78%,520px)] rounded-[18px] rounded-br-[6px] px-3.5 py-2.5 text-[15px] leading-6 text-text-primary",
          isFailed
            ? "border border-danger/60 bg-bg-raised"
            : "bg-bubble-mine/80",
        )}
      >
        <p dir="auto" className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {attempt.body}
        </p>
      </div>

      <div className="mt-1 flex flex-wrap items-center justify-end gap-2 px-1">
        <DeliveryIndicator outgoingState={attempt.state} allowReadReceipt={false} />
        {attempt.errorMessage && (
          <span role="alert" className="text-[11px] text-danger">
            {attempt.errorMessage}
          </span>
        )}
      </div>

      {isFailed && (
        <div className="mt-1.5 flex items-center gap-2">
          {attempt.retryable && (
            <button
              type="button"
              onClick={() => onRetry(attempt)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-border-strong bg-bg-raised px-2.5 text-xs font-semibold text-text-primary hover:bg-bg-overlay"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          )}
          <button
            type="button"
            onClick={() => onDiscard(attempt.idempotencyKey)}
            aria-label="Discard failed message"
            className="inline-flex min-h-[36px] items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs font-medium text-text-muted hover:bg-bg-raised hover:text-text-primary"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Remove
          </button>
        </div>
      )}
    </div>
  );
}

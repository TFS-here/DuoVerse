"use client";

import { ROOM_PRESET_PHRASES } from "@/lib/constants/room-phrases";
import type { RoomChatMessage } from "@/stores/use-room-session-store";
import { cn } from "@/lib/utils/cn";

interface PresetRoomChatProps {
  messages: RoomChatMessage[];
  onSendPhrase: (phrase: string) => void;
  showHeader?: boolean;
  className?: string;
}

/**
 * Preset-phrase-only room chat per Stage 5 & 7.
 * Free-text messaging waits until Milestone 8 (after moderation tools in Milestone 7).
 */
export function PresetRoomChat({
  messages,
  onSendPhrase,
  showHeader = true,
  className,
}: PresetRoomChatProps) {
  return (
    <section
      aria-label="Room chat"
      className={cn(
        "flex flex-col rounded-[var(--radius-lg)] bg-bg-surface p-4",
        className,
      )}
    >
      {showHeader && (
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-text-primary">Room chat</h2>
          <span className="text-xs font-medium text-text-muted">Preset phrases</span>
        </div>
      )}

      <div
        aria-live="polite"
        className="mb-3 max-h-[240px] min-h-[120px] space-y-2 overflow-y-auto rounded-[var(--radius-md)] bg-bg-raised p-3"
      >
        {messages.length === 0 ? (
          <p className="text-xs text-text-muted">Send a quick phrase below to say hello.</p>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={cn("flex flex-col", msg.isSelf ? "items-end" : "items-start")}
            >
              <span className="mb-0.5 text-[11px] font-medium text-text-muted">
                {msg.senderName} · {msg.timestampLabel}
              </span>
              <span
                className={cn(
                  "rounded-[var(--radius-md)] px-3 py-1.5 text-sm leading-5",
                  msg.isSelf
                    ? "bg-bubble-mine text-text-primary"
                    : "bg-bg-surface text-text-primary",
                )}
              >
                {msg.text}
              </span>
            </div>
          ))
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {ROOM_PRESET_PHRASES.map((phrase) => (
          <button
            key={phrase}
            type="button"
            onClick={() => onSendPhrase(phrase)}
            className="min-h-[36px] rounded-full border border-border-strong bg-transparent px-3 py-1 text-xs font-semibold text-text-primary transition-colors hover:bg-bg-raised"
          >
            {phrase}
          </button>
        ))}
      </div>
    </section>
  );
}

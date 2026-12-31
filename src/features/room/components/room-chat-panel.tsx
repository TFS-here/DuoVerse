"use client";

import {
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ChevronDown,
  Lock,
  MessageSquareText,
  PanelRightClose,
  SendHorizontal,
} from "lucide-react";
import { ROOM_CHAT_MAX_GRAPHEMES } from "@duoverse/contracts";
import {
  ChatMarker,
  ChatMessageGroup,
  ChatMessageRow,
  ChatScroller,
} from "@/components/shared/chat-primitives";
import { EmojiPickerPopover } from "@/features/room/components/emoji-picker-popover";
import { QUICK_REACTIONS } from "@/lib/constants/room-emojis";
import { ROOM_PRESET_PHRASES } from "@/lib/constants/room-phrases";
import { countRawGraphemes } from "@/lib/utils/unicode-text";
import type { AvatarConfig, Presence } from "@/types";
import { cn } from "@/lib/utils/cn";

export interface RoomChatEntry {
  id: string;
  senderName: string;
  text: string;
  isSelf: boolean;
  timestampLabel: string;
  kind?: "user" | "system";
  avatar?: AvatarConfig;
}

export interface RoomQuickPhraseOption {
  id: string;
  label: string;
}

const DEFAULT_PHRASE_OPTIONS: readonly RoomQuickPhraseOption[] =
  ROOM_PRESET_PHRASES.map((phrase) => ({ id: phrase, label: phrase }));

interface RoomChatPanelProps {
  messages: readonly RoomChatEntry[];
  quickPhrases?: readonly RoomQuickPhraseOption[];
  onSendPhrase: (phraseId: string, label: string) => void;
  /** When omitted or freeTextEnabled=false, the composer honestly shows that live free-text arrives with the backend update. */
  onSendText?: (text: string) => void;
  freeTextEnabled?: boolean;
  disabled?: boolean;
  peerName?: string;
  peerPresence?: Presence;
  peerAvatar?: AvatarConfig;
  showHeader?: boolean;
  inModal?: boolean;
  onCollapse?: () => void;
  className?: string;
}

interface GroupedRun {
  key: string;
  type: "system" | "messages";
  align: "start" | "end";
  items: RoomChatEntry[];
}

function buildGroupedRuns(messages: readonly RoomChatEntry[]): GroupedRun[] {
  const runs: GroupedRun[] = [];
  for (const msg of messages) {
    const isSystem = msg.kind === "system" || msg.senderName === "System";
    if (isSystem) {
      runs.push({ key: msg.id, type: "system", align: "start", items: [msg] });
      continue;
    }
    const align: "start" | "end" = msg.isSelf ? "end" : "start";
    const last = runs[runs.length - 1];
    if (
      last &&
      last.type === "messages" &&
      last.align === align &&
      last.items[0]?.senderName === msg.senderName
    ) {
      last.items.push(msg);
    } else {
      runs.push({ key: msg.id, type: "messages", align, items: [msg] });
    }
  }
  return runs;
}

/**
 * Full-height Midnight Tabletop room chat panel:
 * - Follows `shadcn/rules/chat.md` (`ChatScroller` + `ChatMarker` + `ChatMessageGroup` + `ChatMessageRow`)
 * - Combines typed messages, searchable emoji picker, 1-tap reaction bar, and built-in quick phrases
 * - Works identically in the desktop docked rail, waiting room sidebar, and mobile bottom sheet.
 */
export function RoomChatPanel({
  messages,
  quickPhrases = DEFAULT_PHRASE_OPTIONS,
  onSendPhrase,
  onSendText,
  freeTextEnabled = false,
  disabled = false,
  peerName,
  peerPresence,
  peerAvatar,
  showHeader = true,
  inModal = false,
  onCollapse,
  className,
}: RoomChatPanelProps) {
  const [draft, setDraft] = useState("");
  const [phrasesExpanded, setPhrasesExpanded] = useState(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const groupedRuns = useMemo(() => buildGroupedRuns(messages), [messages]);
  const lastMsg = messages[messages.length - 1];
  const lastMessageIsSelf = Boolean(lastMsg?.isSelf);
  const rawCount = countRawGraphemes(draft);
  const overLimit = rawCount > ROOM_CHAT_MAX_GRAPHEMES;
  const showCounter = rawCount >= 220;
  const canSendFreeText =
    freeTextEnabled &&
    !disabled &&
    Boolean(onSendText) &&
    draft.trim().length > 0 &&
    !overLimit;

  const resizeInput = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 108)}px`;
  };

  const insertEmoji = (emoji: string) => {
    const el = textareaRef.current;
    if (!el) {
      setDraft((prev) => `${prev}${emoji}`);
      return;
    }
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    const next = `${draft.slice(0, start)}${emoji}${draft.slice(end)}`;
    setDraft(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const caret = start + emoji.length;
      el.setSelectionRange(caret, caret);
      resizeInput(el);
    });
  };

  const submitDraft = () => {
    if (!canSendFreeText || !onSendText) return;
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendText(trimmed);
    setDraft("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.focus();
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitDraft();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitDraft();
    }
  };

  const presenceLabel =
    peerPresence === "online" || peerPresence === "in_match"
      ? "Online"
      : peerPresence === "offline"
        ? "Offline"
        : peerName
          ? "Connected"
          : "Room lounge";

  return (
    <section
      aria-label="Room chat"
      className={cn("flex h-full min-h-0 flex-col bg-bg-surface", className)}
    >
      {/* Header */}
      {showHeader && (
        <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-bg-raised text-primary">
              <MessageSquareText className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold leading-4 text-text-primary">
                Room chat
              </h2>
              <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] font-medium leading-3 text-text-muted">
                {peerName ? (
                  <>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        peerPresence === "offline" ? "bg-text-muted" : "bg-live",
                      )}
                    />
                    <span className="truncate">
                      {peerName} · {presenceLabel}
                    </span>
                  </>
                ) : (
                  <span>Quick phrases &amp; chat</span>
                )}
              </p>
            </div>
          </div>

          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Hide room chat"
              title="Hide chat"
              className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-sm)] text-text-muted transition-colors hover:bg-bg-raised hover:text-text-primary"
            >
              <PanelRightClose className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Scrollable Message Thread */}
      <ChatScroller
        itemCount={messages.length}
        lastMessageIsSelf={lastMessageIsSelf}
        emptyState={
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 py-8 text-center">
            <span className="grid size-10 place-items-center rounded-full border border-border-subtle bg-bg-raised text-text-muted">
              <MessageSquareText className="size-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-semibold text-text-primary">No messages yet</p>
            <p className="max-w-[24ch] text-xs leading-5 text-text-muted">
              {freeTextEnabled
                ? "Type a message, drop an emoji, or tap a quick phrase below."
                : "Send a quick phrase below to cheer each other on."}
            </p>
          </div>
        }
      >
        {groupedRuns.map((run) => {
          if (run.type === "system") {
            const msg = run.items[0]!;
            return <ChatMarker key={run.key}>{msg.text}</ChatMarker>;
          }

          return (
            <ChatMessageGroup key={run.key} align={run.align}>
              {run.items.map((msg, idx) => (
                <ChatMessageRow
                  key={msg.id}
                  text={msg.text}
                  align={run.align}
                  senderName={msg.senderName}
                  timestampLabel={msg.timestampLabel}
                  isGroupStart={idx === 0}
                  isGroupEnd={idx === run.items.length - 1}
                  avatar={msg.avatar ?? (!msg.isSelf ? peerAvatar : undefined)}
                />
              ))}
            </ChatMessageGroup>
          );
        })}
      </ChatScroller>

      {/* Docked Quick Actions & Composer */}
      <div className="shrink-0 border-t border-border-subtle bg-bg-surface">
        {/* 1-tap reaction bar + collapsible quick phrases toggle */}
        <div className="flex flex-col gap-2 px-3 pt-2.5">
          {freeTextEnabled && onSendText && (
            <div className="flex items-center justify-between gap-1">
              <div
                role="group"
                aria-label="Quick emoji reactions"
                className="dv-scroll-x flex min-w-0 items-center gap-0.5"
              >
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    disabled={disabled}
                    aria-label={`Send ${emoji} reaction`}
                    onClick={() => onSendText(emoji)}
                    className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-sm)] text-[17px] leading-none transition-[background-color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:scale-110 hover:bg-bg-raised active:scale-95 disabled:opacity-45"
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              <button
                type="button"
                aria-expanded={phrasesExpanded}
                onClick={() => setPhrasesExpanded((prev) => !prev)}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-2 text-[11px] font-semibold text-text-muted transition-colors hover:bg-bg-raised hover:text-text-primary"
              >
                <span>Phrases</span>
                <ChevronDown
                  className={cn(
                    "size-3.5 transition-transform duration-[var(--dur-fast)]",
                    phrasesExpanded && "rotate-180",
                  )}
                  aria-hidden="true"
                />
              </button>
            </div>
          )}

          {/* Built-in quick phrases horizontal rail */}
          {(phrasesExpanded || !freeTextEnabled) && (
            <div
              role="group"
              aria-label="Quick phrases"
              className="dv-scroll-x flex items-center gap-1.5 pb-0.5"
            >
              {quickPhrases.map((phrase) => (
                <button
                  key={phrase.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSendPhrase(phrase.id, phrase.label)}
                  className="min-h-[30px] shrink-0 whitespace-nowrap rounded-full border border-border-subtle bg-bg-raised px-3 text-xs font-medium text-text-secondary transition-[background-color,border-color,color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:border-border-strong hover:bg-bg-overlay hover:text-text-primary active:scale-[0.96] disabled:pointer-events-none disabled:opacity-45"
                >
                  {phrase.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Free-text composer OR honest live backend-pending banner */}
        {freeTextEnabled && onSendText ? (
          <form
            onSubmit={handleSubmit}
            className="flex flex-col gap-1.5 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2"
          >
            <div
              className={cn(
                "flex items-end gap-1 rounded-[var(--radius-md)] border bg-bg-raised p-1.5 transition-colors duration-[var(--dur-fast)] focus-within:border-[var(--info)]",
                overLimit ? "border-danger" : "border-border-strong",
              )}
            >
              <EmojiPickerPopover
                disabled={disabled}
                onSelect={insertEmoji}
                align="start"
                side="top"
                inModal={inModal}
              />

              <label htmlFor="room-chat-composer-input" className="sr-only">
                Send a room message
              </label>
              <textarea
                ref={textareaRef}
                id="room-chat-composer-input"
                rows={1}
                dir="auto"
                enterKeyHint="send"
                value={draft}
                disabled={disabled}
                onChange={(e) => {
                  setDraft(e.target.value);
                  resizeInput(e.currentTarget);
                }}
                onKeyDown={handleKeyDown}
                placeholder="Message or emoji…"
                aria-invalid={overLimit || undefined}
                className="max-h-[108px] min-h-[36px] flex-1 resize-none bg-transparent px-1.5 py-1.5 text-base leading-5 text-text-primary placeholder:text-text-muted focus:outline-none sm:text-sm"
              />

              <button
                type="submit"
                disabled={!canSendFreeText}
                aria-label="Send message"
                className={cn(
                  "grid size-9 shrink-0 place-items-center rounded-[var(--radius-sm)] transition-[background-color,color,transform,opacity] duration-[var(--dur-fast)] ease-[var(--ease-out)] active:scale-[0.94]",
                  canSendFreeText
                    ? "bg-[var(--cta-bg)] text-text-on-accent hover:bg-[var(--cta-hover)]"
                    : "bg-bg-overlay text-text-muted opacity-55",
                )}
              >
                <SendHorizontal className="size-4" aria-hidden="true" />
              </button>
            </div>

            {showCounter && (
              <div className="flex items-center justify-between px-1 text-[11px]">
                <span className={overLimit ? "font-medium text-danger" : "text-text-muted"}>
                  {overLimit ? "Keep it under 280 characters." : "Enter to send · Shift+Enter newline"}
                </span>
                <span
                  className={cn(
                    "dv-mono",
                    overLimit ? "font-semibold text-danger" : "text-text-muted",
                  )}
                >
                  {rawCount}/{ROOM_CHAT_MAX_GRAPHEMES}
                </span>
              </div>
            )}
          </form>
        ) : (
          <div className="px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2">
            <div className="flex items-center gap-2 rounded-[var(--radius-md)] border border-border-subtle bg-bg-raised/70 px-3 py-2 text-xs text-text-muted">
              <Lock className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate">
                Custom text &amp; emojis arrive next — quick phrases work live!
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/** Optional small subtle helper for inline unread badges on mobile chat triggers. */
export function RoomChatUnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="inline-grid min-w-[18px] place-items-center rounded-full bg-primary px-1 text-[10px] font-bold leading-[18px] text-text-on-accent">
      {count > 9 ? "9+" : count}
    </span>
  );
}

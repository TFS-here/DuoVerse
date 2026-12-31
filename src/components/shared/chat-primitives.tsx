"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { motion } from "framer-motion";
import { ArrowDown } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { isPureEmojiMessage } from "@/lib/constants/room-emojis";
import type { AvatarConfig } from "@/types";
import { cn } from "@/lib/utils/cn";

/**
 * Chat & Messaging primitives following shadcn `rules/chat.md`:
 * - `ChatScroller`: stick-to-bottom scroll viewport + jump-to-latest pill button
 * - `ChatMarker`: centered system notice / divider row
 * - `ChatMessageGroup` + `ChatMessageRow`: grouped bubbles with asymmetric corners
 * - Styled strictly in DuoVerse Midnight Tabletop semantic tokens.
 */

interface ChatMarkerProps {
  children: ReactNode;
  variant?: "separator" | "default";
  className?: string;
}

export function ChatMarker({
  children,
  variant = "separator",
  className,
}: ChatMarkerProps) {
  if (variant === "default") {
    return (
      <div
        role="note"
        className={cn(
          "px-2 py-1 text-center text-[11px] font-medium leading-4 text-text-muted",
          className,
        )}
      >
        {children}
      </div>
    );
  }

  return (
    <div
      role="note"
      className={cn("flex items-center gap-2.5 py-2", className)}
    >
      <span aria-hidden="true" className="h-px flex-1 bg-border-subtle" />
      <span className="max-w-[78%] truncate text-center text-[11px] font-medium leading-4 text-text-muted">
        {children}
      </span>
      <span aria-hidden="true" className="h-px flex-1 bg-border-subtle" />
    </div>
  );
}

interface ChatMessageGroupProps {
  children: ReactNode;
  align: "start" | "end";
  className?: string;
}

export function ChatMessageGroup({
  children,
  align,
  className,
}: ChatMessageGroupProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1",
        align === "end" ? "items-end" : "items-start",
        className,
      )}
    >
      {children}
    </div>
  );
}

interface ChatMessageRowProps {
  text: string;
  align: "start" | "end";
  senderName: string;
  timestampLabel: string;
  isGroupStart: boolean;
  isGroupEnd: boolean;
  avatar?: AvatarConfig;
  className?: string;
}

export function ChatMessageRow({
  text,
  align,
  senderName,
  timestampLabel,
  isGroupStart,
  isGroupEnd,
  avatar,
  className,
}: ChatMessageRowProps) {
  const isEnd = align === "end";
  const isJumbo = isPureEmojiMessage(text);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.17, ease: [0.23, 1, 0.32, 1] }}
      className={cn(
        "flex max-w-full flex-col",
        isEnd ? "items-end" : "items-start",
        className,
      )}
    >
      {!isEnd && isGroupStart && (
        <span className="mb-0.5 pl-8 text-[11px] font-semibold leading-4 text-text-secondary">
          {senderName}
        </span>
      )}

      <div className={cn("flex max-w-full items-end gap-2", isEnd && "flex-row-reverse")}>
        {!isEnd && (
          <div className="size-6 shrink-0">
            {isGroupEnd && avatar ? (
              <Avatar avatar={avatar} label={senderName} size={24} />
            ) : isGroupEnd ? (
              <span
                aria-hidden="true"
                className="grid size-6 place-items-center rounded-full border border-border-subtle bg-bg-raised text-[10px] font-bold text-text-secondary"
              >
                {senderName.slice(0, 1).toUpperCase()}
              </span>
            ) : null}
          </div>
        )}

        {isJumbo ? (
          <p
            dir="auto"
            aria-label={`${senderName}: ${text}`}
            className={cn(
              "select-text px-1 py-0.5 text-[32px] leading-10 tracking-normal",
              isEnd ? "text-right" : "text-left",
            )}
          >
            {text}
          </p>
        ) : (
          <div
            className={cn(
              "max-w-[260px] px-3 py-2 text-[14px] leading-5 text-text-primary sm:max-w-[272px]",
              isEnd
                ? "border border-[rgb(77_208_196_/_0.22)] bg-bubble-mine"
                : "border border-border-subtle bg-bg-raised",
              isEnd
                ? cn(
                    "rounded-l-[16px] rounded-r-[16px]",
                    !isGroupStart && "rounded-tr-[6px]",
                    !isGroupEnd && "rounded-br-[6px]",
                  )
                : cn(
                    "rounded-l-[16px] rounded-r-[16px]",
                    !isGroupStart && "rounded-tl-[6px]",
                    !isGroupEnd && "rounded-bl-[6px]",
                  ),
            )}
          >
            <p
              dir="auto"
              className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
            >
              {text}
            </p>
          </div>
        )}
      </div>

      {isGroupEnd && timestampLabel && (
        <span
          className={cn(
            "dv-mono mt-0.5 text-[10px] font-medium leading-4 text-text-muted",
            isEnd ? "pr-1" : "pl-8",
          )}
        >
          {timestampLabel}
        </span>
      )}
    </motion.div>
  );
}

interface ChatScrollerProps {
  /** Monotonic message count used to trigger stick-to-bottom checks. */
  itemCount: number;
  /** Latest message came from self — always snap to bottom. */
  lastMessageIsSelf: boolean;
  children: ReactNode;
  emptyState?: ReactNode;
  className?: string;
}

export function ChatScroller({
  itemCount,
  lastMessageIsSelf,
  children,
  emptyState,
  className,
}: ChatScrollerProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const prevCountRef = useRef(0);
  const [unseenCount, setUnseenCount] = useState(0);

  const scrollToLatest = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    isNearBottomRef.current = true;
    setUnseenCount(0);
  }, []);

  const handleScroll = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance < 72;
    isNearBottomRef.current = near;
    if (near) {
      setUnseenCount(0);
    }
  }, []);

  useEffect(() => {
    const prev = prevCountRef.current;
    prevCountRef.current = itemCount;

    if (itemCount === 0) return;
    if (prev === 0) {
      const id = window.requestAnimationFrame(() => scrollToLatest("instant"));
      return () => window.cancelAnimationFrame(id);
    }
    if (itemCount <= prev) return;

    if (lastMessageIsSelf || isNearBottomRef.current) {
      const id = window.requestAnimationFrame(() => scrollToLatest("smooth"));
      return () => window.cancelAnimationFrame(id);
    }

    const added = itemCount - prev;
    const id = window.requestAnimationFrame(() =>
      setUnseenCount((curr) => curr + added),
    );
    return () => window.cancelAnimationFrame(id);
  }, [itemCount, lastMessageIsSelf, scrollToLatest]);

  return (
    <div className={cn("relative flex min-h-0 flex-1 flex-col", className)}>
      <div
        ref={viewportRef}
        onScroll={handleScroll}
        aria-live="polite"
        aria-relevant="additions"
        className="dv-scroll-y flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-3"
      >
        {itemCount === 0 ? emptyState : children}
        <div ref={endRef} className="h-px shrink-0" />
      </div>

      {unseenCount > 0 && (
        <button
          type="button"
          onClick={() => scrollToLatest("smooth")}
          className="absolute bottom-3 left-1/2 inline-flex min-h-[32px] -translate-x-1/2 items-center gap-1.5 rounded-full border border-[rgb(240_164_77_/_0.35)] bg-bg-overlay px-3 text-xs font-semibold text-text-primary shadow-overlay-panel transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:bg-bg-raised active:scale-[0.96]"
        >
          <ArrowDown className="size-3.5 text-primary" aria-hidden="true" />
          <span>
            {unseenCount === 1 ? "1 new message" : `${unseenCount} new messages`}
          </span>
        </button>
      )}
    </div>
  );
}

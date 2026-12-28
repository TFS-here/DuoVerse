"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  Bell,
  BellOff,
  EyeOff,
  Flag,
  Lock,
  MoreVertical,
  RefreshCw,
  ShieldAlert,
  User,
} from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { ErrorState } from "@/components/shared/error-state";
import { ReportDialog } from "@/components/shared/report-dialog";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  MessageBubble,
  OutgoingAttemptBubble,
} from "@/features/messaging/components/message-bubble";
import { MessageComposer } from "@/features/messaging/components/message-composer";
import {
  useConversationDetailQuery,
  useCurrentMessagingUid,
  useMarkConversationReadMutation,
  useMessagesInfiniteQuery,
  useSendMessageController,
  useUpdateConversationPrefsMutation,
} from "@/features/messaging/hooks/use-messaging-queries";
import {
  applyConversationTombstoneToCache,
  flattenMessagePages,
} from "@/features/messaging/messaging-cache";
import {
  computeUnreadSeparatorIndex,
  formatPresenceLabel,
  groupMessagesForDisplay,
  isMutedActive,
  mapMessagingError,
  type OutgoingMessageAttempt,
} from "@/features/messaging/messaging-logic";
import { resyncConversationOverSocket } from "@/features/messaging/messaging-resync";
import { useQueryClient } from "@tanstack/react-query";
import { DuoVerseApiError } from "@/lib/api/client";
import { submitReportWithApi } from "@/lib/api/social";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { getRealtimeSocket } from "@/lib/socket/client";
import { useDevMockStore } from "@/stores/use-dev-mock-store";
import { useMessagingUiStore } from "@/stores/use-messaging-ui-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import type { Presence } from "@/types";

interface ConversationViewProps {
  conversationId: string;
  offline: boolean;
}

const NEAR_BOTTOM_PX = 120;
const EMPTY_OUTBOX: OutgoingMessageAttempt[] = [];

export function ConversationView({ conversationId, offline }: ConversationViewProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const selfUid = useCurrentMessagingUid();
  const pushToast = useToastStore((s) => s.push);

  const showBanglaSample = useDevMockStore((s) => s.showBanglaSample);
  const mockDirectory = useSocialStore((s) => s.directory);
  const mockRelationships = useSocialStore((s) => s.relationships);
  const mockSubmitReport = useSocialStore((s) => s.submitReport);
  const livePresence = useRealtimeStore((s) => s.presenceByUid);
  const socketStatus = useRealtimeStore((s) => s.connectionStatus);

  const isRemoved = useMessagingUiStore((s) => conversationId in s.removedConversationIds);
  const markConversationRemoved = useMessagingUiStore((s) => s.markConversationRemoved);
  const draft = useMessagingUiStore((s) => s.draftByConversation[conversationId] ?? "");
  const setDraft = useMessagingUiStore((s) => s.setDraft);
  const outbox = useMessagingUiStore((s) => s.outboxByConversation[conversationId] ?? EMPTY_OUTBOX);
  const removeOutboxAttempt = useMessagingUiStore((s) => s.removeOutboxAttempt);
  const mockChatRestricted = useMessagingUiStore((s) => s.mockChatRestricted);

  const detailQuery = useConversationDetailQuery(conversationId);
  const messagesQuery = useMessagesInfiniteQuery(conversationId);
  const markReadMutation = useMarkConversationReadMutation();
  const prefsMutation = useUpdateConversationPrefsMutation();
  const { sendNewMessage, retryAttempt } = useSendMessageController(conversationId);

  const [menuOpen, setMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [chatRestrictedFromErr, setChatRestrictedFromErr] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  const scrollRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const initialScrolledForRef = useRef<string | null>(null);
  const prevScrollSnapshotRef = useRef<{ height: number; top: number } | null>(null);
  const lastMarkedReadIdRef = useRef<string | null>(null);
  const lastSeenIncomingByConvRef = useRef<Record<string, string>>({});
  const [entryLastRead, setEntryLastRead] = useState<{ conversationId: string; seq: number } | null>(null);

  const detail = detailQuery.data ?? null;
  const messages = useMemo(() => flattenMessagePages(messagesQuery.data), [messagesQuery.data]);
  const grouped = useMemo(
    () => groupMessagesForDisplay(messages, selfUid),
    [messages, selfUid],
  );
  const outboxStateKey = outbox.map((a) => `${a.idempotencyKey}:${a.state}:${a.attempts}`).join("|");

  // Snapshot initial `lastReadSeq` once per conversation visit so the "New" unread divider
  // stays visible during this read session even after mark-as-read clears the server badge.
  if (detail && entryLastRead?.conversationId !== conversationId) {
    setEntryLastRead({ conversationId, seq: detail.lastReadSeq });
  }
  const dividerLastReadSeq =
    entryLastRead?.conversationId === conversationId
      ? entryLastRead.seq
      : (detail?.lastReadSeq ?? 0);

  // Mutual read-receipts rule: server omits `peerLastReadSeq` whenever either side disables it.
  const allowReadReceipt = detail?.peerLastReadSeq !== undefined;
  const unreadSepIdx = useMemo(
    () => (detail ? computeUnreadSeparatorIndex(messages, selfUid, dividerLastReadSeq) : -1),
    [detail, dividerLastReadSeq, messages, selfUid],
  );

  // Tombstone immediately when REST returns 404 CONVERSATION_NOT_FOUND.
  useEffect(() => {
    const err = detailQuery.error ?? messagesQuery.error;
    if (err instanceof DuoVerseApiError) {
      const mapped = mapMessagingError(err.details);
      if (mapped.marksRemoved && !isRemoved) {
        markConversationRemoved(conversationId);
        applyConversationTombstoneToCache(queryClient, conversationId);
      }
      if (mapped.requiresAuth) {
        useRealtimeStore.getState().setRevokedReason("session_expired");
      }
    }
  }, [conversationId, detailQuery.error, isRemoved, markConversationRemoved, messagesQuery.error, queryClient]);

  // Mark latest incoming message read once after initial unread snapshot is captured.
  useEffect(() => {
    if (!detail || isRemoved || offline || messages.length === 0) return;
    if (entryLastRead?.conversationId !== conversationId) return;
    const latestIncoming = [...messages].reverse().find((m) => m.senderUid !== selfUid);
    if (!latestIncoming) return;
    if (latestIncoming.seq <= detail.lastReadSeq) return;
    if (lastMarkedReadIdRef.current === latestIncoming.id) return;
    lastMarkedReadIdRef.current = latestIncoming.id;
    markReadMutation.mutate({ conversationId, lastReadMessageId: latestIncoming.id });
  }, [conversationId, detail, entryLastRead, isRemoved, markReadMutation, messages, offline, selfUid]);

  // Gentle screen-reader announcement for newly arrived incoming messages (never leaks body in logs).
  useEffect(() => {
    if (messages.length === 0 || !detail) return;
    const last = messages[messages.length - 1]!;
    if (last.senderUid === selfUid) return;
    const seen = lastSeenIncomingByConvRef.current[conversationId];
    if (!seen) {
      lastSeenIncomingByConvRef.current[conversationId] = last.id;
      return;
    }
    if (seen !== last.id) {
      lastSeenIncomingByConvRef.current[conversationId] = last.id;
      setLiveAnnouncement(`New message from ${detail.peer.nickname}`);
    }
  }, [conversationId, detail, messages, selfUid]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    nearBottomRef.current = true;
    setShowJumpToLatest(false);
  }, []);

  // Preserve exact scroll offset after prepending older paginated messages.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const snapshot = prevScrollSnapshotRef.current;
    if (el && snapshot) {
      const delta = el.scrollHeight - snapshot.height;
      el.scrollTop = snapshot.top + delta;
      prevScrollSnapshotRef.current = null;
      return;
    }
    if (!el || messages.length === 0) return;
    if (initialScrolledForRef.current !== conversationId) {
      initialScrolledForRef.current = conversationId;
      scrollToBottom("auto");
      return;
    }
    if (nearBottomRef.current) {
      scrollToBottom("auto");
    } else {
      setShowJumpToLatest(true);
    }
  }, [conversationId, messages.length, outboxStateKey, scrollToBottom]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance <= NEAR_BOTTOM_PX;
    nearBottomRef.current = near;
    if (near && showJumpToLatest) setShowJumpToLatest(false);
  };

  const handleLoadOlder = async () => {
    if (!messagesQuery.hasNextPage || messagesQuery.isFetchingNextPage) return;
    const el = scrollRef.current;
    if (el) {
      prevScrollSnapshotRef.current = { height: el.scrollHeight, top: el.scrollTop };
    }
    await messagesQuery.fetchNextPage();
  };

  const handleManualResync = async () => {
    if (isMockMode) {
      await detailQuery.refetch();
      await messagesQuery.refetch();
      return;
    }
    setResyncing(true);
    try {
      await resyncConversationOverSocket({
        socket: getRealtimeSocket(),
        queryClient,
        conversationId,
        selfUid,
      });
    } finally {
      setResyncing(false);
    }
  };

  const handleSend = async (rawBody: string) => {
    nearBottomRef.current = true;
    const res = await sendNewMessage(rawBody);
    if (!res.ok && "error" in res && res.error?.code === "CHAT_RESTRICTED") {
      setChatRestrictedFromErr(true);
    }
    return res;
  };

  const handleToggleMute = async () => {
    if (!detail) return;
    const currentlyMuted = isMutedActive(detail.mutedUntilIso);
    try {
      await prefsMutation.mutateAsync({ conversationId, patch: { muted: !currentlyMuted } });
      pushToast(currentlyMuted ? "Conversation unmuted" : "Conversation muted", "success");
    } catch {
      pushToast("Couldn’t update mute preference.", "error");
    } finally {
      setMenuOpen(false);
    }
  };

  const handleHideConversation = async () => {
    try {
      await prefsMutation.mutateAsync({ conversationId, patch: { hidden: true } });
      pushToast("Conversation hidden from inbox", "info");
      setMenuOpen(false);
      router.push(ROUTES.messages);
    } catch {
      pushToast("Couldn’t hide conversation.", "error");
      setMenuOpen(false);
    }
  };

  const peerPresence: Presence | undefined = useMemo(() => {
    if (!detail) return undefined;
    if (isMockMode) {
      const entry = mockDirectory[detail.peer.uid];
      if (!entry || entry.blockedMe || mockRelationships[detail.peer.uid] === "blocked") {
        return undefined;
      }
      return entry.presence;
    }
    return livePresence[detail.peer.uid];
  }, [detail, livePresence, mockDirectory, mockRelationships]);

  const peerNickname = useMemo(() => {
    if (!detail) return "";
    if (!isMockMode || !showBanglaSample) return detail.peer.nickname;
    if (detail.peer.nickname === "Nusrat") return "নুসরাত Nusrat";
    if (detail.peer.nickname === "Rafi") return "রাফি Rafi";
    if (detail.peer.nickname === "Sadia") return "সাদিয়া Sadia";
    if (detail.peer.nickname === "Arif") return "আরিফ Arif";
    return detail.peer.nickname;
  }, [detail, showBanglaSample]);

  const isDuo = detail && isMockMode && mockRelationships[detail.peer.uid] === "duo";
  const muted = isMutedActive(detail?.mutedUntilIso);
  const chatRestricted = chatRestrictedFromErr || (isMockMode && mockChatRestricted);

  // Uniform non-enumerating unavailable state for removed, blocked, or missing conversations.
  if (isRemoved) {
    return (
      <section
        aria-label="Conversation unavailable"
        className="flex h-full flex-col items-center justify-center p-6 text-center"
      >
        <div className="grid h-14 w-14 place-items-center rounded-full bg-bg-raised text-text-muted">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-lg font-bold text-text-primary">
          This conversation isn’t available
        </h2>
        <p className="mt-1.5 max-w-[38ch] text-sm text-text-secondary">
          It may have been removed or you may no longer have access to it.
        </p>
        <Button asChild variant="secondary" className="mt-5">
          <Link href={ROUTES.messages}>Back to messages</Link>
        </Button>
      </section>
    );
  }

  if (detailQuery.isLoading || messagesQuery.isLoading) {
    return (
      <section
        aria-busy="true"
        aria-label="Loading conversation"
        className="flex h-full flex-col"
      >
        <div className="flex h-[68px] items-center gap-3 border-b border-border-subtle px-4">
          <div className="h-10 w-10 rounded-full bg-bg-raised" />
          <div className="space-y-2">
            <div className="h-4 w-28 rounded bg-bg-raised" />
            <div className="h-3 w-20 rounded bg-bg-raised" />
          </div>
        </div>
        <div className="flex-1 space-y-4 p-4">
          <div className="h-12 w-3/5 rounded-[18px] bg-bg-raised" />
          <div className="ml-auto h-12 w-1/2 rounded-[18px] bg-bubble-mine/40" />
          <div className="h-16 w-2/3 rounded-[18px] bg-bg-raised" />
        </div>
      </section>
    );
  }

  if (detailQuery.isError || messagesQuery.isError || !detail) {
    const err = detailQuery.error ?? messagesQuery.error;
    const msg =
      err instanceof DuoVerseApiError
        ? mapMessagingError(err.details).message
        : "Couldn’t load this conversation right now.";
    return (
      <div className="flex h-full flex-col items-center justify-center p-6">
        <ErrorState
          message={msg}
          onRetry={() => {
            void detailQuery.refetch();
            void messagesQuery.refetch();
          }}
        />
      </div>
    );
  }

  const presenceCaption =
    peerPresence === "in_match"
      ? "In a match"
      : peerPresence === "in_voice"
        ? "In voice"
        : peerPresence === "online"
          ? "Online"
          : peerPresence === "offline"
            ? "Offline"
            : null;

  return (
    <section aria-label={`Conversation with ${peerNickname}`} className="relative flex h-full min-h-0 flex-col">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Header */}
      <header className="flex min-h-[68px] shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-bg-surface px-3 py-2.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href={ROUTES.messages}
            aria-label="Back to conversations"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-text-secondary hover:bg-bg-raised hover:text-text-primary md:hidden"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </Link>

          <Link
            href={ROUTES.playerProfile(detail.peer.uid)}
            className="flex min-w-0 items-center gap-3 rounded-[var(--radius-md)] py-1 pr-2 hover:bg-bg-raised/60"
          >
            <Avatar
              avatar={detail.peer.avatar}
              label={peerPresence ? `${peerNickname} (${formatPresenceLabel(peerPresence)})` : peerNickname}
              size={40}
              presence={peerPresence}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-base font-bold leading-5 text-text-primary">
                  {peerNickname}
                </h2>
                {isDuo && (
                  <span className="shrink-0 rounded-full bg-duo px-2 py-0.5 text-[11px] font-bold leading-4 text-text-on-accent">
                    Duo
                  </span>
                )}
                {muted && (
                  <BellOff className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-label="Muted" />
                )}
              </div>
              <p className="flex items-center gap-1.5 truncate text-xs text-text-muted">
                {presenceCaption && <span className="whitespace-nowrap">{presenceCaption}</span>}
                {presenceCaption && (
                  <span aria-hidden="true" className="hidden sm:inline">
                    ·
                  </span>
                )}
                <span className="dv-mono hidden whitespace-nowrap sm:inline">
                  {detail.peer.uid}
                </span>
              </p>
            </div>
          </Link>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!isMockMode && socketStatus !== "connected" && (
            <IconButton
              label="Sync messages"
              onClick={() => void handleManualResync()}
              disabled={resyncing}
            >
              <RefreshCw
                className={resyncing ? "h-5 w-5 animate-spin text-warning" : "h-5 w-5 text-warning"}
                aria-hidden="true"
              />
            </IconButton>
          )}

          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger asChild>
              <IconButton label="Conversation options" aria-expanded={menuOpen}>
                <MoreVertical className="h-5 w-5" aria-hidden="true" />
              </IconButton>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={6} className="w-[220px] p-1.5">
              <button
                type="button"
                onClick={() => void handleToggleMute()}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 text-left text-sm font-medium text-text-primary hover:bg-bg-raised"
              >
                {muted ? (
                  <Bell className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                ) : (
                  <BellOff className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                )}
                <span>{muted ? "Unmute conversation" : "Mute conversation"}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleHideConversation()}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 text-left text-sm font-medium text-text-primary hover:bg-bg-raised"
              >
                <EyeOff className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                <span>Hide from inbox</span>
              </button>

              <Link
                href={ROUTES.playerProfile(detail.peer.uid)}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 text-left text-sm font-medium text-text-primary hover:bg-bg-raised"
              >
                <User className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                <span>View profile</span>
              </Link>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setReportOpen(true);
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 text-left text-sm font-medium text-danger hover:bg-bg-raised"
              >
                <Flag className="h-4 w-4" aria-hidden="true" />
                <span>Report player</span>
              </button>
            </PopoverContent>
          </Popover>
        </div>
      </header>

      {/* Subtle mutual read-receipt privacy note */}
      {!allowReadReceipt && (
        <div className="flex shrink-0 items-center justify-center gap-1.5 border-b border-border-subtle bg-bg-raised/40 px-4 py-1.5 text-[11px] text-text-muted">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Read receipts are turned off for this chat.</span>
        </div>
      )}

      {/* Scrollable Message Viewport */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5 [scrollbar-color:var(--border-subtle)_transparent] [scrollbar-width:thin]"
      >
        {messagesQuery.hasNextPage && (
          <div className="mb-4 flex justify-center">
            <Button
              size="sm"
              variant="secondary"
              loading={messagesQuery.isFetchingNextPage}
              onClick={() => void handleLoadOlder()}
            >
              Load older messages
            </Button>
          </div>
        )}

        {messages.length === 0 && outbox.length === 0 ? (
          <div className="flex h-full min-h-[200px] flex-col items-center justify-center text-center">
            <p className="text-sm font-medium text-text-secondary">
              No messages yet with {peerNickname}.
            </p>
            <p className="mt-1 text-xs text-text-muted">
              Text-only chat — Bangla, English, and emoji are all welcome.
            </p>
          </div>
        ) : (
          <div role="log" aria-label="Message history" aria-relevant="additions text">
            {grouped.map((entry, idx) => (
              <div key={entry.message.id}>
                {entry.showDayHeader && (
                  <div className="my-4 flex items-center justify-center">
                    <span className="rounded-full bg-bg-raised px-3 py-1 text-[11px] font-semibold text-text-muted">
                      {entry.dayLabel}
                    </span>
                  </div>
                )}

                {idx === unreadSepIdx && (
                  <div
                    role="separator"
                    aria-label="Unread messages"
                    className="my-3 flex items-center gap-3 text-[11px] font-semibold text-primary"
                  >
                    <span className="h-px flex-1 bg-primary/40" aria-hidden="true" />
                    <span>New</span>
                    <span className="h-px flex-1 bg-primary/40" aria-hidden="true" />
                  </div>
                )}

                <MessageBubble
                  message={entry.message}
                  isMine={entry.isMine}
                  isGroupStart={entry.isGroupStart}
                  isGroupEnd={entry.isGroupEnd}
                  peerNickname={peerNickname}
                  allowReadReceipt={allowReadReceipt}
                />
              </div>
            ))}

            {outbox.map((attempt) => (
              <OutgoingAttemptBubble
                key={attempt.idempotencyKey}
                attempt={attempt}
                onRetry={(item) => void retryAttempt(item)}
                onDiscard={(key) => removeOutboxAttempt(conversationId, key)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Jump-to-latest pill when scrolled up */}
      {showJumpToLatest && (
        <div className="pointer-events-none absolute bottom-[84px] right-4 z-10 sm:bottom-[88px]">
          <button
            type="button"
            onClick={() => scrollToBottom("smooth")}
            className="pointer-events-auto inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-border-strong bg-bg-overlay px-3.5 text-xs font-semibold text-text-primary shadow-overlay-panel hover:bg-bg-raised"
          >
            <ArrowDown className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            New messages
          </button>
        </div>
      )}

      <MessageComposer
        value={draft}
        onChange={(next) => setDraft(conversationId, next)}
        onSend={handleSend}
        readOnly={detail.readOnly}
        chatRestricted={chatRestricted}
        offline={offline}
        placeholder={`Message ${peerNickname}…`}
      />

      <ReportDialog
        open={reportOpen}
        targetName={peerNickname}
        targetUid={detail.peer.uid}
        onClose={() => setReportOpen(false)}
        onSubmit={async ({ reason, note, alsoBlock }) => {
          if (isMockMode) {
            mockSubmitReport({ targetUid: detail.peer.uid, reason, note, alsoBlock });
            if (alsoBlock) {
              markConversationRemoved(conversationId);
              applyConversationTombstoneToCache(queryClient, conversationId);
            }
            pushToast(
              alsoBlock ? `Report sent and ${peerNickname} blocked (mock preview)` : "Report sent (mock preview)",
              "success",
            );
            setReportOpen(false);
            return;
          }
          try {
            await submitReportWithApi({ targetUid: detail.peer.uid, reason, note, alsoBlock });
            if (alsoBlock) {
              markConversationRemoved(conversationId);
              applyConversationTombstoneToCache(queryClient, conversationId);
            }
            pushToast(
              alsoBlock ? `Report sent and ${peerNickname} blocked` : "Report sent",
              "success",
            );
          } catch {
            pushToast("Couldn’t submit report right now.", "error");
          } finally {
            setReportOpen(false);
          }
        }}
      />
    </section>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { MessageSquare, ShieldAlert } from "lucide-react";
import { MockNotice } from "@/components/shared/mock-notice";
import { Button } from "@/components/ui/button";
import { ConversationList } from "@/features/messaging/components/conversation-list";
import { ConversationView } from "@/features/messaging/components/conversation-view";
import { NewConversationDialog } from "@/features/messaging/components/new-conversation-dialog";
import {
  useConversationsQuery,
  useCurrentMessagingUid,
  useOpenConversationMutation,
} from "@/features/messaging/hooks/use-messaging-queries";
import { MESSAGING_QUERY_KEYS } from "@/features/messaging/messaging-cache";
import { mapMessagingError } from "@/features/messaging/messaging-logic";
import { useQueryClient } from "@tanstack/react-query";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { useIsVirtualKeyboardOpen } from "@/lib/hooks/use-visual-viewport";
import { useDevMockStore } from "@/stores/use-dev-mock-store";
import { useMessagingUiStore } from "@/stores/use-messaging-ui-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import { useVoiceStore } from "@/stores/use-voice-store";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { cn } from "@/lib/utils/cn";

interface MessagesWorkspaceProps {
  activeConversationId?: string;
}

/**
 * Responsive master-detail workspace for `/messages` and `/messages/[conversationId]`.
 * - Mobile (`< md`): single pane (inbox OR active thread with Back button).
 * - Desktop (`>= md`): split pane (`inbox | conversation`).
 * Reuses the single `AppShell` Socket.IO connection; never creates a second socket.
 */
export function MessagesWorkspace({ activeConversationId }: MessagesWorkspaceProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const selfUid = useCurrentMessagingUid();
  const pushToast = useToastStore((s) => s.push);
  const keyboardOpen = useIsVirtualKeyboardOpen();

  const simulateOffline = useDevMockStore((s) => s.simulateOffline);
  const mockRelationships = useSocialStore((s) => s.relationships);
  const revokedReason = useRealtimeStore((s) => s.revokedReason);
  const inParty = useVoiceStore((s) => s.inParty);
  const activeRoom = useInviteBannerStore((s) => s.activeRoom);
  const setActiveConversationId = useMessagingUiStore((s) => s.setActiveConversationId);
  const mockChatRestricted = useMessagingUiStore((s) => s.mockChatRestricted);
  const setMockChatRestricted = useMessagingUiStore((s) => s.setMockChatRestricted);
  const mockFailNextSend = useMessagingUiStore((s) => s.mockFailNextSend);
  const setMockFailNextSend = useMessagingUiStore((s) => s.setMockFailNextSend);

  const [browserOffline, setBrowserOffline] = useState(false);
  const [newDialogOpen, setNewDialogOpen] = useState(false);

  const inboxQuery = useConversationsQuery(true);
  const openMutation = useOpenConversationMutation();

  useEffect(() => {
    setActiveConversationId(activeConversationId ?? null);
    return () => setActiveConversationId(null);
  }, [activeConversationId, setActiveConversationId]);

  useEffect(() => {
    const sync = () => setBrowserOffline(typeof navigator !== "undefined" && !navigator.onLine);
    sync();
    window.addEventListener("offline", sync);
    window.addEventListener("online", sync);
    return () => {
      window.removeEventListener("offline", sync);
      window.removeEventListener("online", sync);
    };
  }, []);

  // In mock mode, refresh inbox & thread queries whenever friendships/blocks change.
  useEffect(() => {
    if (!isMockMode) return;
    void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.all });
  }, [mockRelationships, queryClient]);

  const offline = simulateOffline || browserOffline;
  const hasBottomBar = (inParty || Boolean(activeRoom)) && !keyboardOpen;

  const handleSelectFriend = async (peerUid: string) => {
    try {
      const detail = await openMutation.mutateAsync(peerUid);
      setNewDialogOpen(false);
      router.push(ROUTES.conversation(detail.id));
    } catch (err) {
      const mapped =
        err instanceof DuoVerseApiError
          ? mapMessagingError(err.details)
          : mapMessagingError({});
      pushToast(mapped.message, "error");
    }
  };

  const inboxErrorMessage =
    inboxQuery.error instanceof DuoVerseApiError
      ? mapMessagingError(inboxQuery.error.details).message
      : undefined;

  return (
    <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-3">
      {!isMockMode && revokedReason && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-danger/60 bg-bg-surface px-4 py-3 text-sm text-danger"
        >
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Your session expired. Sign in again to keep messaging.</span>
          </div>
          <Button asChild size="sm" variant="secondary">
            <Link href={ROUTES.login}>Sign in</Link>
          </Button>
        </div>
      )}

      {isMockMode && (
        <div
          className={cn(
            "flex-wrap items-center justify-between gap-2",
            activeConversationId ? "hidden md:flex" : "flex",
          )}
        >
          <MockNotice
            className="flex-1"
            message="Mock messaging preview — conversations, Bangla/Unicode rendering, pagination, retry idempotency, mute/hide, and unfriend/block policies run locally in memory. No backend calls are made while NEXT_PUBLIC_API_MODE=mock."
          />
          {process.env.NODE_ENV === "development" && (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5" data-dev-only="true">
              <button
                type="button"
                aria-pressed={mockFailNextSend}
                onClick={() => setMockFailNextSend(!mockFailNextSend)}
                className={cn(
                  "min-h-[36px] rounded-[var(--radius-sm)] border border-dashed border-border-strong px-2.5 text-xs font-medium",
                  mockFailNextSend ? "bg-bg-raised text-warning" : "text-text-muted hover:text-text-primary",
                )}
              >
                Fail next send: {mockFailNextSend ? "On" : "Off"}
              </button>
              <button
                type="button"
                aria-pressed={mockChatRestricted}
                onClick={() => setMockChatRestricted(!mockChatRestricted)}
                className={cn(
                  "min-h-[36px] rounded-[var(--radius-sm)] border border-dashed border-border-strong px-2.5 text-xs font-medium",
                  mockChatRestricted ? "bg-bg-raised text-danger" : "text-text-muted hover:text-text-primary",
                )}
              >
                Restrict chat: {mockChatRestricted ? "On" : "Off"}
              </button>
            </div>
          )}
        </div>
      )}

      <div
        className={cn(
          "grid grid-cols-1 overflow-hidden rounded-[var(--radius-xl)] border border-border-subtle bg-bg-surface md:grid-cols-[minmax(272px,336px)_minmax(0,1fr)]",
          isMockMode
            ? activeConversationId
              ? hasBottomBar
                ? "h-[max(320px,calc(100dvh-var(--topbar)-var(--banner-offset)-var(--tabs)-var(--activity)-env(safe-area-inset-bottom)-36px))] md:h-[max(440px,calc(100dvh-var(--topbar)-var(--banner-offset)-var(--activity)-188px))]"
                : "h-[max(360px,calc(100dvh-var(--topbar)-var(--banner-offset)-var(--tabs)-env(safe-area-inset-bottom)-36px))] md:h-[max(460px,calc(100dvh-var(--topbar)-var(--banner-offset)-188px))]"
              : hasBottomBar
                ? "h-[max(320px,calc(100dvh-var(--topbar)-var(--banner-offset)-var(--tabs)-var(--activity)-env(safe-area-inset-bottom)-164px))] md:h-[max(440px,calc(100dvh-var(--topbar)-var(--banner-offset)-var(--activity)-188px))]"
                : "h-[max(360px,calc(100dvh-var(--topbar)-var(--banner-offset)-var(--tabs)-env(safe-area-inset-bottom)-164px))] md:h-[max(460px,calc(100dvh-var(--topbar)-var(--banner-offset)-188px))]"
            : hasBottomBar
              ? "h-[max(320px,calc(100dvh-var(--topbar)-var(--banner-offset)-var(--tabs)-var(--activity)-env(safe-area-inset-bottom)-40px))] md:h-[max(440px,calc(100dvh-var(--topbar)-var(--banner-offset)-var(--activity)-112px))]"
              : "h-[max(360px,calc(100dvh-var(--topbar)-var(--banner-offset)-var(--tabs)-env(safe-area-inset-bottom)-40px))] md:h-[max(460px,calc(100dvh-var(--topbar)-var(--banner-offset)-112px))]",
        )}
      >
        {/* Left Inbox Pane: hidden on mobile when inside a conversation */}
        <div
          className={cn(
            "min-h-0 flex-col",
            activeConversationId ? "hidden md:flex" : "flex",
          )}
        >
          <ConversationList
            items={inboxQuery.items}
            activeConversationId={activeConversationId ?? null}
            totalUnread={inboxQuery.totalUnread}
            selfUid={selfUid}
            isLoading={inboxQuery.isLoading}
            isError={inboxQuery.isError}
            errorMessage={inboxErrorMessage}
            hasNextPage={Boolean(inboxQuery.hasNextPage)}
            isFetchingNextPage={inboxQuery.isFetchingNextPage}
            offline={offline}
            onRetry={() => void inboxQuery.refetch()}
            onLoadMore={() => void inboxQuery.fetchNextPage()}
            onNewMessage={() => setNewDialogOpen(true)}
          />
        </div>

        {/* Right Conversation Pane: hidden on mobile when browsing inbox */}
        <div
          className={cn(
            "min-h-0 min-w-0 flex-col",
            activeConversationId ? "flex" : "hidden md:flex",
          )}
        >
          {activeConversationId ? (
            <ConversationView conversationId={activeConversationId} offline={offline} />
          ) : (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <div className="grid h-14 w-14 place-items-center rounded-full bg-bg-raised text-primary">
                <MessageSquare className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-text-primary">
                Pick a chat or start a new one
              </h2>
              <p className="mt-1.5 max-w-[40ch] text-sm text-text-secondary">
                1:1 text messaging with accepted friends and your Duo. Bangla, English, and emoji
                are supported safely.
              </p>
              <Button className="mt-5" onClick={() => setNewDialogOpen(true)}>
                New message
              </Button>
            </div>
          )}
        </div>
      </div>

      <NewConversationDialog
        open={newDialogOpen}
        opening={openMutation.isPending}
        onClose={() => setNewDialogOpen(false)}
        onSelectFriend={(uid) => void handleSelectFriend(uid)}
      />
    </div>
  );
}

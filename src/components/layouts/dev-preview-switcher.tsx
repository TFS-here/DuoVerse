"use client";

import { useState } from "react";
import { env } from "@/lib/env";
import {
  MOCK_BANGLA_NAME_OVERRIDES,
  MOCK_INCOMING_INVITE,
  MOCK_PARTY_MEMBERS_RETURNING,
} from "@/mocks/fixtures/home";
import { useDevMockStore, type HomePreviewMode } from "@/stores/use-dev-mock-store";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useOverlayStore } from "@/stores/use-overlay-store";
import { useVoiceStore } from "@/stores/use-voice-store";
import { cn } from "@/lib/utils/cn";

const MODES: Array<{ value: HomePreviewMode; label: string }> = [
  { value: "returning", label: "Returning player" },
  { value: "new", label: "New player" },
  { value: "loading", label: "Loading" },
  { value: "error", label: "Section error" },
];

/**
 * Dev-only preview state control (explicitly not part of the product UI).
 * Only rendered in development with NEXT_PUBLIC_ENABLE_DEV_CONTROLS !== "false".
 */
export function DevPreviewSwitcher() {
  const [open, setOpen] = useState(false);

  const previewMode = useDevMockStore((s) => s.previewMode);
  const simulateOffline = useDevMockStore((s) => s.simulateOffline);
  const showBanglaSample = useDevMockStore((s) => s.showBanglaSample);
  const setPreviewMode = useDevMockStore((s) => s.setPreviewMode);
  const setSimulateOffline = useDevMockStore((s) => s.setSimulateOffline);
  const setShowBanglaSample = useDevMockStore((s) => s.setShowBanglaSample);

  const showInvite = useInviteBannerStore((s) => s.showInvite);
  const dismissInvite = useInviteBannerStore((s) => s.dismissInvite);
  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const clearFriendInvites = useInviteBannerStore((s) => s.clearFriendInvites);
  const closePopover = useOverlayStore((s) => s.closePopover);
  const inParty = useVoiceStore((s) => s.inParty);
  const seedMockParty = useVoiceStore((s) => s.seedMockParty);
  const leaveParty = useVoiceStore((s) => s.leaveParty);

  if (!env.enableDevControls) return null;

  const getPartyMembers = (bangla: boolean) =>
    MOCK_PARTY_MEMBERS_RETURNING.map((member, index) => ({
      ...member,
      player: {
        ...member.player,
        nickname: bangla
          ? index === 0
            ? MOCK_BANGLA_NAME_OVERRIDES.tasnim
            : MOCK_BANGLA_NAME_OVERRIDES.nusrat
          : member.player.nickname,
      },
    }));

  const handleModeChange = (mode: HomePreviewMode) => {
    setPreviewMode(mode);
    closePopover();
    dismissInvite();
    setActiveRoom(null);
    clearFriendInvites();
    if (mode === "new") {
      leaveParty();
    } else {
      seedMockParty(getPartyMembers(showBanglaSample));
    }
  };

  return (
    <div
      className="fixed bottom-[calc(var(--tabs)+var(--activity)+env(safe-area-inset-bottom)+8px)] right-2 z-[35] rounded-[var(--radius-md)] border border-dashed border-border-strong bg-bg-base text-[11px] opacity-95 sm:text-xs sm:opacity-100"
      data-dev-only="true"
    >
      {open && (
        <div className="grid gap-0.5 border-b border-dashed border-border-subtle p-1">
          <span className="px-3 py-1 text-[11px] font-medium text-text-muted">
            Dev mock switcher (not product UI)
          </span>
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              aria-pressed={previewMode === m.value}
              onClick={() => handleModeChange(m.value)}
              className={cn(
                "rounded-[6px] px-3 py-2 text-left text-text-secondary hover:bg-bg-raised hover:text-text-primary",
                previewMode === m.value && "bg-bg-raised font-semibold text-primary",
              )}
            >
              {m.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              showInvite(MOCK_INCOMING_INVITE);
              setOpen(false);
            }}
            className="rounded-[6px] px-3 py-2 text-left text-text-secondary hover:bg-bg-raised hover:text-text-primary"
          >
            Incoming invite
          </button>
          <button
            type="button"
            aria-pressed={simulateOffline}
            onClick={() => setSimulateOffline(!simulateOffline)}
            className={cn(
              "rounded-[6px] px-3 py-2 text-left text-text-secondary hover:bg-bg-raised hover:text-text-primary",
              simulateOffline && "bg-bg-raised font-semibold text-warning",
            )}
          >
            Offline banner: {simulateOffline ? "On" : "Off"}
          </button>
          <button
            type="button"
            aria-pressed={showBanglaSample}
            onClick={() => {
              const next = !showBanglaSample;
              setShowBanglaSample(next);
              if (inParty) {
                seedMockParty(getPartyMembers(next));
              }
            }}
            className={cn(
              "rounded-[6px] px-3 py-2 text-left text-text-secondary hover:bg-bg-raised hover:text-text-primary",
              showBanglaSample && "bg-bg-raised font-semibold text-info",
            )}
          >
            Bangla + EN sample: {showBanglaSample ? "On" : "Off"}
          </button>
        </div>
      )}

      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="w-full px-3 py-2 font-semibold text-text-primary hover:text-primary"
      >
        Preview states
      </button>
    </div>
  );
}

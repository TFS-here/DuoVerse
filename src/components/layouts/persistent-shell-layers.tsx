"use client";

import { usePathname } from "next/navigation";
import { ActivityBar } from "@/components/layouts/activity-bar";
import { ConnectionBanner } from "@/components/layouts/connection-banner";
import { DevPreviewSwitcher } from "@/components/layouts/dev-preview-switcher";
import { InviteBanner } from "@/components/layouts/invite-banner";
import { OverlayRoot } from "@/components/layouts/overlay-root";
import { ToastRegion } from "@/components/layouts/toast-region";
import { AnniversaryIntroOverlay } from "@/features/anniversary/components/anniversary-intro-overlay";
import { ROUTES } from "@/lib/constants/routes";
import { useIsVirtualKeyboardOpen } from "@/lib/hooks/use-visual-viewport";
import { isFocusRoomStatus, useRoomSessionStore } from "@/stores/use-room-session-store";

/**
 * Persistent global layers mounted outside every route layout (Stage 4):
 * survives route transitions so active party voice and room return bars persist.
 * Hidden on StatusLayout routes (/suspended, /maintenance) where voice disconnects.
 */
export function PersistentShellLayers() {
  const pathname = usePathname();
  const keyboardOpen = useIsVirtualKeyboardOpen();
  const roomStatus = useRoomSessionStore((s) => s.status);

  const isStatusRoute = pathname === ROUTES.suspended || pathname === ROUTES.maintenance;
  const isAdminRoute = pathname.startsWith("/admin");
  const isHomeRoute = pathname === ROUTES.home;
  const isFocusRoute = pathname.startsWith("/room/") && isFocusRoomStatus(roomStatus);

  return (
    <>
      <ConnectionBanner />
      {!isStatusRoute && !isAdminRoute && (
        <>
          <ActivityBar hidden={keyboardOpen} compactFloating={isFocusRoute} />
          <InviteBanner />
        </>
      )}
      <OverlayRoot />
      <ToastRegion />
      <AnniversaryIntroOverlay />
      {isHomeRoute && <DevPreviewSwitcher />}
    </>
  );
}

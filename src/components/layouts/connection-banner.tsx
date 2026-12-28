"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { useDevMockStore } from "@/stores/use-dev-mock-store";

/**
 * Persistent connection banner (Stage 4).
 * Appears at top after being offline for 3 seconds (or immediately when toggled in dev preview).
 */
export function ConnectionBanner() {
  const simulateOffline = useDevMockStore((s) => s.simulateOffline);
  const [browserOffline, setBrowserOffline] = useState(false);

  useEffect(() => {
    let offlineTimer: number | undefined;

    const handleOffline = () => {
      offlineTimer = window.setTimeout(() => setBrowserOffline(true), 3_000);
    };
    const handleOnline = () => {
      if (offlineTimer !== undefined) {
        window.clearTimeout(offlineTimer);
        offlineTimer = undefined;
      }
      setBrowserOffline(false);
    };

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      handleOffline();
    }

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      if (offlineTimer !== undefined) window.clearTimeout(offlineTimer);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  const visible = simulateOffline || browserOffline;

  useEffect(() => {
    document.documentElement.style.setProperty("--banner-offset", visible ? "36px" : "0px");
    return () => {
      document.documentElement.style.setProperty("--banner-offset", "0px");
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      role="alert"
      className="fixed inset-x-0 top-0 z-[var(--z-toast)] flex h-9 items-center justify-center gap-2 bg-warning px-4 text-xs font-semibold leading-4 text-text-on-accent sm:text-sm"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="truncate">
        {simulateOffline
          ? "Simulated offline mode — actions requiring a connection are paused."
          : "You're offline. Trying to reconnect…"}
      </span>
    </div>
  );
}

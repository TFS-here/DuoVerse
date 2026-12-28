"use client";

import { useEffect, useState } from "react";

/**
 * Detects when a mobile soft keyboard shrinks the visual viewport significantly,
 * allowing AppShell to hide bottom tabs/activity bar and surface a top-bar mic button.
 */
export function useIsVirtualKeyboardOpen(): boolean {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const check = () => {
      const isNarrow = window.innerWidth < 640;
      const shrunk = window.innerHeight - viewport.height > 140;
      setIsOpen(isNarrow && shrunk);
    };

    check();
    viewport.addEventListener("resize", check);
    return () => viewport.removeEventListener("resize", check);
  }, []);

  return isOpen;
}

"use client";

import { useEffect } from "react";

interface ShortcutOptions {
  enabled: boolean;
  onFocusSearch?: () => void;
  onToggleMute?: () => void;
  onEscape?: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

/**
 * Global keyboard shortcuts per Stage 4:
 *   - "/" focuses player search
 *   - "M" toggles party mute
 *   - "Esc" closes the top non-modal popover/banner
 *
 * Respects editable fields, modifier keys (Ctrl/Cmd/Alt), and the Settings toggle.
 */
export function useGlobalShortcuts({
  enabled,
  onFocusSearch,
  onToggleMute,
  onEscape,
}: ShortcutOptions) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onEscape?.();
        return;
      }

      if (!enabled) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      if (event.key === "/" && onFocusSearch) {
        event.preventDefault();
        onFocusSearch();
        return;
      }

      if (event.key.toLowerCase() === "m" && onToggleMute) {
        event.preventDefault();
        onToggleMute();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, onFocusSearch, onToggleMute, onEscape]);
}

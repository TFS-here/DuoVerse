"use client";

import { AlertTriangle, Check, Info, X } from "lucide-react";
import { useToastStore } from "@/stores/use-toast-store";

/**
 * Toast region per Stage 3/4:
 * - Max 3 visible
 * - Errors persist until dismissed; info/success auto-dismiss after 5s
 * - Mobile: under top bar; Desktop: bottom right above ActivityBar
 */
export function ToastRegion() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed left-3 right-3 top-[calc(var(--topbar)+var(--banner-offset)+8px)] z-[var(--z-toast)] grid gap-2 sm:bottom-[calc(var(--activity)+56px)] sm:left-auto sm:right-4 sm:top-auto sm:w-[340px]"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.variant === "error" ? "alert" : "status"}
          className="pointer-events-auto flex items-center gap-2.5 rounded-[var(--radius-md)] border border-border-subtle bg-bg-overlay px-4 py-3 text-sm leading-5 text-text-primary shadow-overlay-panel"
        >
          {toast.variant === "success" && (
            <Check className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
          )}
          {toast.variant === "info" && (
            <Info className="h-5 w-5 shrink-0 text-info" aria-hidden="true" />
          )}
          {toast.variant === "error" && (
            <AlertTriangle className="h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1">{toast.message}</span>
          {toast.variant === "error" && (
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => dismiss(toast.id)}
              className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-sm)] text-text-secondary hover:bg-bg-raised hover:text-text-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

import { AlertCircle, Check, CheckCheck, Clock, RefreshCw } from "lucide-react";
import type { MessageDeliveryStatus } from "@duoverse/contracts";
import type { OutgoingAttemptState } from "@/features/messaging/messaging-logic";
import { cn } from "@/lib/utils/cn";

interface DeliveryIndicatorProps {
  status?: MessageDeliveryStatus;
  outgoingState?: OutgoingAttemptState;
  /** Strictly gates "Read" indicator to mutual `readReceipts` permission. */
  allowReadReceipt: boolean;
  className?: string;
}

/**
 * Renders strictly backend-backed delivery states (never invents statuses).
 * - Outgoing local attempt: `Sending…` / `Retrying…` / `Failed`
 * - Server-backed: `Sent` / `Delivered` / `Read` (only when `allowReadReceipt` is true)
 */
export function DeliveryIndicator({
  status,
  outgoingState,
  allowReadReceipt,
  className,
}: DeliveryIndicatorProps) {
  if (outgoingState === "sending") {
    return (
      <span
        className={cn("inline-flex items-center gap-1 text-[11px] text-text-muted", className)}
        aria-label="Sending"
      >
        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Sending…</span>
      </span>
    );
  }

  if (outgoingState === "retrying") {
    return (
      <span
        className={cn("inline-flex items-center gap-1 text-[11px] text-warning", className)}
        aria-label="Retrying"
      >
        <RefreshCw className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
        <span>Retrying…</span>
      </span>
    );
  }

  if (outgoingState === "failed") {
    return (
      <span
        className={cn("inline-flex items-center gap-1 text-[11px] font-semibold text-danger", className)}
        aria-label="Failed to send"
      >
        <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Failed</span>
      </span>
    );
  }

  const effectiveStatus: MessageDeliveryStatus =
    status === "read" && !allowReadReceipt ? "delivered" : (status ?? "sent");

  if (effectiveStatus === "read") {
    return (
      <span
        className={cn("inline-flex items-center gap-1 text-[11px] text-info", className)}
        aria-label="Read"
      >
        <CheckCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="sr-only">Read</span>
      </span>
    );
  }

  if (effectiveStatus === "delivered") {
    return (
      <span
        className={cn("inline-flex items-center gap-1 text-[11px] text-text-secondary", className)}
        aria-label="Delivered"
      >
        <CheckCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="sr-only">Delivered</span>
      </span>
    );
  }

  return (
    <span
      className={cn("inline-flex items-center gap-1 text-[11px] text-text-muted", className)}
      aria-label="Sent"
    >
      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">Sent</span>
    </span>
  );
}

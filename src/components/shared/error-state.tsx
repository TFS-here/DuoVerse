"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";

interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

/** Spec rule: explain what happened and offer Retry. */
export function ErrorState({
  message,
  onRetry,
  retryLabel = "Retry",
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "grid justify-items-start gap-3 rounded-[var(--radius-lg)] bg-bg-surface p-4 sm:p-5",
        className,
      )}
    >
      <p className="flex items-start gap-2 text-sm leading-5 text-danger">
        <AlertTriangle className="mt-[1px] h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </p>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}

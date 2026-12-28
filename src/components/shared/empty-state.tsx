import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

interface EmptyStateProps {
  message: string;
  action?: ReactNode;
  className?: string;
}

/** Spec rule: one clear sentence and one action. */
export function EmptyState({ message, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-start gap-3 rounded-[var(--radius-lg)] bg-bg-surface p-4 sm:p-5",
        className,
      )}
    >
      <p className="text-sm leading-5 text-text-secondary">{message}</p>
      {action}
    </div>
  );
}

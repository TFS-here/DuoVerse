import { Info } from "lucide-react";
import { cn } from "@/lib/utils/cn";

interface MockNoticeProps {
  message: string;
  className?: string;
}

/** Calm inline disclaimer clearly marking mock-backed Milestone 2 previews. */
export function MockNotice({ message, className }: MockNoticeProps) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-[var(--radius-md)] border border-border-subtle bg-bg-raised px-3.5 py-2.5 text-xs leading-5 text-text-secondary",
        className,
      )}
    >
      <Info className="mt-[2px] h-4 w-4 shrink-0 text-info" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

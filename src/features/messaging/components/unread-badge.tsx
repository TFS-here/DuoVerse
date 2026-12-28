import { cn } from "@/lib/utils/cn";

interface UnreadBadgeProps {
  count: number;
  className?: string;
}

export function UnreadBadge({ count, className }: UnreadBadgeProps) {
  if (count <= 0) return null;
  const label = count > 99 ? "99+" : String(count);
  return (
    <span
      aria-label={`${count} unread ${count === 1 ? "message" : "messages"}`}
      className={cn(
        "dv-mono inline-flex min-w-[20px] shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold leading-5 text-text-on-accent",
        className,
      )}
    >
      {label}
    </span>
  );
}

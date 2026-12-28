import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

interface SectionHeaderProps {
  id?: string;
  title: string;
  action?: ReactNode;
  className?: string;
}

export function SectionHeader({ id, title, action, className }: SectionHeaderProps) {
  return (
    <div
      className={cn("mb-3 flex flex-wrap items-center justify-between gap-2", className)}
    >
      <h2 id={id} className="text-[20px] font-bold leading-7 text-text-primary sm:text-[22px]">
        {title}
      </h2>
      {action}
    </div>
  );
}

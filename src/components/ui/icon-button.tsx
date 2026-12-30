"use client";

import * as React from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils/cn";

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: "ghost" | "filled" | "on" | "leave";
  badge?: number;
  tooltip?: string;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, variant = "ghost", badge, tooltip, className, children, type = "button", ...props }, ref) => {
    const formattedBadge = badge && badge > 99 ? "99+" : badge;

    const button = (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        className={cn(
          "relative inline-grid h-[var(--control-md)] w-[var(--control-md)] shrink-0 place-items-center rounded-[var(--radius-md)]",
          "transition-[background-color,color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)]",
          "active:scale-[0.94] disabled:pointer-events-none disabled:opacity-40",
          variant === "ghost" && "text-text-secondary hover:bg-bg-raised hover:text-text-primary",
          variant === "filled" &&
            "border border-border-subtle bg-bg-raised text-text-secondary hover:border-border-strong hover:text-text-primary",
          variant === "on" && "bg-warning text-text-on-accent hover:opacity-90",
          variant === "leave" &&
            "border border-border-subtle bg-bg-raised text-danger hover:bg-bg-overlay",
          className,
        )}
        {...props}
      >
        {children}
        {formattedBadge !== undefined && badge !== undefined && badge > 0 && (
          <span
            aria-hidden="true"
            className="dv-mono absolute right-[3px] top-[5px] min-w-[17px] rounded-full bg-primary px-1 text-center text-[11px] font-semibold leading-[17px] text-text-on-accent"
          >
            {formattedBadge}
          </span>
        )}
      </button>
    );

    if (!tooltip) {
      return button;
    }

    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="top">{tooltip}</TooltipContent>
      </Tooltip>
    );
  },
);
IconButton.displayName = "IconButton";

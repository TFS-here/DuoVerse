"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils/cn";

const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium",
    "transition-[background-color,border-color,color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)]",
    "active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40",
    "focus-visible:outline-[length:2px] focus-visible:outline-[var(--info)] focus-visible:outline-offset-2",
  ],
  {
    variants: {
      variant: {
        primary:
          "bg-[var(--cta-bg)] text-[var(--cta-ink,var(--text-on-accent))] shadow-[inset_0_1px_0_rgb(255_255_255_/_0.5)] hover:bg-[var(--cta-hover)] active:bg-[var(--cta-pressed)]",
        accent:
          "bg-primary text-text-on-accent shadow-[inset_0_1px_0_rgb(255_255_255_/_0.32)] hover:bg-primary-hover active:bg-primary-pressed",
        secondary:
          "border border-border-subtle bg-bg-raised text-text-primary shadow-[var(--surface-highlight)] hover:border-border-strong hover:bg-bg-overlay",
        ghost:
          "bg-transparent text-text-secondary hover:bg-bg-raised hover:text-text-primary",
        danger:
          "bg-danger text-text-on-accent hover:opacity-90",
      },
      size: {
        // Touch targets stay >= 44px; shrinks to 32px only on fine pointers via .dv-btn-sm.
        sm: "dv-btn-sm text-sm leading-5",
        md: "min-h-[var(--control-md)] rounded-[var(--radius-md)] px-4 text-sm leading-5",
        lg: "min-h-[var(--control-lg)] rounded-[var(--radius-md)] px-6 text-[15px] leading-6 font-semibold",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, disabled, children, ...props }, ref) => {
    if (asChild) {
      return (
        <Slot
          className={cn(buttonVariants({ variant, size }), className)}
          ref={ref}
          {...props}
        >
          {children}
        </Slot>
      );
    }

    return (
      <button
        ref={ref}
        type={props.type ?? "button"}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={cn(buttonVariants({ variant, size }), "relative", className)}
        {...props}
      >
        <span className={cn("inline-flex items-center gap-2", loading && "invisible")}>
          {children}
        </span>
        {loading && (
          <span
            aria-hidden="true"
            className="absolute inset-0 inline-flex items-center justify-center"
          >
            <Loader2 className="h-4 w-4 animate-spin" />
          </span>
        )}
      </button>
    );
  },
);
Button.displayName = "Button";

export { buttonVariants };

"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils/cn";

const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold",
    "transition-[background-color,border-color,transform] duration-[var(--dur-fast)] ease-[var(--ease-standard)]",
    "active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40",
    "focus-visible:outline-[length:2px] focus-visible:outline-[var(--info)] focus-visible:outline-offset-2",
  ],
  {
    variants: {
      variant: {
        primary: "bg-primary text-text-on-accent hover:bg-primary-hover active:bg-primary-pressed",
        secondary:
          "border border-border-strong bg-transparent text-text-primary hover:bg-bg-raised",
        ghost: "bg-transparent text-primary hover:bg-bg-raised",
        danger: "bg-danger text-text-on-accent hover:opacity-90",
      },
      size: {
        // Touch targets stay >= 44px; shrinks to 32px only on fine pointers via .dv-btn-sm.
        sm: "dv-btn-sm text-sm leading-5",
        md: "min-h-[var(--control-md)] rounded-[var(--radius-md)] px-4 text-sm leading-5",
        lg: "min-h-[var(--control-lg)] rounded-[var(--radius-md)] px-6 text-base leading-6",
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

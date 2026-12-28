"use client";

import * as React from "react";
import { cn } from "@/lib/utils/cn";

export interface SwitchProps {
  id?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  className?: string;
}

/**
 * Accessible toggle switch following DuoVerse Stage 3 tokens and >=44px touch targets.
 * Uses pure button semantics (role="switch") with zero extra dependencies.
 */
export function Switch({
  id,
  checked,
  onCheckedChange,
  disabled = false,
  label,
  className,
  ...ariaProps
}: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaProps["aria-label"] ?? label}
      aria-describedby={ariaProps["aria-describedby"]}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onCheckedChange(!checked);
      }}
      className={cn(
        "group relative inline-flex h-11 w-[56px] shrink-0 items-center justify-center rounded-full",
        "focus-visible:outline-[length:2px] focus-visible:outline-[var(--info)] focus-visible:outline-offset-2",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative flex h-7 w-12 items-center rounded-full border p-0.5 transition-colors duration-[var(--dur-fast)] motion-reduce:transition-none",
          checked
            ? "border-primary bg-primary"
            : "border-border-strong bg-bg-overlay group-hover:border-text-muted",
        )}
      >
        <span
          className={cn(
            "block h-5 w-5 rounded-full transition-transform duration-[var(--dur-fast)] motion-reduce:transition-none",
            checked
              ? "translate-x-[20px] bg-text-on-accent"
              : "translate-x-0 bg-text-secondary",
          )}
        />
      </span>
    </button>
  );
}

interface SwitchRowProps {
  title: string;
  description?: string;
  badge?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}

/** Label + description row paired with an accessible Switch. */
export function SwitchRow({
  title,
  description,
  badge,
  checked,
  onCheckedChange,
  disabled = false,
}: SwitchRowProps) {
  const id = React.useId();
  const descId = description ? `${id}-desc` : undefined;

  return (
    <div className="flex items-start justify-between gap-4 py-3.5 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 space-y-0.5 pt-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor={id}
            className={cn(
              "text-sm font-semibold leading-5 text-text-primary",
              !disabled && "cursor-pointer",
            )}
          >
            {title}
          </label>
          {badge && (
            <span className="rounded-full border border-border-strong bg-bg-raised px-2 py-0.5 text-xs font-medium leading-4 text-text-secondary">
              {badge}
            </span>
          )}
        </div>
        {description && (
          <p id={descId} className="text-xs leading-5 text-text-muted">
            {description}
          </p>
        )}
      </div>

      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-describedby={descId}
        label={title}
      />
    </div>
  );
}

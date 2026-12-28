"use client";

import * as React from "react";
import { AlertTriangle, Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string | null;
  helperText?: string;
  counterText?: string;
}

export const TextField = React.forwardRef<HTMLInputElement, TextFieldProps>(
  ({ id, label, error, helperText, counterText, className, ...props }, ref) => {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;
    const errorId = `${inputId}-error`;
    const helperId = `${inputId}-helper`;

    const describedBy =
      [error ? errorId : null, helperText ? helperId : null].filter(Boolean).join(" ") ||
      undefined;

    return (
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor={inputId}
            className="text-sm font-semibold leading-5 text-text-primary"
          >
            {label}
          </label>
          {counterText && (
            <span className="dv-mono text-xs font-medium leading-4 text-text-muted">
              {counterText}
            </span>
          )}
        </div>

        <input
          ref={ref}
          id={inputId}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={cn(
            "min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border bg-bg-raised px-3.5 text-base leading-6 text-text-primary placeholder:text-text-muted/75",
            "transition-colors duration-[var(--dur-fast)]",
            error ? "border-danger" : "border-border-strong focus:border-info",
            className,
          )}
          {...props}
        />

        {helperText && (
          <p id={helperId} className="text-xs leading-4 text-text-muted">
            {helperText}
          </p>
        )}

        {error && (
          <p
            id={errorId}
            role="alert"
            className="flex items-start gap-1.5 text-sm leading-5 text-danger"
          >
            <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
      </div>
    );
  },
);
TextField.displayName = "TextField";

export type PasswordFieldProps = Omit<TextFieldProps, "type">;

export const PasswordField = React.forwardRef<HTMLInputElement, PasswordFieldProps>(
  ({ id, label, error, helperText, className, ...props }, ref) => {
    const [visible, setVisible] = React.useState(false);
    const generatedId = React.useId();
    const inputId = id ?? generatedId;
    const errorId = `${inputId}-error`;
    const helperId = `${inputId}-helper`;

    const describedBy =
      [error ? errorId : null, helperText ? helperId : null].filter(Boolean).join(" ") ||
      undefined;

    return (
      <div className="space-y-1.5">
        <label
          htmlFor={inputId}
          className="block text-sm font-semibold leading-5 text-text-primary"
        >
          {label}
        </label>

        <div className="relative">
          <input
            ref={ref}
            id={inputId}
            type={visible ? "text" : "password"}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            className={cn(
              "min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border bg-bg-raised pl-3.5 pr-12 text-base leading-6 text-text-primary placeholder:text-text-muted/75",
              "transition-colors duration-[var(--dur-fast)]",
              error ? "border-danger" : "border-border-strong focus:border-info",
              className,
            )}
            {...props}
          />
          <button
            type="button"
            aria-label={visible ? "Hide password" : "Show password"}
            aria-pressed={visible}
            onClick={() => setVisible((prev) => !prev)}
            className="absolute right-0 top-0 inline-grid h-11 w-11 place-items-center rounded-[var(--radius-md)] text-text-secondary hover:bg-border-subtle/50 hover:text-text-primary"
          >
            {visible ? (
              <EyeOff className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Eye className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>

        {helperText && (
          <p id={helperId} className="text-xs leading-4 text-text-muted">
            {helperText}
          </p>
        )}

        {error && (
          <p
            id={errorId}
            role="alert"
            className="flex items-start gap-1.5 text-sm leading-5 text-danger"
          >
            <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
      </div>
    );
  },
);
PasswordField.displayName = "PasswordField";

export interface TextAreaFieldProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string | null;
  helperText?: string;
  counterText?: string;
}

export const TextAreaField = React.forwardRef<HTMLTextAreaElement, TextAreaFieldProps>(
  ({ id, label, error, helperText, counterText, className, ...props }, ref) => {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;
    const errorId = `${inputId}-error`;
    const helperId = `${inputId}-helper`;

    const describedBy =
      [error ? errorId : null, helperText ? helperId : null].filter(Boolean).join(" ") ||
      undefined;

    return (
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor={inputId}
            className="text-sm font-semibold leading-5 text-text-primary"
          >
            {label}
          </label>
          {counterText && (
            <span className="dv-mono text-xs font-medium leading-4 text-text-muted">
              {counterText}
            </span>
          )}
        </div>

        <textarea
          ref={ref}
          id={inputId}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={cn(
            "min-h-[96px] w-full resize-y rounded-[var(--radius-md)] border bg-bg-raised px-3.5 py-2.5 text-base leading-6 text-text-primary placeholder:text-text-muted/75",
            "transition-colors duration-[var(--dur-fast)]",
            error ? "border-danger" : "border-border-strong focus:border-info",
            className,
          )}
          {...props}
        />

        {helperText && (
          <p id={helperId} className="text-xs leading-4 text-text-muted">
            {helperText}
          </p>
        )}

        {error && (
          <p
            id={errorId}
            role="alert"
            className="flex items-start gap-1.5 text-sm leading-5 text-danger"
          >
            <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
      </div>
    );
  },
);
TextAreaField.displayName = "TextAreaField";

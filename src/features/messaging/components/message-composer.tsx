"use client";

import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Lock, Send, ShieldAlert } from "lucide-react";
import { MESSAGE_MAX_GRAPHEMES, validateMessageBody } from "@duoverse/contracts";
import { Button } from "@/components/ui/button";
import { countRawGraphemes } from "@/lib/utils/unicode-text";
import { cn } from "@/lib/utils/cn";

interface MessageComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: (rawBody: string) => Promise<{ ok: boolean; validationError?: string }>;
  disabled?: boolean;
  readOnly?: boolean;
  chatRestricted?: boolean;
  offline?: boolean;
  placeholder?: string;
}

/**
 * Accessible, mobile-safe text-only message composer.
 * - Preserves Bangla ZWNJ, emoji ZWJ, and mixed-language text (never truncates mid-cluster).
 * - Validates strictly via `@duoverse/contracts` `validateMessageBody`.
 * - Enforces >=16px font size to prevent iOS Safari auto-zoom.
 */
export function MessageComposer({
  value,
  onChange,
  onSend,
  disabled = false,
  readOnly = false,
  chatRestricted = false,
  offline = false,
  placeholder = "Write a message…",
}: MessageComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const rawGraphemes = countRawGraphemes(value);
  const showCounter = rawGraphemes >= 380;
  const overLimit = rawGraphemes > MESSAGE_MAX_GRAPHEMES;

  const autoResize = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 136)}px`;
  };

  if (chatRestricted) {
    return (
      <div
        role="status"
        className="flex items-center gap-2.5 border-t border-border-subtle bg-bg-surface px-4 py-3.5 text-sm text-danger"
      >
        <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Messaging is temporarily restricted on your account.</span>
      </div>
    );
  }

  if (readOnly) {
    return (
      <div
        role="status"
        className="flex items-center gap-2.5 border-t border-border-subtle bg-bg-surface px-4 py-3.5 text-sm text-text-secondary"
      >
        <Lock className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
        <span>You are no longer friends. Message history stays read-only.</span>
      </div>
    );
  }

  const submitMessage = async () => {
    if (disabled || submitting) return;
    const check = validateMessageBody(value);
    if (!check.ok) {
      if (check.reason !== "empty") setValidationError(check.message);
      return;
    }
    setValidationError(null);
    setSubmitting(true);
    try {
      const res = await onSend(value);
      if (!res.ok && res.validationError) {
        setValidationError(res.validationError);
      } else if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitMessage();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitMessage();
    }
  };

  const canSend = !disabled && !submitting && value.trim().length > 0 && !overLimit;

  return (
    <form
      onSubmit={handleSubmit}
      className="border-t border-border-subtle bg-bg-surface px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 sm:px-4"
    >
      {offline && (
        <p role="status" className="mb-2 text-xs font-medium text-warning">
          You’re offline — sending will fail safely and let you retry with the same message ID.
        </p>
      )}

      <div className="flex items-end gap-2">
        <label htmlFor="message-composer-input" className="sr-only">
          Message
        </label>
        <textarea
          ref={textareaRef}
          id="message-composer-input"
          rows={1}
          dir="auto"
          enterKeyHint="send"
          value={value}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.value);
            if (validationError) setValidationError(null);
            autoResize(e.currentTarget);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-invalid={Boolean(validationError || overLimit) || undefined}
          aria-describedby={validationError || showCounter ? "message-composer-hint" : undefined}
          className={cn(
            "min-h-[44px] max-h-[136px] flex-1 resize-none rounded-[var(--radius-md)] border bg-bg-raised px-3.5 py-2.5 text-base leading-6 text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:outline-[length:2px] focus-visible:outline-[var(--info)] focus-visible:outline-offset-2",
            validationError || overLimit ? "border-danger" : "border-border-strong",
          )}
        />

        <Button
          type="submit"
          size="md"
          disabled={!canSend}
          loading={submitting}
          aria-label="Send message"
          className="h-[44px] w-[44px] shrink-0 px-0 sm:w-auto sm:px-4"
        >
          <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Send</span>
        </Button>
      </div>

      {(validationError || showCounter) && (
        <div
          id="message-composer-hint"
          className="mt-1.5 flex items-center justify-between gap-2 px-1 text-xs"
        >
          <span className={validationError ? "text-danger" : "text-text-muted"}>
            {validationError ?? "Enter to send · Shift+Enter for new line"}
          </span>
          {showCounter && (
            <span
              className={cn(
                "dv-mono shrink-0",
                overLimit ? "font-semibold text-danger" : "text-text-muted",
              )}
            >
              {rawGraphemes} / {MESSAGE_MAX_GRAPHEMES}
            </span>
          )}
        </div>
      )}
    </form>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import { TextAreaField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import { isMockMode } from "@/lib/env";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { countRawGraphemes } from "@/lib/utils/unicode-text";
import type { MockReportRecord } from "@/stores/use-social-store";
import { cn } from "@/lib/utils/cn";

const REPORT_REASONS: readonly { id: MockReportRecord["reason"]; label: string }[] = [
  { id: "harassment", label: "Harassment" },
  { id: "offensive_name", label: "Offensive name" },
  { id: "cheating", label: "Cheating" },
  { id: "spam", label: "Spam" },
  { id: "other", label: "Other" },
];

interface ReportDialogProps {
  open: boolean;
  targetName: string;
  targetUid: string;
  allowBlockOption?: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    reason: MockReportRecord["reason"];
    note: string;
    alsoBlock: boolean;
  }) => void;
}

/** Mock report flow per Stage 5 (real moderation queues arrive in Milestone 7). */
export function ReportDialog({
  open,
  targetName,
  targetUid,
  allowBlockOption = true,
  onClose,
  onSubmit,
}: ReportDialogProps) {
  const [reason, setReason] = useState<MockReportRecord["reason"]>("harassment");
  const [note, setNote] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(false);

  const noteCount = countRawGraphemes(note);
  const noteError = noteCount > 500 ? "Keep details to 500 characters or fewer." : null;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (noteError) return;
    onSubmit({ reason, note, alsoBlock });
    setNote("");
    setAlsoBlock(false);
    setReason("harassment");
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report {targetName}</DialogTitle>
          <DialogDescription>
            <span className="dv-mono">{targetUid}</span> ·{" "}
            {isMockMode
              ? "Mock report preview only — submitted locally."
              : "Reports are strictly confidential. The reported player is never told who submitted a report."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-text-primary">Reason</legend>
            <div className="grid gap-2">
              {REPORT_REASONS.map((option) => {
                const selected = reason === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setReason(option.id)}
                    className={cn(
                      "flex min-h-[44px] items-center justify-between rounded-[var(--radius-md)] border px-3.5 text-left text-sm font-medium transition-colors",
                      selected
                        ? "border-primary bg-bg-raised text-text-primary shadow-[inset_0_0_0_1px_var(--primary)]"
                        : "border-border-subtle bg-transparent text-text-secondary hover:bg-bg-raised",
                    )}
                  >
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <TextAreaField
            label="Details (optional)"
            value={note}
            counterText={`${noteCount} / 500`}
            onChange={(e) => setNote(e.target.value)}
            error={noteError}
            placeholder="Share what happened."
          />

          {allowBlockOption && (
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-text-secondary">
              <input
                type="checkbox"
                checked={alsoBlock}
                onChange={(e) => setAlsoBlock(e.target.checked)}
                className="h-5 w-5 shrink-0 accent-[var(--primary)]"
              />
              <span>Also block this player</span>
            </label>
          )}

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={Boolean(noteError)}>
              Send report
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

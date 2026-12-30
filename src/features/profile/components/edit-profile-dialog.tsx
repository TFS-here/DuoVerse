"use client";

import { useRef, useState, type FormEvent } from "react";
import { AlertTriangle, Check } from "lucide-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ProfileCover } from "@/components/shared/profile-cover";
import { TextAreaField, TextField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AllowedCoverIdSchema, type AuthSessionResponseDTO } from "@duoverse/contracts";
import { DuoVerseApiError } from "@/lib/api/client";
import { updateProfileWithApi } from "@/lib/api/auth";
import { isMockMode } from "@/lib/env";
import { PROFILE_COVER_PRESETS } from "@/lib/constants/avatar-catalog";
import { countGraphemes, countRawGraphemes } from "@/lib/utils/unicode-text";
import { mockSaveProfile } from "@/mocks/api/profile";
import { editProfileSchema } from "@/schemas/auth.schema";
import { cn } from "@/lib/utils/cn";

interface EditProfileDialogProps {
  open: boolean;
  initialNickname: string;
  initialBio: string;
  initialCoverId: string;
  simulateError?: boolean;
  onClose: () => void;
  onSaved: (
    next: { nickname: string; bio: string; coverId: string },
    liveSession?: AuthSessionResponseDTO,
  ) => void;
}

export function EditProfileDialog({
  open,
  initialNickname,
  initialBio,
  initialCoverId,
  simulateError = false,
  onClose,
  onSaved,
}: EditProfileDialogProps) {
  const nicknameRef = useRef<HTMLInputElement>(null);
  const bioRef = useRef<HTMLTextAreaElement>(null);

  const [nickname, setNickname] = useState(initialNickname);
  const [bio, setBio] = useState(initialBio);
  const [coverId, setCoverId] = useState(initialCoverId);
  const [errors, setErrors] = useState<{ nickname?: string; bio?: string }>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const isDirty =
    nickname !== initialNickname || bio !== initialBio || coverId !== initialCoverId;

  const requestClose = () => {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;

    setSaveError(null);
    const parsed = editProfileSchema.safeParse({ nickname, bio, coverId });
    if (!parsed.success) {
      const nextErrors: { nickname?: string; bio?: string } = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "nickname" && !nextErrors.nickname) {
          nextErrors.nickname = issue.message;
        }
        if (issue.path[0] === "bio" && !nextErrors.bio) {
          nextErrors.bio = issue.message;
        }
      }
      setErrors(nextErrors);
      if (nextErrors.nickname) nicknameRef.current?.focus();
      else if (nextErrors.bio) bioRef.current?.focus();
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      if (isMockMode) {
        const res = await mockSaveProfile(parsed.data, simulateError);
        if (res.status === "error") {
          setSaveError(res.message);
          return;
        }
        onSaved(res.data);
        return;
      }

      const coverParsed = AllowedCoverIdSchema.safeParse(parsed.data.coverId);
      const safeCoverId = coverParsed.success ? coverParsed.data : "cosmic-orbits";
      const liveSession = await updateProfileWithApi({
        nickname: parsed.data.nickname,
        bio: parsed.data.bio,
        coverId: safeCoverId,
      });
      onSaved(
        {
          nickname: liveSession.user.nickname,
          bio: liveSession.user.bio ?? "",
          coverId: liveSession.user.coverId ?? safeCoverId,
        },
        liveSession,
      );
    } catch (err) {
      setSaveError(
        err instanceof DuoVerseApiError
          ? err.message
          : "Couldn't save your profile. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && requestClose()}>
        <DialogContent className="sm:w-[520px]">
          <DialogHeader>
            <DialogTitle>Edit profile</DialogTitle>
            <DialogDescription>
              {isMockMode
                ? "Update your nickname, bio, and built-in cover. Mock preview only."
                : "Update your nickname, bio, and built-in cover."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-4">
            <TextField
              ref={nicknameRef}
              label="Nickname"
              value={nickname}
              counterText={`${countGraphemes(nickname)} / 20`}
              helperText="Supports Bangla and English. Limited to once every 30 days after launch."
              onChange={(e) => {
                setNickname(e.target.value);
                if (errors.nickname) setErrors((prev) => ({ ...prev, nickname: undefined }));
              }}
              error={errors.nickname}
            />

            <TextAreaField
              ref={bioRef}
              label="Bio"
              value={bio}
              counterText={`${countRawGraphemes(bio)} / 160`}
              placeholder="Tell friends which games you enjoy."
              onChange={(e) => {
                setBio(e.target.value);
                if (errors.bio) setErrors((prev) => ({ ...prev, bio: undefined }));
              }}
              error={errors.bio}
            />

            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold leading-5 text-text-primary">
                Profile cover (built-in placeholders)
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {PROFILE_COVER_PRESETS.map((preset) => {
                  const selected = coverId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setCoverId(preset.id)}
                      className={cn(
                        "relative overflow-hidden rounded-[var(--radius-md)] border text-left transition-colors",
                        selected
                          ? "border-primary shadow-[inset_0_0_0_1px_var(--primary)]"
                          : "border-border-subtle hover:border-border-strong",
                      )}
                    >
                      <div className="h-14 w-full">
                        <ProfileCover coverId={preset.id} />
                      </div>
                      <span className="flex items-center justify-between gap-1 bg-bg-raised px-2.5 py-1.5 text-xs font-medium text-text-primary">
                        <span>{preset.label}</span>
                        {selected && <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {saveError && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-[var(--radius-md)] border border-danger/50 bg-bg-raised px-3.5 py-2.5 text-sm leading-5 text-danger"
              >
                <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{saveError}</span>
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={requestClose}>
                Cancel
              </Button>
              <Button type="submit" loading={saving} disabled={!isDirty}>
                Save profile
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Discard changes?"
        description="Unsaved profile edits will be lost."
        confirmLabel="Discard changes"
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type KeyboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Check, RotateCcw, Shuffle } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { Button } from "@/components/ui/button";
import { AUTH_SESSION_QUERY_KEY, useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { SOCIAL_QUERY_KEYS } from "@/features/social/hooks/use-social-queries";
import { updateAvatarWithApi } from "@/lib/api/auth";
import { DuoVerseApiError } from "@/lib/api/client";
import { env, isMockMode } from "@/lib/env";
import {
  areAvatarsEqual,
  AVATAR_ACCESSORY_OPTIONS,
  AVATAR_BACKDROP_BY_OUTFIT,
  AVATAR_HAIR_COLOR_OPTIONS,
  AVATAR_HAIR_STYLE_OPTIONS,
  AVATAR_OUTFIT_OPTIONS,
  AVATAR_SKIN_OPTIONS,
  createRandomAvatarConfig,
} from "@/lib/constants/avatar-catalog";
import { ROUTES } from "@/lib/constants/routes";
import { mockSaveAvatar } from "@/mocks/api/profile";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useToastStore } from "@/stores/use-toast-store";
import type { AvatarConfig } from "@/types";
import { cn } from "@/lib/utils/cn";

type EditorTab = "skin" | "hair" | "outfit" | "accessory";

const TABS: readonly { id: EditorTab; label: string }[] = [
  { id: "skin", label: "Skin" },
  { id: "hair", label: "Hair" },
  { id: "outfit", label: "Outfit" },
  { id: "accessory", label: "Accessory" },
];

export function AvatarEditorView() {
  const authQuery = useAuthSession();
  const mockAvatar = useMockAccountStore((s) => s.avatar);
  const mockNickname = useMockAccountStore((s) => s.nickname);

  if (!isMockMode) {
    if (authQuery.isLoading) {
      return (
        <div className="mx-auto max-w-[1000px] space-y-4">
          <div className="dv-skeleton h-80 rounded-[var(--radius-xl)]" aria-busy="true" />
        </div>
      );
    }
    const liveUser = authQuery.data?.user;
    if (!liveUser) {
      return (
        <div className="mx-auto max-w-[1000px] space-y-6">
          <EmptyState
            message="Sign in to customize your avatar."
            action={
              <Button asChild>
                <Link href={ROUTES.login}>Log in</Link>
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <AvatarEditorInner
        key={liveUser.uid}
        savedAvatar={liveUser.avatar}
        nickname={liveUser.nickname}
        uid={liveUser.uid}
      />
    );
  }

  return (
    <AvatarEditorInner
      key="mock"
      savedAvatar={mockAvatar}
      nickname={mockNickname}
      uid=""
    />
  );
}

function AvatarEditorInner({
  savedAvatar,
  nickname,
  uid,
}: {
  savedAvatar: AvatarConfig;
  nickname: string;
  uid: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const setAvatar = useMockAccountStore((s) => s.setAvatar);
  const pushToast = useToastStore((s) => s.push);

  const [draft, setDraft] = useState<AvatarConfig>(() => ({ ...savedAvatar }));
  const [activeTab, setActiveTab] = useState<EditorTab>("skin");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [simulateSaveError, setSimulateSaveError] = useState(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);

  const isDirty = !areAvatarsEqual(draft, savedAvatar);

  // Warn before browser refresh/close if there are unsaved edits.
  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = TABS.length - 1;
    else return;

    event.preventDefault();
    const target = TABS[nextIndex];
    if (target) {
      setActiveTab(target.id);
      document.getElementById(`avatar-tab-${target.id}`)?.focus();
    }
  };

  const handleSave = async () => {
    if (!isDirty || saving) return;
    setSaveError(null);
    setSaving(true);
    try {
      if (isMockMode) {
        const res = await mockSaveAvatar(draft, simulateSaveError);
        if (res.status === "error") {
          setSaveError(res.message);
          return;
        }
        setAvatar(res.data.avatar);
        pushToast("Avatar updated for this preview session (not saved to a real account)", "success");
        return;
      }
      const liveSession = await updateAvatarWithApi(draft);
      queryClient.setQueryData(AUTH_SESSION_QUERY_KEY, liveSession);
      void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.friends });
      void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.duo });
      if (uid) {
        void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.playerProfile(uid) });
      }
      pushToast("Avatar updated", "success");
    } catch (err) {
      setSaveError(
        err instanceof DuoVerseApiError
          ? err.message
          : "Couldn't save your avatar. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleBackClick = () => {
    if (isDirty) {
      setConfirmLeaveOpen(true);
      return;
    }
    router.push(ROUTES.me);
  };

  return (
    <div className="mx-auto max-w-[1000px] space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" onClick={handleBackClick}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to profile
        </Button>

        <Button asChild variant="ghost" size="sm">
          <Link href={ROUTES.home}>Home dashboard</Link>
        </Button>
      </div>

      {isMockMode && (
        <MockNotice message="Placeholder SVG avatar parts — customization applies only to your local preview session and is not persisted to a real account." />
      )}

      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start">
        {/* Preview sits left on desktop, top on phones (Stage 5 p.21) */}
        <section
          aria-label="Avatar preview"
          className="flex flex-col items-center rounded-[var(--radius-xl)] bg-bg-surface p-6 text-center"
        >
          <Avatar avatar={draft} label={`${nickname} avatar preview`} size={128} />

          <h2 className="mt-4 text-[20px] font-bold leading-7 text-text-primary">{nickname}</h2>
          <p className="mt-1 text-xs font-medium text-text-muted">
            {isDirty ? "Unsaved changes" : "Matches current preview"}
          </p>

          <div className="mt-5 flex w-full flex-wrap justify-center gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setDraft(createRandomAvatarConfig());
                setSaveError(null);
              }}
            >
              <Shuffle className="h-4 w-4" aria-hidden="true" />
              Randomize
            </Button>

            <Button
              variant="ghost"
              disabled={!isDirty}
              onClick={() => {
                setDraft({ ...savedAvatar });
                setSaveError(null);
              }}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Reset
            </Button>
          </div>
        </section>

        {/* Options Panel */}
        <section className="rounded-[var(--radius-xl)] bg-bg-surface p-4 sm:p-6">
          <div
            role="tablist"
            aria-label="Avatar parts"
            className="flex gap-1 rounded-[var(--radius-md)] bg-bg-raised p-1 sm:grid sm:grid-cols-4"
          >
            {TABS.map((tab, index) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`avatar-tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls={`avatar-panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "min-h-[44px] flex-1 whitespace-nowrap rounded-[var(--radius-sm)] px-2 text-xs font-semibold transition-colors sm:text-sm",
                    selected
                      ? "bg-primary text-text-on-accent"
                      : "text-text-secondary hover:text-text-primary",
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div
            id={`avatar-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`avatar-tab-${activeTab}`}
            className="mt-5"
          >
            {activeTab === "skin" && (
              <fieldset className="space-y-3">
                <legend className="text-sm font-semibold text-text-primary">Skin tone</legend>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {AVATAR_SKIN_OPTIONS.map((option) => {
                    const selected = draft.skin === option.value;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setDraft((prev) => ({ ...prev, skin: option.value }))}
                        className={cn(
                          "flex min-h-[56px] items-center gap-3 rounded-[var(--radius-md)] border px-3 text-left transition-colors",
                          selected
                            ? "border-primary bg-bg-raised shadow-[inset_0_0_0_1px_var(--primary)]"
                            : "border-border-subtle bg-transparent hover:bg-bg-raised",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className="h-8 w-8 shrink-0 rounded-full border border-border-strong"
                          style={{ backgroundColor: option.value }}
                        />
                        <span className="min-w-0 flex-1 text-sm font-medium text-text-primary">
                          {option.label}
                        </span>
                        {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {activeTab === "hair" && (
              <div className="space-y-5">
                <fieldset className="space-y-3">
                  <legend className="text-sm font-semibold text-text-primary">Hair style</legend>
                  <div className="grid grid-cols-2 gap-3">
                    {AVATAR_HAIR_STYLE_OPTIONS.map((style) => {
                      const selected = draft.hairStyle === style.id;
                      return (
                        <button
                          key={style.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setDraft((prev) => ({ ...prev, hairStyle: style.id }))}
                          className={cn(
                            "flex min-h-[56px] items-center justify-between gap-2 rounded-[var(--radius-md)] border px-4 text-left transition-colors",
                            selected
                              ? "border-primary bg-bg-raised shadow-[inset_0_0_0_1px_var(--primary)]"
                              : "border-border-subtle bg-transparent hover:bg-bg-raised",
                          )}
                        >
                          <span className="text-sm font-semibold text-text-primary">
                            {style.label}
                          </span>
                          {selected && <Check className="h-4 w-4 text-primary" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <fieldset className="space-y-3">
                  <legend className="text-sm font-semibold text-text-primary">Hair color</legend>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {AVATAR_HAIR_COLOR_OPTIONS.map((option) => {
                      const selected = draft.hair === option.value;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setDraft((prev) => ({ ...prev, hair: option.value }))}
                          className={cn(
                            "flex min-h-[56px] items-center gap-3 rounded-[var(--radius-md)] border px-3 text-left transition-colors",
                            selected
                              ? "border-primary bg-bg-raised shadow-[inset_0_0_0_1px_var(--primary)]"
                              : "border-border-subtle bg-transparent hover:bg-bg-raised",
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className="h-8 w-8 shrink-0 rounded-full border border-border-strong"
                            style={{ backgroundColor: option.value }}
                          />
                          <span className="min-w-0 flex-1 text-sm font-medium text-text-primary">
                            {option.label}
                          </span>
                          {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              </div>
            )}

            {activeTab === "outfit" && (
              <fieldset className="space-y-3">
                <legend className="text-sm font-semibold text-text-primary">Outfit palette</legend>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {AVATAR_OUTFIT_OPTIONS.map((option) => {
                    const selected = draft.outfit === option.value;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            outfit: option.value,
                            bg: AVATAR_BACKDROP_BY_OUTFIT[option.value] ?? prev.bg,
                          }))
                        }
                        className={cn(
                          "flex min-h-[56px] items-center gap-3 rounded-[var(--radius-md)] border px-3 text-left transition-colors",
                          selected
                            ? "border-primary bg-bg-raised shadow-[inset_0_0_0_1px_var(--primary)]"
                            : "border-border-subtle bg-transparent hover:bg-bg-raised",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className="h-8 w-8 shrink-0 rounded-full border border-border-strong"
                          style={{ backgroundColor: option.value }}
                        />
                        <span className="min-w-0 flex-1 text-sm font-medium text-text-primary">
                          {option.label}
                        </span>
                        {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {activeTab === "accessory" && (
              <fieldset className="space-y-3">
                <legend className="text-sm font-semibold text-text-primary">Accessory</legend>
                <div className="grid gap-3 sm:grid-cols-3">
                  {AVATAR_ACCESSORY_OPTIONS.map((option) => {
                    const selected = draft.accessory === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setDraft((prev) => ({ ...prev, accessory: option.id }))
                        }
                        className={cn(
                          "flex min-h-[64px] items-center justify-between gap-2 rounded-[var(--radius-md)] border px-4 py-3 text-left transition-colors",
                          selected
                            ? "border-primary bg-bg-raised shadow-[inset_0_0_0_1px_var(--primary)]"
                            : "border-border-subtle bg-transparent hover:bg-bg-raised",
                        )}
                      >
                        <div>
                          <b className="block text-sm font-semibold text-text-primary">
                            {option.label}
                          </b>
                          <span className="block text-xs text-text-muted">{option.description}</span>
                        </div>
                        {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </div>

          {saveError && (
            <p
              role="alert"
              className="mt-5 flex items-start gap-2 rounded-[var(--radius-md)] border border-danger/50 bg-bg-raised px-3.5 py-2.5 text-sm leading-5 text-danger"
            >
              <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{saveError}</span>
            </p>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
            {isMockMode && env.enableDevControls ? (
              <button
                type="button"
                aria-pressed={simulateSaveError}
                onClick={() => setSimulateSaveError((prev) => !prev)}
                className={cn(
                  "rounded-[6px] border border-dashed border-border-strong px-2.5 py-1.5 text-xs font-semibold text-text-secondary hover:bg-bg-raised",
                  simulateSaveError && "text-danger",
                )}
              >
                Simulate save error: {simulateSaveError ? "On" : "Off"}
              </button>
            ) : (
              <span />
            )}

            <Button size="lg" loading={saving} disabled={!isDirty} onClick={handleSave}>
              Save avatar
            </Button>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirmLeaveOpen}
        title="Discard changes?"
        description="Unsaved avatar edits will be lost if you leave now."
        confirmLabel="Discard changes"
        onConfirm={() => {
          setConfirmLeaveOpen(false);
          router.push(ROUTES.me);
        }}
        onCancel={() => setConfirmLeaveOpen(false)}
      />
    </div>
  );
}

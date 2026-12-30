"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { TextField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import { AUTH_SESSION_QUERY_KEY, useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { saveOnboardingNicknameWithApi } from "@/lib/api/auth";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { countGraphemes } from "@/lib/utils/unicode-text";
import { mockSaveOnboardingNickname } from "@/mocks/api/profile";
import { nicknameSchema } from "@/schemas/auth.schema";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useToastStore } from "@/stores/use-toast-store";
import type { AvatarConfig } from "@/types";

export function NicknameOnboardingForm() {
  const authQuery = useAuthSession();
  const storedNickname = useMockAccountStore((s) => s.nickname);
  const mockAvatar = useMockAccountStore((s) => s.avatar);
  const mockUid = useMockAccountStore((s) => s.uid);

  if (!isMockMode) {
    if (authQuery.isLoading) {
      return <div className="dv-skeleton h-72 rounded-[var(--radius-xl)]" aria-busy="true" />;
    }
    const liveUser = authQuery.data?.user;
    if (!liveUser) {
      return (
        <EmptyState
          message="Sign in to choose your nickname."
          action={
            <Button asChild>
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
          }
        />
      );
    }
    return (
      <NicknameOnboardingInner
        key={liveUser.uid}
        initialNickname={liveUser.nickname}
        avatar={liveUser.avatar}
        uid={liveUser.uid}
      />
    );
  }

  return (
    <NicknameOnboardingInner
      key="mock"
      initialNickname={storedNickname}
      avatar={mockAvatar}
      uid={mockUid}
    />
  );
}

function NicknameOnboardingInner({
  initialNickname,
  avatar,
  uid,
}: {
  initialNickname: string;
  avatar: AvatarConfig;
  uid: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const setNickname = useMockAccountStore((s) => s.setNickname);
  const pushToast = useToastStore((s) => s.push);

  const [value, setValue] = useState(initialNickname);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const trimmed = value.trim();
  const lengthCount = countGraphemes(value);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    setSaveError(null);
    const parsed = nicknameSchema.safeParse(value);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check your nickname and try again.");
      inputRef.current?.focus();
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      if (isMockMode) {
        const result = await mockSaveOnboardingNickname(parsed.data);
        if (result.status === "error") {
          setSaveError(result.message);
          return;
        }
        setNickname(result.data.nickname);
        pushToast(`Nickname set to ${result.data.nickname} (mock preview)`, "success");
        router.push(ROUTES.meAvatar);
        return;
      }
      const liveSession = await saveOnboardingNicknameWithApi(parsed.data);
      queryClient.setQueryData(AUTH_SESSION_QUERY_KEY, liveSession);
      pushToast(`Nickname set to ${liveSession.user.nickname}`, "success");
      router.push(ROUTES.meAvatar);
    } catch (err) {
      setSaveError(
        err instanceof DuoVerseApiError
          ? err.message
          : "Couldn't save your nickname. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="rounded-[var(--radius-xl)] bg-bg-surface p-6 sm:p-8">
      <div className="mb-4 flex gap-2" aria-label="Onboarding progress">
        <span className="h-1.5 flex-1 rounded-full bg-primary" />
        <span className="h-1.5 flex-1 rounded-full bg-bg-raised" />
        <span className="h-1.5 flex-1 rounded-full bg-bg-raised" />
      </div>

      <h1 className="text-[24px] font-bold leading-8 text-text-primary sm:text-[28px] sm:leading-9">
        Pick your nickname
      </h1>
      <p className="mt-1.5 text-sm leading-5 text-text-secondary">
        Use 3 to 20 characters in any language, including Bangla or English. Nicknames can repeat —
        friends add you using your unique player ID.
      </p>

      {isMockMode && (
        <MockNotice
          className="mt-4"
          message="Mock preview only — your nickname updates the in-memory preview session and is not saved to a real account. Try typing a blocked sample word like “admin” to preview rejection."
        />
      )}

      {/* Live identity card preview */}
      <div className="mt-6 flex items-center gap-4 rounded-[var(--radius-lg)] bg-bg-raised p-4">
        <Avatar avatar={avatar} label="Your avatar preview" size={56} presence="online" />
        <div className="min-w-0 flex-1">
          <b className="block truncate text-lg font-bold leading-6 text-text-primary">
            {trimmed || "Your nickname"}
          </b>
          <span className="dv-mono block text-xs font-medium leading-4 text-text-muted">
            {uid}
          </span>
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
        <TextField
          ref={inputRef}
          autoFocus
          label="Nickname"
          name="nickname"
          value={value}
          counterText={`${lengthCount} / 20`}
          helperText="You can change your nickname once every 30 days after launch."
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
            if (saveError) setSaveError(null);
          }}
          error={error}
          placeholder="e.g. Tasnim or তাসনিম"
        />

        {saveError && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-danger/50 bg-bg-raised px-3.5 py-2.5 text-sm leading-5 text-danger"
          >
            <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{saveError}</span>
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setValue("তাসনিম Tasnim");
              setError(null);
            }}
          >
            Try Bangla + EN sample
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setValue("রাফি");
              setError(null);
            }}
          >
            Try বাংলা sample
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <Button asChild variant="ghost">
            <Link href={ROUTES.home}>Skip to Home</Link>
          </Button>
          <Button type="submit" size="lg" loading={submitting}>
            Save and continue
          </Button>
        </div>
      </form>
    </section>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Copy, Pencil, Settings, SlidersHorizontal, Sparkles, Trophy } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { ProfileCover } from "@/components/shared/profile-cover";
import { SectionHeader } from "@/components/shared/section-header";
import { XpBar } from "@/components/shared/xp-bar";
import { Button } from "@/components/ui/button";
import { EditProfileDialog } from "@/features/profile/components/edit-profile-dialog";
import { env } from "@/lib/env";
import { GAMES } from "@/lib/constants/games";
import { ROUTES } from "@/lib/constants/routes";
import { copyToClipboard } from "@/lib/utils/clipboard";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useToastStore } from "@/stores/use-toast-store";
import { cn } from "@/lib/utils/cn";

type ProfileDemoState = "normal" | "empty" | "error";

export function PlayerProfileView() {
  const nickname = useMockAccountStore((s) => s.nickname);
  const uid = useMockAccountStore((s) => s.uid);
  const level = useMockAccountStore((s) => s.level);
  const xp = useMockAccountStore((s) => s.xp);
  const bio = useMockAccountStore((s) => s.bio);
  const coverId = useMockAccountStore((s) => s.coverId);
  const avatar = useMockAccountStore((s) => s.avatar);
  const stats = useMockAccountStore((s) => s.stats);
  const history = useMockAccountStore((s) => s.history);
  const updateProfile = useMockAccountStore((s) => s.updateProfile);
  const resetProfileToEmptyDemo = useMockAccountStore((s) => s.resetProfileToEmptyDemo);
  const resetProfileToFilledDemo = useMockAccountStore((s) => s.resetProfileToFilledDemo);
  const pushToast = useToastStore((s) => s.push);

  const [editOpen, setEditOpen] = useState(false);
  const [demoState, setDemoState] = useState<ProfileDemoState>("normal");
  const [simulateSaveError, setSimulateSaveError] = useState(false);

  const handleCopyUid = async () => {
    const ok = await copyToClipboard(uid);
    pushToast(
      ok ? `Copied ${uid}` : "Couldn’t copy. Select your ID instead.",
      ok ? "success" : "error",
    );
  };

  const applyDemoState = (next: ProfileDemoState) => {
    setDemoState(next);
    if (next === "empty") resetProfileToEmptyDemo();
    else resetProfileToFilledDemo();
  };

  return (
    <div className="mx-auto max-w-[1000px] space-y-6">
      <MockNotice message="Mock profile preview — edits stay in memory for this session only and are not saved to a backend database." />

      {/* Identity Header Card */}
      <section
        aria-label="Player identity"
        className="overflow-hidden rounded-[var(--radius-xl)] bg-bg-surface"
      >
        <div className="h-[132px] w-full sm:h-[168px]">
          <ProfileCover coverId={coverId} />
        </div>

        <div className="px-5 pb-6 sm:px-6">
          <div className="-mt-10 flex flex-wrap items-end justify-between gap-4 sm:-mt-12">
            <div className="rounded-full bg-bg-surface p-1">
              <span className="sm:hidden">
                <Avatar avatar={avatar} label={`${nickname} avatar`} size={64} presence="online" />
              </span>
              <span className="hidden sm:inline-block">
                <Avatar avatar={avatar} label={`${nickname} avatar`} size={128} presence="online" />
              </span>
            </div>

            <div className="flex flex-wrap gap-2 pb-1">
              <Button asChild variant="secondary" className="sm:hidden">
                <Link href={ROUTES.settingsAccount} aria-label="Settings">
                  <Settings className="h-4 w-4" aria-hidden="true" />
                  Settings
                </Link>
              </Button>
              <Button asChild variant="secondary">
                <Link href={ROUTES.meAvatar}>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  Edit avatar
                </Link>
              </Button>
              <Button onClick={() => setEditOpen(true)}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
                Edit profile
              </Button>
            </div>
          </div>

          <div className="mt-4">
            <h2 className="text-[22px] font-bold leading-7 text-text-primary sm:text-[26px] sm:leading-8">
              {nickname}
            </h2>

            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="dv-mono text-sm font-medium text-text-muted">{uid}</span>
              <Button size="sm" variant="ghost" onClick={handleCopyUid} aria-label="Copy player ID">
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy
              </Button>
            </div>

            <XpBar level={level} xp={xp} className="mt-3" />

            {bio ? (
              <p className="mt-4 max-w-[640px] text-sm leading-6 text-text-secondary sm:text-base">
                {bio}
              </p>
            ) : (
              <p className="mt-4 text-sm italic text-text-muted">
                No bio yet —{" "}
                <button
                  type="button"
                  onClick={() => setEditOpen(true)}
                  className="font-semibold not-italic text-primary hover:underline"
                >
                  add one
                </button>
                .
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Stats */}
      <section aria-labelledby="profile-stats-heading">
        <SectionHeader id="profile-stats-heading" title="Game stats" />
        {demoState === "error" ? (
          <ErrorState
            message="Couldn’t load your game stats. Try again."
            onRetry={() => applyDemoState("normal")}
          />
        ) : stats.length === 0 ? (
          <EmptyState
            message="No matches played yet. Stats appear here once you finish a game."
            action={
              <Button asChild variant="secondary">
                <Link href={ROUTES.home}>Find a game</Link>
              </Button>
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            {stats.map((row) => {
              const game = GAMES[row.gameId];
              return (
                <div key={row.gameId} className="rounded-[var(--radius-lg)] bg-bg-surface p-4 sm:p-5">
                  <h3 className="text-[17px] font-semibold leading-6 text-text-primary">
                    {game.name}
                  </h3>
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-[var(--radius-sm)] bg-bg-raised px-2 py-2">
                      <dt className="text-xs font-medium text-text-muted">Wins</dt>
                      <dd className="dv-mono mt-0.5 text-lg font-semibold text-success">
                        {row.wins}
                      </dd>
                    </div>
                    <div className="rounded-[var(--radius-sm)] bg-bg-raised px-2 py-2">
                      <dt className="text-xs font-medium text-text-muted">Draws</dt>
                      <dd className="dv-mono mt-0.5 text-lg font-semibold text-text-primary">
                        {row.draws}
                      </dd>
                    </div>
                    <div className="rounded-[var(--radius-sm)] bg-bg-raised px-2 py-2">
                      <dt className="text-xs font-medium text-text-muted">Losses</dt>
                      <dd className="dv-mono mt-0.5 text-lg font-semibold text-text-secondary">
                        {row.losses}
                      </dd>
                    </div>
                  </dl>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Match history preview (private to owner per Stage 5) */}
      <section aria-labelledby="profile-history-heading">
        <SectionHeader
          id="profile-history-heading"
          title="Recent match history"
          action={<span className="text-xs font-medium text-text-muted">Only visible to you</span>}
        />
        {demoState === "error" ? (
          <ErrorState
            message="Couldn’t load match history. Try again."
            onRetry={() => applyDemoState("normal")}
          />
        ) : history.length === 0 ? (
          <EmptyState message="Your completed matches will show up here." />
        ) : (
          <div className="divide-y divide-border-subtle overflow-hidden rounded-[var(--radius-lg)] bg-bg-surface">
            {history.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5"
              >
                <div className="min-w-0">
                  <b className="block text-sm font-bold text-text-primary">
                    {GAMES[entry.gameId].name} vs {entry.opponentName}
                  </b>
                  <span className="block text-xs text-text-muted">{entry.whenLabel}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-xs font-bold capitalize",
                      entry.result === "won" && "bg-success text-text-on-accent",
                      entry.result === "draw" && "bg-bg-raised text-text-primary",
                      entry.result === "lost" && "bg-bg-raised text-text-secondary",
                    )}
                  >
                    {entry.result}
                  </span>
                  <span className="dv-mono text-xs font-medium text-text-muted">
                    +{entry.xpEarned} XP
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Mobile shortcuts required by Stage 5 p.21 ("On phones, /me also lists History, Ranks and Settings.") */}
      <section aria-label="Account shortcuts" className="rounded-[var(--radius-lg)] bg-bg-surface sm:hidden">
        <div className="divide-y divide-border-subtle">
          <Link
            href={ROUTES.ranks}
            className="flex min-h-[52px] items-center justify-between px-4 text-sm font-semibold text-text-primary hover:bg-bg-raised"
          >
            <span className="inline-flex items-center gap-3">
              <Trophy className="h-5 w-5 text-primary" aria-hidden="true" />
              Ranks
            </span>
            <ChevronRight className="h-5 w-5 text-text-muted" aria-hidden="true" />
          </Link>
          <Link
            href={ROUTES.settingsAccount}
            className="flex min-h-[52px] items-center justify-between px-4 text-sm font-semibold text-text-primary hover:bg-bg-raised"
          >
            <span className="inline-flex items-center gap-3">
              <SlidersHorizontal className="h-5 w-5 text-primary" aria-hidden="true" />
              Settings
            </span>
            <ChevronRight className="h-5 w-5 text-text-muted" aria-hidden="true" />
          </Link>
        </div>
      </section>

      {/* Dev-only state toggles for reviewing empty & error states */}
      {env.enableDevControls && (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-dashed border-border-strong bg-bg-base p-3 text-xs">
          <span className="font-semibold text-text-muted">Profile preview state (dev only):</span>
          {(["normal", "empty", "error"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={demoState === mode}
              onClick={() => applyDemoState(mode)}
              className={cn(
                "rounded-[6px] px-2.5 py-1.5 font-semibold capitalize text-text-secondary hover:bg-bg-raised",
                demoState === mode && "bg-bg-raised text-primary",
              )}
            >
              {mode}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={simulateSaveError}
            onClick={() => setSimulateSaveError((prev) => !prev)}
            className={cn(
              "rounded-[6px] px-2.5 py-1.5 font-semibold text-text-secondary hover:bg-bg-raised",
              simulateSaveError && "bg-bg-raised text-danger",
            )}
          >
            Save error: {simulateSaveError ? "On" : "Off"}
          </button>
        </div>
      )}

      {editOpen && (
        <EditProfileDialog
          open={editOpen}
          initialNickname={nickname}
          initialBio={bio}
          initialCoverId={coverId}
          simulateError={simulateSaveError}
          onClose={() => setEditOpen(false)}
          onSaved={(next) => {
            updateProfile(next);
            setEditOpen(false);
            pushToast("Profile updated (mock preview)", "success");
          }}
        />
      )}
    </div>
  );
}

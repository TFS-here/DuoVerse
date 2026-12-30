"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Copy, LogOut, Palette, Pencil, Settings, SlidersHorizontal, Trophy } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { PlayerToken3DDynamic } from "@/components/shared/dynamic-3d";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { ProfileCover } from "@/components/shared/profile-cover";
import { SectionHeader } from "@/components/shared/section-header";
import { XpBar } from "@/components/shared/xp-bar";
import { Button } from "@/components/ui/button";
import { useQueryClient } from "@tanstack/react-query";
import { AUTH_SESSION_QUERY_KEY, useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { useLogout } from "@/features/auth/hooks/use-logout";
import { EditProfileDialog } from "@/features/profile/components/edit-profile-dialog";
import { useMatchHistoryQuery } from "@/features/realtime/hooks/use-games-queries";
import { SOCIAL_QUERY_KEYS } from "@/features/social/hooks/use-social-queries";
import { formatShortRelativeTime } from "@/features/social/social-mappers";
import { env, isMockMode } from "@/lib/env";
import { GAMES } from "@/lib/constants/games";
import { ROUTES } from "@/lib/constants/routes";
import { copyToClipboard } from "@/lib/utils/clipboard";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useToastStore } from "@/stores/use-toast-store";
import { cn } from "@/lib/utils/cn";

type ProfileDemoState = "normal" | "empty" | "error";

export function PlayerProfileView() {
  const queryClient = useQueryClient();
  const authQuery = useAuthSession();
  const { logout, isLoggingOut } = useLogout();
  const liveHistoryQuery = useMatchHistoryQuery({ limit: 10 });

  const mockNickname = useMockAccountStore((s) => s.nickname);
  const mockUid = useMockAccountStore((s) => s.uid);
  const mockLevel = useMockAccountStore((s) => s.level);
  const mockXp = useMockAccountStore((s) => s.xp);
  const mockBio = useMockAccountStore((s) => s.bio);
  const mockCoverId = useMockAccountStore((s) => s.coverId);
  const mockAvatar = useMockAccountStore((s) => s.avatar);
  const mockStats = useMockAccountStore((s) => s.stats);
  const mockHistory = useMockAccountStore((s) => s.history);
  const updateProfile = useMockAccountStore((s) => s.updateProfile);
  const resetProfileToEmptyDemo = useMockAccountStore((s) => s.resetProfileToEmptyDemo);
  const resetProfileToFilledDemo = useMockAccountStore((s) => s.resetProfileToFilledDemo);
  const pushToast = useToastStore((s) => s.push);

  const [editOpen, setEditOpen] = useState(false);
  const [demoState, setDemoState] = useState<ProfileDemoState>("normal");
  const [simulateSaveError, setSimulateSaveError] = useState(false);

  if (!isMockMode && !authQuery.isLoading && !authQuery.data?.user) {
    return (
      <div className="mx-auto max-w-[1000px] space-y-6">
        <EmptyState
          message="Sign in to view your profile and match history."
          action={
            <Button asChild>
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const liveUser = authQuery.data?.user;
  const nickname = isMockMode ? mockNickname : (liveUser?.nickname ?? "Player");
  const uid = isMockMode ? mockUid : (liveUser?.uid ?? "");
  const level = isMockMode ? mockLevel : (liveUser?.level ?? 1);
  const xp = isMockMode ? mockXp : (liveUser?.xp ?? 0);
  const bio = isMockMode ? mockBio : (liveUser?.bio ?? "");
  const coverId = isMockMode ? mockCoverId : (liveUser?.coverId ?? "cosmic-orbits");
  const avatar = isMockMode ? mockAvatar : (liveUser?.avatar ?? mockAvatar);
  const stats = isMockMode ? mockStats : [];
  const history = isMockMode
    ? mockHistory
    : (liveHistoryQuery.data?.items ?? []).map((entry) => ({
        id: entry.id,
        gameId: entry.gameId,
        opponentName: entry.opponentName,
        result: entry.result,
        whenLabel: formatShortRelativeTime(entry.playedAtIso),
        xpEarned: entry.xpEarned,
      }));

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
      {isMockMode && (
        <MockNotice message="Mock profile preview — edits stay in memory for this session only and are not saved to a backend database." />
      )}

      <section
        aria-label="Player identity"
        className="dv-surface overflow-hidden rounded-[var(--radius-xl)]"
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
              {!isMockMode && (
                <Button
                  variant="secondary"
                  loading={isLoggingOut}
                  onClick={() => void logout()}
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Log out
                </Button>
              )}
              <Button asChild variant="secondary">
                <Link href={ROUTES.meAvatar}>
                  <Palette className="h-4 w-4" aria-hidden="true" />
                  Edit avatar
                </Link>
              </Button>
              <Button onClick={() => setEditOpen(true)}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
                Edit profile
              </Button>
            </div>
          </div>

          <div className="mt-4 flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-[22px] font-semibold leading-7 tracking-[-0.015em] text-text-primary sm:text-[26px] sm:leading-8">
                {nickname}
              </h2>

              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="dv-ticket rounded-[var(--radius-sm)] px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                  {uid}
                </span>
                <Button size="sm" variant="ghost" onClick={handleCopyUid} aria-label="Copy player ID">
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  Copy
                </Button>
              </div>
            </div>
            <PlayerToken3DDynamic outfitColor={avatar.outfit} size={56} />
          </div>

          <XpBar level={level} xp={xp} className="mt-3" />

          {bio ? (
            <p className="mt-4 max-w-[640px] text-sm leading-6 text-text-secondary sm:text-base">
              {bio}
            </p>
          ) : isMockMode ? (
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
          ) : null}
        </div>
      </section>

      {isMockMode && (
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
      )}

      <section aria-labelledby="profile-history-heading">
        <SectionHeader
          id="profile-history-heading"
          title="Recent match history"
          action={<span className="text-xs font-medium text-text-muted">Only visible to you</span>}
        />
        {(isMockMode ? demoState === "error" : liveHistoryQuery.isError) ? (
          <ErrorState
            message="Couldn’t load match history. Try again."
            onRetry={() => {
              if (isMockMode) applyDemoState("normal");
              else void liveHistoryQuery.refetch();
            }}
          />
        ) : !isMockMode && liveHistoryQuery.isLoading ? (
          <div className="dv-skeleton h-24 rounded-[var(--radius-lg)]" aria-busy="true" />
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

      {isMockMode && env.enableDevControls && (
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
          simulateError={isMockMode && simulateSaveError}
          onClose={() => setEditOpen(false)}
          onSaved={(next, liveSession) => {
            if (isMockMode) {
              updateProfile(next);
              setEditOpen(false);
              pushToast("Profile updated (mock preview)", "success");
              return;
            }
            if (liveSession) {
              queryClient.setQueryData(AUTH_SESSION_QUERY_KEY, liveSession);
            }
            void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.friends });
            void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.duo });
            if (uid) {
              void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.playerProfile(uid) });
            }
            setEditOpen(false);
            pushToast("Profile updated", "success");
          }}
        />
      )}
    </div>
  );
}

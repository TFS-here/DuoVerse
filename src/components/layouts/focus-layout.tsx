"use client";

import type { ReactNode } from "react";
import { ArrowLeft, PanelRightOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";

interface FocusLayoutProps {
  title: string;
  subtitle?: string;
  statusBadge?: ReactNode;
  onExitClick: () => void;
  exitLabel?: string;
  headerRight?: ReactNode;
  sidePanel?: ReactNode;
  sidePanelOpen?: boolean;
  onToggleSidePanel?: () => void;
  children: ReactNode;
  className?: string;
}

/**
 * Full-viewport Midnight Tabletop match shell:
 * - Desktop (>=1024px): viewport-locked flex split with scrollable game arena + full-height docked chat rail
 * - Collapsible right chat rail for pure board focus
 * - Mobile/tablet (<1024px): stacked scrollable stage with chat opened via bottom sheet trigger in header
 * - Respects --banner-offset and bottom --activity voice dock across all breakpoints
 */
export function FocusLayout({
  title,
  subtitle,
  statusBadge,
  onExitClick,
  exitLabel = "Leave",
  headerRight,
  sidePanel,
  sidePanelOpen = true,
  onToggleSidePanel,
  children,
  className,
}: FocusLayoutProps) {
  const showDockedRail = Boolean(sidePanel) && sidePanelOpen;

  return (
    <div
      className={cn(
        "flex min-h-dvh flex-col bg-bg-base lg:h-dvh lg:overflow-hidden",
        className,
      )}
    >
      <header className="sticky top-[var(--banner-offset)] z-[var(--z-sticky)] flex h-[calc(var(--topbar)+env(safe-area-inset-top))] shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-bg-base/88 px-3 pt-[env(safe-area-inset-top)] backdrop-blur-xl sm:px-5 lg:static">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <Button
            size="sm"
            variant="secondary"
            onClick={onExitClick}
            className="shrink-0"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>{exitLabel}</span>
          </Button>
          <div className="min-w-0">
            <h1 className="truncate font-display text-[15px] font-semibold leading-5 tracking-[-0.015em] text-text-primary sm:text-[17px] sm:leading-6">
              {title}
            </h1>
            {subtitle && (
              <span className="dv-mono block truncate text-[11px] font-medium leading-4 text-text-muted">
                {subtitle}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {statusBadge}
          {sidePanel && !sidePanelOpen && onToggleSidePanel && (
            <Button
              size="sm"
              variant="secondary"
              onClick={onToggleSidePanel}
              aria-label="Show room chat"
              className="hidden lg:inline-flex"
            >
              <PanelRightOpen className="size-4" aria-hidden="true" />
              <span>Chat</span>
            </Button>
          )}
          {headerRight}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <main
          id="main"
          className="dv-scroll-y flex min-h-0 flex-1 flex-col overflow-y-auto px-3.5 pb-[calc(env(safe-area-inset-bottom)+84px)] pt-3.5 sm:px-6 sm:pb-[calc(var(--activity)+28px)] sm:pt-5"
        >
          <div className="mx-auto w-full max-w-[820px]">{children}</div>
        </main>

        {showDockedRail && (
          <aside
            aria-label="Room chat sidebar"
            className="hidden min-h-0 shrink-0 flex-col border-l border-border-subtle bg-bg-surface pb-[var(--activity)] lg:flex lg:w-[356px] xl:w-[384px]"
          >
            {sidePanel}
          </aside>
        )}
      </div>
    </div>
  );
}

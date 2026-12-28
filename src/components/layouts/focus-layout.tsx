"use client";

import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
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
  children: ReactNode;
  className?: string;
}

/**
 * Distraction-free match shell (Stage 4):
 * - Hides rail, bottom tabs, and friends panel
 * - Keeps safe exit navigation in header
 * - Two-column board + chat column on desktop (>=1024px), single stack on mobile/tablet
 */
export function FocusLayout({
  title,
  subtitle,
  statusBadge,
  onExitClick,
  exitLabel = "Leave",
  headerRight,
  sidePanel,
  children,
  className,
}: FocusLayoutProps) {
  return (
    <div className={cn("flex min-h-dvh flex-col bg-bg-base", className)}>
      <header className="sticky top-[var(--banner-offset)] z-[var(--z-sticky)] flex h-[var(--topbar)] shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-bg-base px-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Button
            size="sm"
            variant="secondary"
            onClick={onExitClick}
            className="shrink-0"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{exitLabel}</span>
          </Button>
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold leading-5 text-text-primary sm:text-[18px] sm:leading-6">
              {title}
            </h1>
            {subtitle && (
              <span className="dv-mono block truncate text-xs font-medium leading-4 text-text-muted">
                {subtitle}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {statusBadge}
          {headerRight}
        </div>
      </header>

      <main
        id="main"
        className={cn(
          "mx-auto grid w-full max-w-[1200px] flex-1 gap-6 px-4 pb-[calc(var(--activity)+32px)] pt-5 sm:px-6 sm:pb-[calc(var(--activity)+32px)] sm:pt-6",
          sidePanel && "lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start",
        )}
      >
        <div className="min-w-0">{children}</div>
        {sidePanel && <aside className="hidden lg:block">{sidePanel}</aside>}
      </main>
    </div>
  );
}

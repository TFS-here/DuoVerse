"use client";

import type { ReactNode } from "react";
import { Logo } from "@/components/shared/logo";

interface OnboardingLayoutProps {
  stepLabel?: string;
  children: ReactNode;
}

export function OnboardingLayout({ stepLabel = "Onboarding", children }: OnboardingLayoutProps) {
  return (
    <div className="min-h-dvh bg-bg-base">
      <header className="flex h-16 items-center justify-between border-b border-border-subtle px-4 sm:px-6">
        <div className="inline-flex items-center gap-2.5 font-display text-[17px] font-bold leading-6 text-text-primary">
          <Logo size={32} />
          <span>DuoVerse</span>
        </div>
        <span className="text-sm font-medium text-text-muted">{stepLabel}</span>
      </header>
      <main id="main" className="mx-auto max-w-[640px] px-4 py-8 sm:px-6">
        {children}
      </main>
    </div>
  );
}

"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";

interface PublicLayoutProps {
  children: ReactNode;
}

export function PublicLayout({ children }: PublicLayoutProps) {
  const pathname = usePathname();
  const isLanding = pathname === ROUTES.landing;

  return (
    <div className="flex min-h-dvh flex-col bg-bg-base">
      <header className="flex h-16 items-center justify-between gap-3 border-b border-border-subtle px-4 sm:px-6">
        <Link
          href={ROUTES.landing}
          className="inline-flex shrink-0 items-center gap-2.5 font-display text-[17px] font-bold leading-6 text-text-primary"
        >
          <Logo size={32} />
          <span>DuoVerse</span>
        </Link>

        {isLanding ? (
          <nav aria-label="Account" className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Button asChild variant="ghost" size="sm" className="px-2.5 sm:px-3">
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
            <Button asChild size="sm" className="px-3 sm:px-4">
              <Link href={ROUTES.register}>
                <span className="sm:hidden">Sign up</span>
                <span className="hidden sm:inline">Create account</span>
              </Link>
            </Button>
          </nav>
        ) : (
          <Link
            href={ROUTES.landing}
            className="text-sm font-semibold text-text-secondary hover:text-text-primary"
          >
            Back
          </Link>
        )}
      </header>

      <main id="main" className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-8 sm:px-6 lg:px-8">
        {children}
      </main>

      <footer className="border-t border-border-subtle px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 text-xs text-text-muted">
          <span>
            {isMockMode
              ? "DuoVerse · Mock frontend preview"
              : "DuoVerse · Closed Beta (Draft Policies)"}
          </span>
          <div className="flex flex-wrap gap-4">
            <Link href={ROUTES.terms} className="hover:text-text-primary">
              {isMockMode ? "Terms (placeholder)" : "Terms"}
            </Link>
            <Link href={ROUTES.privacy} className="hover:text-text-primary">
              {isMockMode ? "Privacy (placeholder)" : "Privacy"}
            </Link>
            <Link href={ROUTES.guidelines} className="hover:text-text-primary">
              {isMockMode ? "Guidelines (placeholder)" : "Guidelines"}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

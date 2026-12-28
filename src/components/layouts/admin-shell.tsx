"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ROUTES } from "@/lib/constants/routes";
import { cn } from "@/lib/utils/cn";

const ADMIN_LINKS = [
  { href: ROUTES.admin, label: "Overview" },
  { href: ROUTES.adminReports, label: "Reports" },
  { href: ROUTES.adminAppeals, label: "Appeals" },
  { href: ROUTES.adminUsers, label: "Users" },
  { href: ROUTES.adminAnnouncements, label: "Announcements" },
  { href: ROUTES.adminAuditLog, label: "Audit log" },
] as const;

interface AdminShellProps {
  children: ReactNode;
}

/**
 * Separate plain-surface Admin shell (Stage 4/5):
 * Zero brand gradient, zero glow, desktop-first dense moderation layout.
 */
export function AdminShell({ children }: AdminShellProps) {
  const pathname = usePathname();

  return (
    <div className="flex min-h-dvh flex-col bg-bg-base sm:flex-row">
      <aside
        aria-label="Admin navigation"
        className="w-full shrink-0 border-b border-border-subtle bg-bg-surface p-4 sm:w-[220px] sm:border-b-0 sm:border-r"
      >
        <div className="mb-4 font-bold text-text-primary">DuoVerse Admin</div>
        <nav className="flex flex-wrap gap-1 sm:flex-col">
          {ADMIN_LINKS.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "rounded-[var(--radius-sm)] px-3 py-2 text-sm font-medium text-text-secondary hover:bg-bg-raised hover:text-text-primary",
                  active && "bg-bg-raised text-text-primary",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </aside>
      <main id="main" className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
        {children}
      </main>
    </div>
  );
}

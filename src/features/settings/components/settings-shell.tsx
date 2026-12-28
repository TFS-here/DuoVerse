"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Accessibility,
  Ban,
  Bell,
  Flag,
  Mic,
  Shield,
  UserCog,
} from "lucide-react";
import { ROUTES } from "@/lib/constants/routes";
import { cn } from "@/lib/utils/cn";

const SETTINGS_NAV_ITEMS = [
  { href: ROUTES.settingsAccount, label: "Account", icon: UserCog },
  { href: ROUTES.settingsPrivacy, label: "Privacy", icon: Shield },
  { href: ROUTES.settingsAudio, label: "Audio", icon: Mic },
  { href: ROUTES.settingsNotifications, label: "Notifications", icon: Bell },
  { href: ROUTES.settingsAccessibility, label: "Accessibility", icon: Accessibility },
  { href: ROUTES.settingsBlocked, label: "Blocked", icon: Ban },
  { href: ROUTES.settingsReports, label: "My reports", icon: Flag },
] as const;

interface SettingsShellProps {
  children: ReactNode;
}

/**
 * Shared layout wrapper for all 7 Release 1 Settings sections.
 * Desktop uses a left category rail; mobile uses a scrollable >=44px tab strip.
 */
export function SettingsShell({ children }: SettingsShellProps) {
  const pathname = usePathname();

  return (
    <div className="mx-auto max-w-[1040px]">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
        <nav
          aria-label="Settings sections"
          className="flex gap-1.5 overflow-x-auto rounded-[var(--radius-lg)] bg-bg-surface p-1.5 lg:sticky lg:top-[calc(var(--topbar)+var(--banner-offset)+24px)] lg:w-[228px] lg:shrink-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:p-2"
        >
          {SETTINGS_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-[44px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-[var(--radius-md)] px-3.5 text-sm font-semibold transition-colors duration-[var(--dur-fast)] motion-reduce:transition-none",
                  active
                    ? "bg-primary text-text-on-accent"
                    : "text-text-secondary hover:bg-bg-raised hover:text-text-primary",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="min-w-0 flex-1 space-y-6">{children}</div>
      </div>
    </div>
  );
}

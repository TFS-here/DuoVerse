"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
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
 * Shared layout wrapper for all 7 Settings sections with sliding active pill.
 */
export function SettingsShell({ children }: SettingsShellProps) {
  const pathname = usePathname();

  return (
    <div className="mx-auto max-w-[1040px]">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
        <nav
          aria-label="Settings sections"
          className="flex gap-1 overflow-x-auto rounded-[var(--radius-lg)] border border-border-subtle bg-bg-surface p-1.5 shadow-[var(--surface-highlight)] lg:sticky lg:top-[calc(var(--topbar)+var(--banner-offset)+24px)] lg:w-[228px] lg:shrink-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:p-2"
        >
          {SETTINGS_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative inline-flex min-h-[40px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-[var(--radius-sm)] px-3.5 text-sm font-medium transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)]",
                  active
                    ? "text-text-primary"
                    : "text-text-secondary hover:bg-[rgb(244_242_236_/_0.04)] hover:text-text-primary",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="settings-nav-pill"
                    aria-hidden="true"
                    transition={{ type: "spring", duration: 0.32, bounce: 0.1 }}
                    className="absolute inset-0 rounded-[var(--radius-sm)] border border-border-subtle bg-bg-raised shadow-[var(--surface-highlight)]"
                  />
                )}
                <Icon
                  className={cn("relative z-[1] h-4 w-4 shrink-0", active && "text-primary")}
                  aria-hidden="true"
                />
                <span className="relative z-[1]">{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="min-w-0 flex-1 space-y-6">{children}</div>
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { Logo } from "@/components/shared/logo";
import { NavIcon } from "@/components/layouts/nav-icon";
import {
  DESKTOP_PRIMARY_NAV,
  DESKTOP_SECONDARY_NAV,
  ROUTES,
  type NavItemConfig,
} from "@/lib/constants/routes";
import { cn } from "@/lib/utils/cn";

interface DesktopRailProps {
  badges: Partial<Record<NavItemConfig["key"], number>>;
  reserveBottomSpace: boolean;
}

function isRouteActive(pathname: string, href: string): boolean {
  if (href === ROUTES.home) return pathname === ROUTES.home || pathname === ROUTES.quests;
  if (href === ROUTES.settingsAccount) return pathname.startsWith("/settings");
  return pathname === href || pathname.startsWith(`${href}/`);
}

function formatBadge(count: number): string {
  return count > 99 ? "99+" : String(count);
}

export function DesktopRail({ badges, reserveBottomSpace }: DesktopRailProps) {
  const pathname = usePathname();

  const renderItem = (item: NavItemConfig) => {
    const active = isRouteActive(pathname, item.href);
    const badge = badges[item.key] ?? 0;

    return (
      <Link
        key={item.key}
        href={item.href}
        aria-label={item.label}
        title={item.label}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex h-11 w-full items-center gap-3 rounded-[var(--radius-md)] px-3 text-[15px] font-medium transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)]",
          active
            ? "text-text-primary"
            : "text-text-secondary hover:bg-[rgb(244_242_236_/_0.04)] hover:text-text-primary",
        )}
      >
        {active && (
          <motion.span
            layoutId="rail-active-pill"
            aria-hidden="true"
            transition={{ type: "spring", duration: 0.34, bounce: 0.1 }}
            className="absolute inset-0 rounded-[var(--radius-md)] border border-border-subtle bg-bg-raised shadow-[var(--surface-highlight)]"
          />
        )}
        <span className="relative z-[1] flex items-center gap-3 min-w-0 flex-1">
          <NavIcon
            name={item.key}
            size={20}
            active={active}
            className={cn("shrink-0 transition-colors duration-[var(--dur-fast)]", active && "text-primary")}
          />
          <span className="hidden truncate xl:inline">{item.label}</span>
        </span>
        {badge > 0 && (
          <em
            aria-label={`${badge} unread`}
            className="dv-mono relative z-[1] ml-auto hidden min-w-[20px] rounded-full bg-bg-overlay px-1.5 text-center text-[11px] font-semibold not-italic leading-[18px] text-primary xl:inline-block"
          >
            {formatBadge(badge)}
          </em>
        )}
        {badge > 0 && (
          <em
            aria-label={`${badge} unread`}
            className="dv-mono absolute right-1.5 top-1.5 z-[1] min-w-[16px] rounded-full bg-primary px-1 text-center text-[10px] font-semibold not-italic leading-[16px] text-text-on-accent xl:hidden"
          >
            {formatBadge(badge)}
          </em>
        )}
      </Link>
    );
  };

  return (
    <aside
      className="fixed bottom-0 left-0 top-[var(--banner-offset)] z-[var(--z-rail)] hidden w-[var(--rail)] flex-col gap-1 border-r border-border-subtle bg-bg-surface p-3 sm:flex"
      aria-label="Sidebar"
    >
      <Link
        href={ROUTES.home}
        aria-label="DuoVerse"
        className="mb-4 flex h-11 items-center gap-2.5 rounded-[var(--radius-md)] px-2 font-display text-[15px] font-semibold tracking-[-0.01em] text-text-primary transition-opacity duration-[var(--dur-fast)] hover:opacity-90"
      >
        <Logo size={28} />
        <span className="hidden xl:inline">DuoVerse</span>
      </Link>

      <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
        {DESKTOP_PRIMARY_NAV.map(renderItem)}

        <div className="mt-auto" />

        {DESKTOP_SECONDARY_NAV.map(renderItem)}
      </nav>

      {reserveBottomSpace && <div className="h-[var(--activity)] shrink-0" aria-hidden="true" />}
    </aside>
  );
}

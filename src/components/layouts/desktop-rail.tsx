"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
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
          "relative flex h-12 w-full items-center gap-3 rounded-[var(--radius-md)] px-3 font-semibold transition-colors duration-[var(--dur-fast)]",
          "text-text-secondary hover:bg-bg-raised hover:text-text-primary",
          active && "dv-nav-active bg-bg-raised text-text-primary",
        )}
      >
        <NavIcon
          name={item.key}
          size={24}
          active={active}
          className={cn("shrink-0", active && "text-primary")}
        />
        <span className="hidden truncate xl:inline">{item.label}</span>
        {badge > 0 && (
          <em
            aria-label={`${badge} unread`}
            className="absolute right-1.5 top-1.5 min-w-[18px] rounded-[9px] bg-primary px-1 text-center text-[12px] font-bold not-italic leading-[18px] text-text-on-accent xl:right-3 xl:top-[15px]"
          >
            {formatBadge(badge)}
          </em>
        )}
      </Link>
    );
  };

  return (
    <aside
      className="fixed bottom-0 left-0 top-[var(--banner-offset)] z-[var(--z-rail)] hidden w-[var(--rail)] flex-col gap-1 bg-bg-surface p-3 sm:flex"
      aria-label="Sidebar"
    >
      <Link
        href={ROUTES.home}
        aria-label="DuoVerse"
        className="mb-3 flex h-12 items-center gap-2.5 rounded-[var(--radius-md)] px-2 font-display text-[17px] font-bold leading-6 text-text-primary"
      >
        <Logo size={32} />
        <span className="hidden xl:inline">DuoVerse</span>
      </Link>

      <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
        {DESKTOP_PRIMARY_NAV.map(renderItem)}

        <div className="mt-auto" />

        {DESKTOP_SECONDARY_NAV.map(renderItem)}
      </nav>

      {/* Prevent full-width bottom ActivityBar from covering Settings / Me */}
      {reserveBottomSpace && <div className="h-[var(--activity)] shrink-0" aria-hidden="true" />}
    </aside>
  );
}

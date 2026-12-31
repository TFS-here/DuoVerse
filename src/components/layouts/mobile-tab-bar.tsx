"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { NavIcon } from "@/components/layouts/nav-icon";
import { MOBILE_TAB_NAV, ROUTES, type NavItemConfig } from "@/lib/constants/routes";
import { cn } from "@/lib/utils/cn";

interface MobileTabBarProps {
  badges: Partial<Record<NavItemConfig["key"], number>>;
  hidden?: boolean;
}

function isTabActive(pathname: string, href: string): boolean {
  if (href === ROUTES.home) return pathname === ROUTES.home || pathname === ROUTES.quests;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function MobileTabBar({ badges, hidden = false }: MobileTabBarProps) {
  const pathname = usePathname();
  if (hidden) return null;

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-[var(--z-bar)] grid h-[calc(var(--tabs)+env(safe-area-inset-bottom))] grid-cols-5 border-t border-border-subtle bg-bg-surface/88 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl sm:hidden"
    >
      {MOBILE_TAB_NAV.map((item) => {
        const active = isTabActive(pathname, item.href);
        const badge = badges[item.key] ?? 0;

        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={active ? "page" : undefined}
            onClick={() => {
              if (active) {
                window.scrollTo({ top: 0, behavior: "smooth" });
              }
            }}
            className={cn(
              "relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium leading-4 transition-[color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] active:scale-[0.92]",
              active ? "text-primary" : "text-text-muted",
            )}
          >
            {active && (
              <motion.span
                layoutId="mobile-tab-indicator"
                aria-hidden="true"
                transition={{ type: "spring", duration: 0.32, bounce: 0.12 }}
                className="absolute top-0 h-[2px] w-8 rounded-full bg-primary"
              />
            )}
            <NavIcon name={item.key} size={22} active={active} />
            <span>{item.mobileLabel ?? item.label}</span>
            {badge > 0 && (
              <span
                aria-label={`${badge} unread`}
                className="dv-mono absolute right-[calc(50%-22px)] top-1 min-w-[16px] rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-[16px] text-text-on-accent"
              >
                {badge > 99 ? "99+" : badge}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

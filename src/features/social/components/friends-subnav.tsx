"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { ROUTES } from "@/lib/constants/routes";
import { useSocialStore } from "@/stores/use-social-store";
import { cn } from "@/lib/utils/cn";

export function FriendsSubnav() {
  const pathname = usePathname();
  const relationships = useSocialStore((s) => s.relationships);

  const pendingReceivedCount = Object.values(relationships).filter(
    (rel) => rel === "request_received",
  ).length;

  const tabs = [
    { href: ROUTES.friends, label: "Friends" },
    { href: ROUTES.friendsRequests, label: "Requests", badge: pendingReceivedCount },
    { href: ROUTES.friendsFind, label: "Find" },
    { href: ROUTES.friendsDuo, label: "Your Duo" },
  ] as const;

  return (
    <nav
      aria-label="Friends sections"
      className="dv-scroll-x flex max-w-full flex-nowrap gap-1 rounded-[var(--radius-md)] border border-border-subtle bg-bg-surface p-1 shadow-[var(--surface-highlight)] sm:inline-flex"
    >
      {tabs.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-sm)] px-3.5 text-sm font-medium transition-[color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] active:scale-[0.96] sm:px-4",
              active ? "text-text-on-accent" : "text-text-secondary hover:text-text-primary",
            )}
          >
            {active && (
              <motion.span
                layoutId="friends-subnav-pill"
                aria-hidden="true"
                transition={{ type: "spring", duration: 0.32, bounce: 0.12 }}
                className="absolute inset-0 rounded-[var(--radius-sm)] bg-[var(--cta-bg)] shadow-[inset_0_1px_0_rgb(255_255_255_/_0.5)]"
              />
            )}
            <span className="relative z-[1]">{tab.label}</span>
            {"badge" in tab && tab.badge !== undefined && tab.badge > 0 && (
              <span
                className={cn(
                  "dv-mono relative z-[1] min-w-[18px] rounded-full px-1.5 text-center text-[11px] font-semibold leading-[18px]",
                  active
                    ? "bg-text-on-accent text-text-primary"
                    : "bg-bg-raised text-primary",
                )}
              >
                {tab.badge}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

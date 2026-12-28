"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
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
      className="flex flex-wrap gap-1 rounded-[var(--radius-md)] bg-bg-surface p-1 sm:inline-flex"
    >
      {tabs.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-[44px] flex-1 basis-[calc(50%-2px)] items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-sm)] px-3 text-sm font-semibold transition-colors sm:flex-none sm:basis-auto sm:px-4",
              active
                ? "bg-primary text-text-on-accent"
                : "text-text-secondary hover:bg-bg-raised hover:text-text-primary",
            )}
          >
            <span>{tab.label}</span>
            {"badge" in tab && tab.badge !== undefined && tab.badge > 0 && (
              <span
                className={cn(
                  "min-w-[20px] rounded-full px-1.5 text-center text-xs font-bold leading-5",
                  active
                    ? "bg-text-on-accent text-text-primary"
                    : "bg-primary text-text-on-accent",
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

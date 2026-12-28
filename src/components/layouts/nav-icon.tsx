"use client";

import {
  Gamepad2,
  Home,
  MessageSquare,
  SlidersHorizontal,
  Trophy,
  User,
  Users,
} from "lucide-react";
import type { NavIconKey } from "@/lib/constants/routes";

interface NavIconProps {
  name: NavIconKey;
  size?: number;
  active?: boolean;
  className?: string;
}

const ICONS = {
  home: Home,
  play: Gamepad2,
  friends: Users,
  chat: MessageSquare,
  ranks: Trophy,
  settings: SlidersHorizontal,
  me: User,
} as const;

export function NavIcon({ name, size = 24, active = false, className }: NavIconProps) {
  const Icon = ICONS[name];
  return (
    <Icon
      width={size}
      height={size}
      strokeWidth={2}
      fill={active ? "currentColor" : "none"}
      fillOpacity={active ? 0.25 : 0}
      aria-hidden="true"
      className={className}
    />
  );
}

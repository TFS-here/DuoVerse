import { Gamepad2, Mic } from "lucide-react";
import { ART_TOKENS } from "@/lib/constants/artwork-palettes";
import type { AvatarConfig, AvatarHairId, Presence } from "@/types";
import { cn } from "@/lib/utils/cn";

const HAIR_PATHS: Record<AvatarHairId, string> = {
  short: "M18 29c-1-14 7-19 15-18 9 0 15 6 13 18-3-7-7-9-9-10-4 5-12 7-19 10z",
  long: "M14 55c2-8 1-18 3-28C19 14 25 10 32 10s14 5 15 17c1 11 0 20 4 28-5 1-9-1-10-3 3-7 4-17 2-24-6 0-13-3-16-8-2 5-5 8-7 9-1 9 0 17 2 23-2 2-5 4-8 3z",
  spike: "M17 29c-2-9 2-13 5-14l-1-6 8 3 5-6 3 6 8-1-2 6c4 3 6 7 3 13-3-6-6-8-8-8-6 3-14 3-19 1z",
  bun: "M32 4a7 7 0 0 1 6 10c6 2 10 8 8 17-3-7-6-10-8-11-5 4-12 6-20 6-1-9 3-15 9-16a7 7 0 0 1 5-6z",
};

export type AvatarSize = 24 | 32 | 40 | 56 | 64 | 128;

interface AvatarProps {
  avatar: AvatarConfig;
  label: string;
  size?: AvatarSize;
  presence?: Presence;
  className?: string;
}

/**
 * Modular SVG avatar (placeholder preset parts for M1).
 * Presence uses distinct shapes in addition to color (dot / ring / gamepad / mic).
 */
export function Avatar({ avatar, label, size = 40, presence, className }: AvatarProps) {
  const isOffline = presence === "offline";
  const hasIconBadge = presence === "in_match" || presence === "in_voice";
  const dotSize = Math.max(12, Math.round(size * 0.28));
  const badgeSize = hasIconBadge ? 20 : dotSize;

  return (
    <span
      className={cn("relative inline-block shrink-0", className)}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        aria-hidden="true"
        className={cn("block rounded-full", isOffline && "opacity-60")}
      >
        <rect width="64" height="64" fill={avatar.bg} />
        <path d="M8 66c1-15 11-21 24-21s23 6 24 21z" fill={avatar.outfit} />
        <rect x="27" y="39" width="10" height="11" rx="5" fill={avatar.skin} />
        <ellipse cx="32" cy="29" rx="13" ry="15" fill={avatar.skin} />
        <path d={HAIR_PATHS[avatar.hairStyle]} fill={avatar.hair} />
        <circle cx="27" cy="31" r="1.8" fill={ART_TOKENS.ink} />
        <circle cx="37" cy="31" r="1.8" fill={ART_TOKENS.ink} />
        <path
          d="M28 37q4 3 8 0"
          fill="none"
          stroke={ART_TOKENS.ink}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        {avatar.accessory === "glasses" && (
          <g fill="none" stroke={ART_TOKENS.textPrimary} strokeWidth="1.4">
            <circle cx="27" cy="31" r="4.6" />
            <circle cx="37" cy="31" r="4.6" />
            <path d="M31.6 31h.8" />
          </g>
        )}
        {avatar.accessory === "phones" && (
          <g stroke={ART_TOKENS.overlay} strokeWidth="3" fill="none">
            <path d="M17 31C16 6 48 6 47 31" />
            <path d="M18 27v10M46 27v10" strokeWidth="7" strokeLinecap="round" />
          </g>
        )}
      </svg>

      {presence && (
        <span
          aria-hidden="true"
          className="absolute -bottom-[2px] -right-[2px] grid place-items-center rounded-full"
          style={{
            width: badgeSize,
            height: badgeSize,
            border: `2px solid ${ART_TOKENS.surface}`,
            color: ART_TOKENS.ink,
            backgroundColor:
              presence === "in_match"
                ? ART_TOKENS.player2
                : presence === "in_voice" || presence === "online"
                  ? ART_TOKENS.success
                  : ART_TOKENS.surface,
            boxShadow: isOffline ? `inset 0 0 0 2px ${ART_TOKENS.textMuted}` : "none",
          }}
        >
          {presence === "in_match" && <Gamepad2 className="h-[11px] w-[11px]" strokeWidth={2.5} />}
          {presence === "in_voice" && <Mic className="h-[11px] w-[11px]" strokeWidth={2.5} />}
        </span>
      )}
    </span>
  );
}

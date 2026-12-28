import { PROFILE_COVER_PRESETS } from "@/lib/constants/avatar-catalog";
import { cn } from "@/lib/utils/cn";

interface ProfileCoverProps {
  coverId: string;
  className?: string;
}

/** Built-in placeholder geometric profile covers (no custom image uploads in R1). */
export function ProfileCover({ coverId, className }: ProfileCoverProps) {
  const preset =
    PROFILE_COVER_PRESETS.find((item) => item.id === coverId) ?? PROFILE_COVER_PRESETS[0]!;

  return (
    <svg
      viewBox="0 0 960 220"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className={cn("block h-full w-full", className)}
    >
      <rect width="960" height="220" fill={preset.bgBase} />

      {preset.pattern === "orbits" && (
        <g fill="none">
          <ellipse
            cx="760"
            cy="110"
            rx="240"
            ry="76"
            transform="rotate(-14 760 110)"
            stroke={preset.shapePrimary}
            strokeWidth="3"
          />
          <ellipse
            cx="760"
            cy="110"
            rx="165"
            ry="118"
            transform="rotate(18 760 110)"
            stroke={preset.shapePrimary}
            strokeWidth="2"
          />
          <circle cx="810" cy="64" r="22" fill={preset.shapeSecondary} opacity="0.28" />
          <circle cx="140" cy="180" r="95" fill={preset.shapePrimary} opacity="0.45" />
          <circle cx="620" cy="158" r="10" fill={preset.shapeSecondary} opacity="0.7" />
        </g>
      )}

      {preset.pattern === "grid" && (
        <g>
          <path
            d="M120 0v220M280 0v220M440 0v220M600 0v220M760 0v220M0 55h960M0 110h960M0 165h960"
            stroke={preset.shapePrimary}
            strokeWidth="2"
          />
          <circle cx="600" cy="110" r="32" fill={preset.shapeSecondary} opacity="0.24" />
          <circle cx="760" cy="55" r="18" fill={preset.shapeSecondary} opacity="0.45" />
          <rect x="264" y="149" width="32" height="32" rx="8" fill={preset.shapeSecondary} opacity="0.3" />
        </g>
      )}

      {preset.pattern === "waves" && (
        <g fill="none">
          <path
            d="M0 148c160-52 320 42 480-8s320-48 480 6v74H0z"
            fill={preset.shapePrimary}
            opacity="0.7"
          />
          <path
            d="M0 172c180-36 320 34 480-4s300-44 480 12"
            stroke={preset.shapeSecondary}
            strokeWidth="3"
            opacity="0.45"
          />
          <circle cx="800" cy="64" r="34" fill={preset.shapeSecondary} opacity="0.18" />
        </g>
      )}

      {preset.pattern === "diamonds" && (
        <g>
          <rect
            x="700"
            y="38"
            width="120"
            height="120"
            rx="18"
            transform="rotate(45 760 98)"
            fill={preset.shapePrimary}
          />
          <rect
            x="540"
            y="108"
            width="72"
            height="72"
            rx="12"
            transform="rotate(45 576 144)"
            fill={preset.shapePrimary}
            opacity="0.65"
          />
          <circle cx="760" cy="98" r="18" fill={preset.shapeSecondary} opacity="0.55" />
          <circle cx="160" cy="40" r="80" fill={preset.shapePrimary} opacity="0.35" />
        </g>
      )}
    </svg>
  );
}

import { ART_TOKENS } from "@/lib/constants/artwork-palettes";

interface LogoProps {
  size?: number;
}

/** Placeholder interlocking-rings DuoVerse logo matching the Home HTML prototype. */
export function Logo({ size = 32 }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      className="block shrink-0"
    >
      <circle
        cx="12"
        cy="16"
        r="9"
        fill="none"
        stroke={ART_TOKENS.primary}
        strokeWidth="4"
      />
      <circle
        cx="20"
        cy="16"
        r="9"
        fill="none"
        stroke={ART_TOKENS.duo}
        strokeWidth="4"
      />
      <path
        d="M16 8.6a9 9 0 0 1 4.6 4.4"
        stroke={ART_TOKENS.primary}
        strokeWidth="4"
        fill="none"
      />
    </svg>
  );
}

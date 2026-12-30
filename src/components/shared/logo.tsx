import { ART_TOKENS } from "@/lib/constants/artwork-palettes";

interface LogoProps {
  size?: number;
}

/** Flat interlocking teal-ceramic and brushed-brass rings representing two players. */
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
        r="8.5"
        fill="none"
        stroke={ART_TOKENS.player1}
        strokeWidth="3.5"
      />
      <circle
        cx="20"
        cy="16"
        r="8.5"
        fill="none"
        stroke={ART_TOKENS.player2}
        strokeWidth="3.5"
      />
      <path
        d="M16 9a8.5 8.5 0 0 1 4.2 3.9"
        stroke={ART_TOKENS.player1}
        strokeWidth="3.5"
        fill="none"
      />
    </svg>
  );
}

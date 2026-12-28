import { ART_TOKENS } from "@/lib/constants/artwork-palettes";

/** Decorative SVG graphic for the Home Hero, matching the HTML prototype. */
export function BrandHeroOrbit() {
  return (
    <svg viewBox="0 0 270 220" aria-hidden="true" className="dv-hero-orbit">
      <g fill="none" stroke={ART_TOKENS.ink} strokeWidth="2">
        <ellipse
          cx="135"
          cy="110"
          rx="122"
          ry="46"
          transform="rotate(-22 135 110)"
          opacity="0.45"
        />
        <ellipse
          cx="135"
          cy="110"
          rx="104"
          ry="72"
          transform="rotate(24 135 110)"
          opacity="0.22"
        />
      </g>
      <circle cx="135" cy="108" r="46" fill={ART_TOKENS.ink} />
      <g stroke={ART_TOKENS.player1} strokeWidth="9" strokeLinecap="round">
        <path d="M111 96l20 20M131 96l-20 20" />
      </g>
      <circle cx="152" cy="118" r="12" fill="none" stroke={ART_TOKENS.player2} strokeWidth="8" />
      <circle cx="38" cy="151" r="17" fill={ART_TOKENS.player1} stroke={ART_TOKENS.ink} strokeWidth="5" />
      <circle cx="221" cy="58" r="22" fill={ART_TOKENS.player2} stroke={ART_TOKENS.ink} strokeWidth="5" />
      <circle cx="221" cy="58" r="9" fill="none" stroke={ART_TOKENS.ink} strokeWidth="4" />
      <path
        d="M70 34l5 13 13 5-13 5-5 13-5-13-13-5 13-5zM215 165l3 9 9 3-9 3-3 9-3-9-9-3 9-3z"
        fill={ART_TOKENS.ink}
      />
    </svg>
  );
}

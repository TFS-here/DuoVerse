import { ART_TOKENS } from "@/lib/constants/artwork-palettes";

/** Subtle architectural X/O board motif for the Home Hero right flank (zero sparkles, zero slop). */
export function BrandHeroOrbit() {
  return (
    <svg viewBox="0 0 260 210" aria-hidden="true" className="dv-hero-orbit">
      <defs>
        <radialGradient id="dv-hero-lamp" cx="55%" cy="46%" r="55%">
          <stop offset="0%" stopColor={ART_TOKENS.player2} stopOpacity="0.2" />
          <stop offset="100%" stopColor={ART_TOKENS.player2} stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="140" cy="102" r="102" fill="url(#dv-hero-lamp)" />
      <g fill="none" stroke="rgb(244 242 236 / 0.16)" strokeWidth="1.4" transform="rotate(-10 136 104)">
        <rect x="74" y="42" width="124" height="124" rx="20" fill="rgb(14 16 19 / 0.45)" />
        <line x1="115" y1="42" x2="115" y2="166" />
        <line x1="157" y1="42" x2="157" y2="166" />
        <line x1="74" y1="83" x2="198" y2="83" />
        <line x1="74" y1="125" x2="198" y2="125" />
      </g>
      <g transform="rotate(-10 136 104)">
        <g stroke={ART_TOKENS.player1} strokeWidth="6" strokeLinecap="round" opacity="0.92">
          <path d="M88 56l16 16M104 56l-16 16" />
          <path d="M128 96l16 16M144 96l-16 16" />
          <path d="M168 136l16 16M184 136l-16 16" />
        </g>
        <circle cx="176" cy="64" r="10" fill="none" stroke={ART_TOKENS.player2} strokeWidth="5.5" opacity="0.92" />
        <circle cx="96" cy="144" r="10" fill="none" stroke={ART_TOKENS.player2} strokeWidth="5.5" opacity="0.92" />
      </g>
    </svg>
  );
}

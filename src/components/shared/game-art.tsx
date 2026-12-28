import { GAME_ART_PALETTES } from "@/lib/constants/artwork-palettes";
import type { CatalogGameId } from "@/types";
import { cn } from "@/lib/utils/cn";

interface GameArtProps {
  gameId: CatalogGameId;
  className?: string;
}

const FOUR_BOARD = [
  [0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0],
  [0, 2, 1, 2, 0],
  [2, 1, 2, 1, 2],
] as const;

/** Placeholder 4:3 SVG game cover art preserving the HTML prototype illustrations. */
export function GameArt({ gameId, className }: GameArtProps) {
  if (gameId === "tic-tac-toe") {
    const p = GAME_ART_PALETTES["tic-tac-toe"];
    return (
      <svg
        viewBox="0 0 320 240"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        className={cn("block aspect-[4/3] w-full", className)}
      >
        <rect width="320" height="240" fill={p.bg} />
        <circle cx="270" cy="30" r="90" fill={p.glowCircle} />
        <g transform="rotate(-9 160 120)">
          <path
            d="M130 45v150M190 45v150M75 95h170M75 148h170"
            stroke={p.gridLine}
            strokeWidth="6"
            strokeLinecap="round"
          />
          <g stroke={p.p1} strokeWidth="11" strokeLinecap="round">
            <path d="M88 54l26 26M114 54l-26 26M147 109l26 26M173 109l-26 26M206 161l26 26M232 161l-26 26" />
          </g>
          <g stroke={p.p2} strokeWidth="10" fill="none">
            <circle cx="219" cy="68" r="15" />
            <circle cx="101" cy="174" r="15" />
          </g>
          <path d="M80 46L242 195" stroke={p.strike} strokeWidth="4" strokeLinecap="round" />
        </g>
      </svg>
    );
  }

  if (gameId === "four-in-a-row") {
    const p = GAME_ART_PALETTES["four-in-a-row"];
    return (
      <svg
        viewBox="0 0 320 240"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        className={cn("block aspect-[4/3] w-full", className)}
      >
        <rect width="320" height="240" fill={p.bg} />
        <circle cx="40" cy="220" r="100" fill={p.glowCircle} />
        <circle cx="228" cy="26" r="18" fill={p.p2} />
        <circle cx="228" cy="26" r="9" fill="none" stroke={p.ink} strokeWidth="3" />
        <rect x="60" y="54" width="200" height="164" rx="18" fill={p.board} />
        {FOUR_BOARD.map((row, r) =>
          row.map((val, c) => {
            const x = 84 + c * 38;
            const y = 76 + r * 40;
            return (
              <g key={`${r}-${c}`}>
                <circle
                  cx={x}
                  cy={y}
                  r="14"
                  fill={val === 1 ? p.p1 : val === 2 ? p.p2 : p.emptyHole}
                />
                {val === 2 && (
                  <circle cx={x} cy={y} r="7" fill="none" stroke={p.ink} strokeWidth="2.5" />
                )}
              </g>
            );
          }),
        )}
      </svg>
    );
  }

  if (gameId === "fruit-slicer") {
    const p = GAME_ART_PALETTES["fruit-slicer"];
    return (
      <svg
        viewBox="0 0 320 240"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        className={cn("block aspect-[4/3] w-full", className)}
      >
        <rect width="320" height="240" fill={p.bg} />
        <circle cx="260" cy="50" r="90" fill={p.glowCircle} />
        <circle cx="148" cy="126" r="46" fill={p.accent} opacity="0.25" />
        <path d="M90 176L234 66" stroke={p.highlight} strokeWidth="8" strokeLinecap="round" />
        <circle cx="152" cy="120" r="24" fill={p.accent} />
      </svg>
    );
  }

  const p = GAME_ART_PALETTES["memory-match"];
  const frontCards = [
    { x: 118, y: 48, r: -2 },
    { x: 196, y: 70, r: 12 },
  ] as const;

  return (
    <svg
      viewBox="0 0 320 240"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className={cn("block aspect-[4/3] w-full", className)}
    >
      <rect width="320" height="240" fill={p.bg} />
      <circle cx="280" cy="220" r="110" fill={p.glowCircle} />
      <g transform="rotate(-14 90 125)">
        <rect x="48" y="66" width="84" height="118" rx="14" fill={p.cardBack} />
        <rect
          x="58"
          y="76"
          width="64"
          height="98"
          rx="9"
          fill="none"
          stroke={p.ink}
          strokeWidth="3"
        />
        <circle cx="82" cy="125" r="15" fill="none" stroke={p.ink} strokeWidth="5" />
        <circle cx="98" cy="125" r="15" fill="none" stroke={p.ink} strokeWidth="5" />
      </g>
      {frontCards.map(({ x, y, r }) => (
        <g key={x} transform={`rotate(${r} ${x + 42} ${y + 59})`}>
          <rect x={x} y={y} width="84" height="118" rx="14" fill={p.cardFront} />
          <circle cx={x + 42} cy={y + 59} r="22" fill={p.cardIcon} />
          <circle cx={x + 34} cy={y + 54} r="3.5" fill={p.ink} />
          <circle cx={x + 50} cy={y + 54} r="3.5" fill={p.ink} />
          <path
            d={`M${x + 31} ${y + 66}q11 11 22 0`}
            stroke={p.ink}
            strokeWidth="3.5"
            fill="none"
            strokeLinecap="round"
          />
        </g>
      ))}
      <path
        d="M158 22l4 11 11 4-11 4-4 11-4-11-11-4 11-4zM45 205l3 8 8 3-8 3-3 8-3-8-8-3 8-3z"
        fill={p.sparkle}
      />
    </svg>
  );
}

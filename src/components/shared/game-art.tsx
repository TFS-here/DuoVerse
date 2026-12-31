import { ART_TOKENS, GAME_ART_PALETTES } from "@/lib/constants/artwork-palettes";
import type { CatalogGameId } from "@/types";
import { cn } from "@/lib/utils/cn";

interface GameArtProps {
  gameId: CatalogGameId;
  className?: string;
  imageClassName?: string;
}

const FOUR_BOARD = [
  [0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0],
  [0, 2, 1, 2, 0],
  [2, 1, 2, 1, 2],
] as const;

/**
 * Cohesive Midnight Tabletop 4:3 game cover art.
 * - Tic Tac Toe uses the studio obsidian-slate product photograph.
 * - Other covers use shaded metallic/slate vector illustrations (zero flat clipart, zero sparkles).
 */
export function GameArt({ gameId, className, imageClassName }: GameArtProps) {
  if (gameId === "tic-tac-toe") {
    return (
      <div className={cn("relative aspect-[4/3] w-full overflow-hidden bg-bg-base", className)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/art/game-tic-tac-toe.jpg"
          alt="Obsidian slate Tic Tac Toe board with teal X and brushed brass O pieces"
          className={cn("dv-art-zoom block h-full w-full object-cover object-center", imageClassName)}
          loading="eager"
        />
      </div>
    );
  }

  if (gameId === "four-in-a-row") {
    const p = GAME_ART_PALETTES["four-in-a-row"];
    return (
      <div className={cn("relative aspect-[4/3] w-full overflow-hidden bg-bg-base", className)}>
        <svg
          viewBox="0 0 320 240"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
          className={cn("dv-art-zoom block h-full w-full", imageClassName)}
        >
          <defs>
            <radialGradient id="dv-fiar-lamp" cx="24%" cy="18%" r="72%">
              <stop offset="0%" stopColor="#2E261E" stopOpacity="0.9" />
              <stop offset="100%" stopColor={p.bg} stopOpacity="1" />
            </radialGradient>
            <linearGradient id="dv-fiar-slate" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2E3542" />
              <stop offset="100%" stopColor="#1B1F27" />
            </linearGradient>
            <linearGradient id="dv-fiar-teal" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#6FE2D7" />
              <stop offset="100%" stopColor="#2C9A90" />
            </linearGradient>
            <linearGradient id="dv-fiar-brass" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#F8C27A" />
              <stop offset="100%" stopColor="#BA7526" />
            </linearGradient>
          </defs>
          <rect width="320" height="240" fill="url(#dv-fiar-lamp)" />
          <ellipse cx="160" cy="216" rx="112" ry="12" fill="#000000" opacity="0.48" />
          {/* Poised brass disc ready to drop */}
          <circle cx="222" cy="29" r="16" fill="url(#dv-fiar-brass)" />
          <circle cx="222" cy="29" r="8" fill="none" stroke={p.ink} strokeWidth="2.5" opacity="0.65" />
          {/* Machined slate rack */}
          <rect
            x="54"
            y="54"
            width="212"
            height="162"
            rx="16"
            fill="url(#dv-fiar-slate)"
            stroke="rgb(244 242 236 / 0.14)"
            strokeWidth="1.2"
          />
          <rect x="44" y="206" width="232" height="10" rx="5" fill="#171A21" stroke="rgb(244 242 236 / 0.08)" strokeWidth="1" />
          {FOUR_BOARD.map((row, r) =>
            row.map((val, c) => {
              const x = 82 + c * 39;
              const y = 78 + r * 38;
              return (
                <g key={`${r}-${c}`}>
                  <circle cx={x} cy={y + 1} r="14" fill="#0B0D11" opacity="0.7" />
                  <circle
                    cx={x}
                    cy={y}
                    r="13.5"
                    fill={
                      val === 1
                        ? "url(#dv-fiar-teal)"
                        : val === 2
                          ? "url(#dv-fiar-brass)"
                          : p.emptyHole
                    }
                  />
                  {val === 2 && (
                    <circle cx={x} cy={y} r="6.5" fill="none" stroke={p.ink} strokeWidth="2.2" opacity="0.65" />
                  )}
                  {val === 0 && (
                    <circle cx={x} cy={y} r="13.5" fill="none" stroke="rgb(244 242 236 / 0.05)" strokeWidth="1" />
                  )}
                </g>
              );
            }),
          )}
        </svg>
      </div>
    );
  }

  if (gameId === "fruit-drop") {
    const p = GAME_ART_PALETTES["fruit-drop"];
    return (
      <div className={cn("relative aspect-[4/3] w-full overflow-hidden bg-bg-base", className)}>
        <svg
          viewBox="0 0 320 240"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
          className={cn("dv-art-zoom block h-full w-full", imageClassName)}
        >
          <defs>
            <radialGradient id="dv-fd-lamp" cx="50%" cy="18%" r="74%">
              <stop offset="0%" stopColor="#263138" />
              <stop offset="100%" stopColor={p.bg} />
            </radialGradient>
            <linearGradient id="dv-fd-brass" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#F8C27A" />
              <stop offset="100%" stopColor="#B87627" />
            </linearGradient>
          </defs>
          <rect width="320" height="240" fill="url(#dv-fd-lamp)" />
          {/* Wooden walnut sloped V-chutes */}
          <path d="M24 106L114 166" stroke={p.walnut} strokeWidth="14" strokeLinecap="round" />
          <path d="M296 106L206 166" stroke={p.walnut} strokeWidth="14" strokeLinecap="round" />
          <path d="M24 106L114 166" stroke="url(#dv-fd-brass)" strokeWidth="2.5" strokeLinecap="round" opacity="0.65" />
          <path d="M296 106L206 166" stroke="url(#dv-fd-brass)" strokeWidth="2.5" strokeLinecap="round" opacity="0.65" />
          {/* Frosted glass receiving pit */}
          <rect
            x="98"
            y="162"
            width="124"
            height="62"
            rx="12"
            fill="rgb(138 214 226 / 0.14)"
            stroke="url(#dv-fd-brass)"
            strokeWidth="3"
          />
          {/* Hanging sculpted fruits */}
          <circle cx="96" cy="52" r="19" fill="#E84D5F" />
          <path d="M96 31c4-4 10-4 12 0-4 4-8 4-12 0z" fill="#44A369" />
          <circle cx="152" cy="56" r="19" fill="#F39237" />
          <circle cx="208" cy="50" r="18" fill="#F2CC3F" />
          <circle cx="122" cy="96" r="18" fill="#7E57C2" />
          <circle cx="182" cy="96" r="18" fill="#3EA86B" />
          {/* Dropping glossy strawberry + matched pit pair */}
          <circle cx="158" cy="134" r="17" fill="#E84D5F" stroke="#F4F2EC" strokeWidth="1.4" opacity="0.95" />
          <circle cx="136" cy="196" r="17" fill="#F39237" />
          <circle cx="176" cy="196" r="17" fill="#F39237" />
          <circle cx="156" cy="196" r="28" fill="none" stroke={p.teal} strokeWidth="2.2" opacity="0.55" />
          {/* Stylized gloved hand flick accent from right */}
          <g transform="translate(232 88) rotate(-14)">
            <rect x="0" y="-12" width="38" height="24" rx="10" fill="#F4F2EC" />
            <rect x="34" y="-11" width="18" height="22" rx="6" fill={p.teal} />
            <rect x="-24" y="-7" width="28" height="10" rx="5" fill="#F4F2EC" />
          </g>
        </svg>
      </div>
    );
  }

  if (gameId === "fruit-slicer") {
    const p = GAME_ART_PALETTES["fruit-slicer"];
    return (
      <div className={cn("relative aspect-[4/3] w-full overflow-hidden bg-bg-base", className)}>
        <svg
          viewBox="0 0 320 240"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
          className={cn("dv-art-zoom block h-full w-full", imageClassName)}
        >
          <defs>
            <radialGradient id="dv-fs-bg" cx="72%" cy="22%" r="76%">
              <stop offset="0%" stopColor="#2E2326" />
              <stop offset="100%" stopColor={p.bg} />
            </radialGradient>
            <linearGradient id="dv-fs-fruit" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#F5A7AB" />
              <stop offset="100%" stopColor="#C95E66" />
            </linearGradient>
            <linearGradient id="dv-fs-blade" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor={ART_TOKENS.player1} stopOpacity="0.2" />
              <stop offset="55%" stopColor="#F8F6F0" />
              <stop offset="100%" stopColor={ART_TOKENS.player2} />
            </linearGradient>
          </defs>
          <rect width="320" height="240" fill="url(#dv-fs-bg)" />
          {/* Wooden cutting slate edge */}
          <rect x="38" y="168" width="244" height="36" rx="10" fill="#181A20" stroke="rgb(244 242 236 / 0.08)" strokeWidth="1" />
          <ellipse cx="152" cy="184" rx="74" ry="10" fill="#000000" opacity="0.52" />
          {/* Upper split fruit half */}
          <g transform="translate(-8 -9) rotate(-6 154 116)">
            <clipPath id="dv-fs-top">
              <path d="M84 166L228 50V0H84Z" />
            </clipPath>
            <circle cx="154" cy="116" r="46" fill="url(#dv-fs-fruit)" clipPath="url(#dv-fs-top)" />
            <circle cx="154" cy="116" r="38" fill="none" stroke="#F4F2EC" strokeWidth="2.5" opacity="0.32" clipPath="url(#dv-fs-top)" />
          </g>
          {/* Lower split fruit half */}
          <g transform="translate(8 9) rotate(4 154 116)">
            <clipPath id="dv-fs-bot">
              <path d="M84 166L228 50V240H84Z" />
            </clipPath>
            <circle cx="154" cy="116" r="46" fill="url(#dv-fs-fruit)" clipPath="url(#dv-fs-bot)" />
            <circle cx="154" cy="116" r="38" fill="none" stroke="#0E1013" strokeWidth="2.5" opacity="0.22" clipPath="url(#dv-fs-bot)" />
          </g>
          {/* Secondary sliced teal citrus disc */}
          <g transform="translate(226 146) rotate(16)">
            <circle cx="0" cy="0" r="24" fill="#2A7B75" />
            <circle cx="0" cy="0" r="18" fill={ART_TOKENS.player1} opacity="0.88" />
            <path d="M-12 0h24M0 -12v24M-8.5 -8.5l17 17M8.5 -8.5l-17 17" stroke={ART_TOKENS.ink} strokeWidth="1.6" opacity="0.32" />
          </g>
          {/* Clean slash arc */}
          <path d="M72 178L244 42" stroke="url(#dv-fs-blade)" strokeWidth="4.5" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  const p = GAME_ART_PALETTES["memory-match"];
  return (
    <div className={cn("relative aspect-[4/3] w-full overflow-hidden bg-bg-base", className)}>
      <svg
        viewBox="0 0 320 240"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        className={cn("dv-art-zoom block h-full w-full", imageClassName)}
      >
        <defs>
          <radialGradient id="dv-mm-lamp" cx="74%" cy="18%" r="78%">
            <stop offset="0%" stopColor="#1B2A2C" />
            <stop offset="100%" stopColor={p.bg} />
          </radialGradient>
          <linearGradient id="dv-mm-back" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#272D38" />
            <stop offset="100%" stopColor="#15181F" />
          </linearGradient>
          <linearGradient id="dv-mm-ivory" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#F8F6F0" />
            <stop offset="100%" stopColor="#DED8CC" />
          </linearGradient>
        </defs>
        <rect width="320" height="240" fill="url(#dv-mm-lamp)" />
        {/* Face-down matte slate card with brass geometric linework */}
        <g transform="rotate(-14 92 126)">
          <rect x="52" y="70" width="84" height="118" rx="12" fill="#000000" opacity="0.45" />
          <rect
            x="48"
            y="64"
            width="84"
            height="118"
            rx="12"
            fill="url(#dv-mm-back)"
            stroke="rgb(240 164 77 / 0.42)"
            strokeWidth="1.2"
          />
          <rect
            x="58"
            y="74"
            width="64"
            height="98"
            rx="8"
            fill="none"
            stroke="rgb(240 164 77 / 0.45)"
            strokeWidth="1.4"
          />
          <circle cx="82" cy="123" r="14" fill="none" stroke={ART_TOKENS.player1} strokeWidth="3" opacity="0.85" />
          <circle cx="98" cy="123" r="14" fill="none" stroke={ART_TOKENS.player2} strokeWidth="3" opacity="0.85" />
        </g>
        {/* Matching face-up ivory cards */}
        {[
          { x: 120, y: 48, r: -3 },
          { x: 192, y: 66, r: 10 },
        ].map(({ x, y, r }) => (
          <g key={x} transform={`rotate(${r} ${x + 42} ${y + 59})`}>
            <rect x={x + 4} y={y + 6} width="84" height="118" rx="12" fill="#000000" opacity="0.46" />
            <rect
              x={x}
              y={y}
              width="84"
              height="118"
              rx="12"
              fill="url(#dv-mm-ivory)"
              stroke="rgb(255 255 255 / 0.65)"
              strokeWidth="1"
            />
            <rect
              x={x + 9}
              y={y + 9}
              width="66"
              height="100"
              rx="7"
              fill="none"
              stroke="rgb(14 16 19 / 0.14)"
              strokeWidth="1"
            />
            <circle cx={x + 42} cy={y + 59} r="20" fill={ART_TOKENS.player1} />
            <path
              d={`M${x + 32} ${y + 59}L${x + 42} ${y + 49}L${x + 52} ${y + 59}L${x + 42} ${y + 69}Z`}
              fill={ART_TOKENS.ink}
              opacity="0.86"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}

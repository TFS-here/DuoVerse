"use client";

import dynamic from "next/dynamic";

const HeroBoard3DLazy = dynamic(
  () => import("@/components/shared/hero-board-3d").then((mod) => mod.HeroBoard3D),
  {
    ssr: false,
    loading: () => (
      <div className="relative h-full w-full overflow-hidden bg-bg-base">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/art/game-tic-tac-toe.jpg"
          alt="Carved obsidian slate Tic Tac Toe board with teal X and brass O tokens"
          className="block h-full w-full object-cover object-center"
        />
      </div>
    ),
  },
);

export function HeroBoardClient({ className }: { className?: string }) {
  return <HeroBoard3DLazy className={className} />;
}

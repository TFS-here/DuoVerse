import { Avatar } from "@/components/shared/avatar";
import { XpBar } from "@/components/shared/xp-bar";
import type { CurrentPlayer } from "@/types";

interface PlayerStripProps {
  me: CurrentPlayer;
  isNewPlayer: boolean;
}

export function PlayerStrip({ me, isNewPlayer }: PlayerStripProps) {
  return (
    <section
      aria-label="Player summary"
      className="mb-6 flex flex-wrap items-center gap-4"
    >
      <Avatar avatar={me.avatar} label={`${me.nickname} avatar`} size={64} />
      <div className="min-w-[200px] flex-1">
        <h2 className="text-[20px] font-semibold leading-7 tracking-[-0.015em] text-text-primary sm:text-[22px]">
          {isNewPlayer ? `Welcome, ${me.nickname}` : me.nickname}
        </h2>
        <XpBar level={me.level} xp={me.xp} />
      </div>
    </section>
  );
}

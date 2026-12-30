"use client";

import { LiveRoomView } from "@/features/room/components/live-room-view";
import { RoomExperienceView } from "@/features/room/components/room-experience-view";
import { isMockMode } from "@/lib/env";

export function RoomRouteView({ rawCode }: { rawCode: string }) {
  if (isMockMode) {
    return <RoomExperienceView rawCode={rawCode} />;
  }
  return <LiveRoomView rawCode={rawCode} />;
}

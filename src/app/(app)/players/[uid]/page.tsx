import { PlayerProfileByUidView } from "@/features/social/components/player-profile-by-uid-view";

export const metadata = { title: "Player profile" };

export default async function PlayerProfilePage({
  params,
}: {
  params: Promise<{ uid: string }>;
}) {
  const { uid } = await params;
  return <PlayerProfileByUidView uid={uid} />;
}

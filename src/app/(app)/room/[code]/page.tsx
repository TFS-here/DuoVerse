import { RoomRouteView } from "@/features/room/components/room-route-view";

export const metadata = { title: "Waiting room" };

export default async function RoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <RoomRouteView rawCode={code} />;
}

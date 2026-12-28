import { RoomExperienceView } from "@/features/room/components/room-experience-view";

export const metadata = { title: "Waiting room" };

export default async function RoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <RoomExperienceView rawCode={code} />;
}

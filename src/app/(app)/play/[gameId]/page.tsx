import { PageTransition } from "@/components/shared/page-transition";
import { GameDetailView } from "@/features/play/components/game-detail-view";

export const metadata = { title: "Game details" };

export default async function GameDetailPage({
  params,
}: {
  params: Promise<{ gameId: string }>;
}) {
  const { gameId } = await params;
  return (
    <PageTransition variant="directional">
      <GameDetailView gameId={gameId} />
    </PageTransition>
  );
}

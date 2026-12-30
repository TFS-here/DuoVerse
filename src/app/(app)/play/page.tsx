import { PageTransition } from "@/components/shared/page-transition";
import { PlayLibraryView } from "@/features/play/components/play-library-view";

export const metadata = { title: "Play" };

export default function PlayPage() {
  return (
    <PageTransition variant="directional">
      <PlayLibraryView />
    </PageTransition>
  );
}

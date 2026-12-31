import { PageTransition } from "@/components/shared/page-transition";
import { FruitDropExperience } from "@/games/fruit-drop/components/fruit-drop-hud";

export const metadata = { title: "Fruit Funnel 3D" };

export default function FruitDropPage() {
  return (
    <PageTransition variant="directional">
      <FruitDropExperience />
    </PageTransition>
  );
}

import { StatusView } from "@/components/shared/status-view";

export const metadata = { title: "Maintenance" };

export default function MaintenancePage() {
  return (
    <StatusView
      code="MAINTENANCE"
      title="Back shortly"
      description="DuoVerse maintenance messaging and retry controls use this calm status layout with voice disconnected."
    />
  );
}

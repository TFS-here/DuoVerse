import { StatusView } from "@/components/shared/status-view";
import { ROUTES } from "@/lib/constants/routes";

export const metadata = { title: "Maintenance" };

export default function MaintenancePage() {
  return (
    <StatusView
      code="MAINTENANCE"
      title="Back shortly"
      description="DuoVerse is undergoing brief maintenance. Voice chat disconnects automatically while maintenance is active."
      actionHref={ROUTES.home}
      actionLabel="Try again"
    />
  );
}

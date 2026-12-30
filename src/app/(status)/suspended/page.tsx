import { StatusView } from "@/components/shared/status-view";
import { ROUTES } from "@/lib/constants/routes";

export const metadata = { title: "Suspended" };

export default function SuspendedPage() {
  return (
    <StatusView
      code="SUSPENDED"
      title="Account suspended"
      description="Your account is currently suspended and cannot access rooms, messaging, or party voice. Active voice connections disconnect automatically."
      actionHref={ROUTES.login}
      actionLabel="Return to login"
    />
  );
}

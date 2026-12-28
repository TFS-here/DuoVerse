import { StatusView } from "@/components/shared/status-view";

export const metadata = { title: "Suspended" };

export default function SuspendedPage() {
  return (
    <StatusView
      code="STATUS"
      title="Account suspended"
      description="Suspension notices with reason, end date, and appeal form are implemented in Milestone 7. Party voice disconnects automatically on this layout."
    />
  );
}

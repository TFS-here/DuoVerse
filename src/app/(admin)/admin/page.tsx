import { StatusView } from "@/components/shared/status-view";

export const metadata = { title: "Admin overview" };

export default function AdminOverviewPage() {
  return (
    <StatusView
      code="CLOSED BETA"
      title="Admin & Moderation Console (Post-Beta)"
      description="Public access to /api/v1/admin/* is intentionally blocked at the Caddy edge during Closed Beta. The full report queue, evidence review, and moderation workflow UI will ship behind MFA-enforced admin access after Closed Beta."
      milestoneNote="Voice revocation replay remains restricted to internal admin operators with MFA."
    />
  );
}

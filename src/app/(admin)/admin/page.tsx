import { StatusView } from "@/components/shared/status-view";

export const metadata = { title: "Admin overview" };

export default function AdminOverviewPage() {
  return (
    <StatusView
      code="M7"
      title="Admin & Moderation shell"
      description="This separate plain-surface AdminShell intentionally avoids brand gradients and glow. Report queues, evidence review, appeals, user actions, announcements, and audit logs arrive in Milestone 7."
      milestoneNote="Real 2FA/admin authentication is deferred to backend integration (no fake security gate)."
    />
  );
}

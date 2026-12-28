import { StatusView } from "@/components/shared/status-view";

export const metadata = { title: "Privacy (Placeholder)" };

export default function PrivacyPage() {
  return (
    <StatusView
      code="PLACEHOLDER"
      title="Privacy Policy — Draft Placeholder"
      description="This is placeholder text only and is not finalized legal policy. Replace with a legally reviewed Privacy Policy before public launch."
      milestoneNote="Final privacy language, retention disclosures, and regional age notices are pending legal review."
    />
  );
}

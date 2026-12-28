import { StatusView } from "@/components/shared/status-view";

export const metadata = { title: "Messages" };

export default function MessagesPage() {
  return (
    <StatusView
      headingLevel="h2"
      code="M8"
      title="Messages"
      description="Notice the right-hand Friends column automatically hides on /messages. Friends-only 1:1 chat with Bangla/English Unicode support arrives in Milestone 8 (after moderation in Milestone 7)."
    />
  );
}

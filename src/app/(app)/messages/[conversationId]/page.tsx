import { MessagesWorkspace } from "@/features/messaging/components/messages-workspace";

export const metadata = { title: "Messages" };

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ conversationId: string }>;
}) {
  const { conversationId } = await params;
  return <MessagesWorkspace activeConversationId={decodeURIComponent(conversationId)} />;
}

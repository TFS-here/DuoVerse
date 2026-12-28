import { VerifyEmailPanel } from "@/features/auth/components/verify-email-panel";

export const metadata = { title: "Verify email" };

export default async function VerifyEmailTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <VerifyEmailPanel token={token} />;
}

import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";

export const metadata = { title: "Choose a new password" };

export default async function ResetPasswordTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <ResetPasswordForm token={token} />;
}

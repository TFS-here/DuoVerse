import type { ReactNode } from "react";
import { OnboardingLayout } from "@/components/layouts/onboarding-layout";

export default function OnboardingRouteLayout({ children }: { children: ReactNode }) {
  return <OnboardingLayout stepLabel="Step 1 of 3">{children}</OnboardingLayout>;
}

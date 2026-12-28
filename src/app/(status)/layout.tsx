import type { ReactNode } from "react";
import { StatusLayout } from "@/components/layouts/status-layout";

export default function StatusRouteLayout({ children }: { children: ReactNode }) {
  return <StatusLayout>{children}</StatusLayout>;
}

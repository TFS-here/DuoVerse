import type { ReactNode } from "react";
import { AdminShell } from "@/components/layouts/admin-shell";

export default function AdminRouteLayout({ children }: { children: ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}

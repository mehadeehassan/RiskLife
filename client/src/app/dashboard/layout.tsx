import type { ReactNode } from "react";
import { requireDashboardUser } from "@/lib/server-session";
import { DashboardShell } from "./dashboard-shell";

export const metadata = { title: "Dashboard", robots: { index: false } };

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const user = await requireDashboardUser();
  return <DashboardShell user={user}>{children}</DashboardShell>;
}

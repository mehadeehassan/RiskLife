import { redirect } from "next/navigation";
import { requireDashboardUser } from "@/lib/server-session";
import { UserManagement } from "./user-management";

export default async function AllUsersPage() {
  const user = await requireDashboardUser();
  if (user.role !== "admin") redirect("/dashboard");
  return <UserManagement adminId={user.id} />;
}

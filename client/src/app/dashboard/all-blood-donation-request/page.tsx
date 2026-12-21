import { redirect } from "next/navigation";
import { requireDashboardUser } from "@/lib/server-session";
import { StaffRequestQueue } from "./request-queue";

export const metadata = { title: "Request management" };

export default async function StaffRequestPage() {
  const user = await requireDashboardUser();
  if (user.role !== "admin" && user.role !== "volunteer") redirect("/dashboard");
  return (
    <div>
      <p className="eyebrow">Request management</p>
      <h2 className="display mt-3 text-4xl">{user.role === "admin" ? "All donation requests" : "Volunteer request queue"}</h2>
      <StaffRequestQueue role={user.role} />
    </div>
  );
}

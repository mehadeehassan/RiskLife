import { redirect } from "next/navigation";
import { requireDashboardUser } from "@/lib/server-session";
import { MyDonationRequests } from "./my-requests";

export const metadata = { title: "My donation requests" };

export default async function MyRequestsPage() {
  const user = await requireDashboardUser();
  if (user.role !== "donor") redirect("/dashboard");
  return (
    <div>
      <p className="eyebrow">Request history</p>
      <h2 className="display mt-3 text-4xl">My donation requests</h2>
      <MyDonationRequests />
    </div>
  );
}

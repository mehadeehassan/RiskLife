import { redirect } from "next/navigation";
import { requireDashboardUser } from "@/lib/server-session";
import { CreateDonationRequest } from "./request-form";

export const metadata = { title: "Create donation request" };

export default async function CreateRequestPage() {
  const user = await requireDashboardUser();
  if (user.role !== "donor" && user.role !== "admin") redirect("/dashboard");
  return (
    <div>
      <p className="eyebrow">New request</p>
      <h2 className="display mt-3 text-4xl">Create a blood donation request</h2>
      <CreateDonationRequest />
    </div>
  );
}

import { redirect } from "next/navigation";
import { requireDashboardUser } from "@/lib/server-session";
import { EditDonationRequest } from "./edit-request";

export default async function EditRequestPage({ params }: PageProps<"/dashboard/requests/[id]/edit">) {
  const user = await requireDashboardUser();
  if (!["donor", "admin"].includes(user.role)) redirect("/dashboard");
  return (
    <div>
      <p className="eyebrow">Pending request</p>
      <h2 className="display mt-3 text-4xl">Edit donation request</h2>
      <EditDonationRequest id={(await params).id} />
    </div>
  );
}

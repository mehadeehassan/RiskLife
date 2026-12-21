import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireDashboardUser } from "@/lib/server-session";
import { buttonVariants } from "@/components/ui/button";
import { EditDonationRequest } from "./edit-request";

export default async function EditRequestPage({ params }: PageProps<"/dashboard/requests/[id]/edit">) {
  const user = await requireDashboardUser();
  if (!["donor", "admin"].includes(user.role)) redirect("/dashboard");
  const backHref =
    user.role === "admin"
      ? "/dashboard/all-blood-donation-request"
      : "/dashboard/my-donation-requests";
  return (
    <div>
      <Link
        href={backHref}
        className={buttonVariants({ variant: "outline", size: "sm" })}
      >
        <ArrowLeft aria-hidden="true" />
        Back to requests
      </Link>
      <p className="eyebrow mt-6">Pending request</p>
      <h2 className="display mt-3 text-4xl">Edit donation request</h2>
      <EditDonationRequest backHref={backHref} id={(await params).id} />
    </div>
  );
}

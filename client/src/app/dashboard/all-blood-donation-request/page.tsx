import { redirect } from "next/navigation";
import { requireDashboardUser } from "@/lib/server-session";
import { RequestAmbientGlow } from "@/components/request-ambient-glow";
import { StaffRequestQueue } from "./request-queue";

export const metadata = { title: "Request management" };

export default async function StaffRequestPage() {
  const user = await requireDashboardUser();
  if (user.role !== "admin" && user.role !== "volunteer") redirect("/dashboard");
  return (
    <div className="space-y-5">
      <section className="relative isolate overflow-hidden rounded-3xl border border-primary/10 bg-gradient-to-br from-card via-card to-blush/30 p-5 shadow-card sm:p-7">
        <RequestAmbientGlow />
        <div className="relative">
          <p className="eyebrow">Request management</p>
          <h2 className="display mt-2 text-3xl sm:text-4xl">
            {user.role === "admin" ? "All donation requests" : "Volunteer request queue"}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {user.role === "admin"
              ? "Review requests across the community and coordinate eligible actions."
              : "Track request progress and help resolve in-progress donations. You can filter the queue but cannot edit or claim requests."}
          </p>
        </div>
      </section>
      <StaffRequestQueue role={user.role} />
    </div>
  );
}

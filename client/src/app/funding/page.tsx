import { requireDashboardUser } from "@/lib/server-session";
import { DashboardShell } from "../dashboard/dashboard-shell";
import { Funding } from "./funding";

export const metadata = { title: "Funding", robots: { index: false } };

export default async function FundingPage({ searchParams }: PageProps<"/funding">) {
  const user = await requireDashboardUser();
  const { outcome, tranId } = await searchParams;
  const notice = outcome === "success" ? "Checkout returned. Payment is awaiting verification."
    : outcome === "fail" ? "Checkout reported a failure. No payment has been verified."
    : outcome === "cancel" ? "Checkout was canceled. No payment has been verified."
    : null;
  const reference = notice && typeof tranId === "string" && /^[a-f0-9]{30}$/.test(tranId) ? tranId : null;
  return (
    <DashboardShell user={user}>
      <Funding phone={user.phoneNumber ?? ""} notice={notice} reference={reference} />
    </DashboardShell>
  );
}

import { requireDashboardUser } from "@/lib/server-session";
import { DashboardShell } from "../dashboard/dashboard-shell";
import { Funding } from "./funding";

export const metadata = { title: "Funding", robots: { index: false } };

export default async function FundingPage({ searchParams }: PageProps<"/funding">) {
  const user = await requireDashboardUser();
  const { outcome, tranId } = await searchParams;
  const notice = outcome === "success" || outcome === "fail" || outcome === "cancel" ? outcome : null;
  const reference = notice && typeof tranId === "string" && /^[a-f0-9]{30}$/.test(tranId) ? tranId : null;
  return (
    <DashboardShell user={user}>
      <Funding admin={user.role === "admin"} key={user.id} account={user.id}
        name={user.name} email={user.email} phone={user.phoneNumber ?? ""}
        notice={notice} reference={reference} />
    </DashboardShell>
  );
}

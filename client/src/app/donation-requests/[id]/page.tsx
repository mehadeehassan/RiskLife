import { DonationRequestDetail } from "./request-detail";
import { Navigation } from "@/components/home/navigation";
import { getIdentity } from "@/lib/server-session";
import { SiteFooter } from "@/components/site-footer";

export default async function RequestDetailPage({ params }: PageProps<"/donation-requests/[id]">) {
  const { id } = await params;
  const identity = await getIdentity();
  return (
    <>
      <Navigation user={identity.state === "active" ? identity.user : null} />
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:py-12">
        <DonationRequestDetail key={id} id={id} />
      </main>
      <SiteFooter user={identity.state === "active" ? identity.user : null} />
    </>
  );
}

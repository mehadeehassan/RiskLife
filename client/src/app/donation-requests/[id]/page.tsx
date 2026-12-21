import { DonationRequestDetail } from "./request-detail";
import { BackToHome } from "@/components/back-to-home";
import { Navigation } from "@/components/home/navigation";
import { getIdentity } from "@/lib/server-session";

export default async function RequestDetailPage({ params }: PageProps<"/donation-requests/[id]">) {
  const { id } = await params;
  const identity = await getIdentity();
  return (
    <>
      <Navigation user={identity.state === "active" ? identity.user : null} />
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:py-12">
        <BackToHome />
        <DonationRequestDetail key={id} id={id} />
      </main>
    </>
  );
}

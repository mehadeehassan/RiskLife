import { DonationRequestList } from "./request-list";
import { BackToHome } from "@/components/back-to-home";
import { Navigation } from "@/components/home/navigation";
import { getIdentity } from "@/lib/server-session";

export const metadata = { title: "Donation requests" };

export default async function DonationRequestsPage() {
  const identity = await getIdentity();
  return (
    <>
      <Navigation user={identity.state === "active" ? identity.user : null} />
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-16">
        <BackToHome />
        <p className="eyebrow">Community board</p>
        <h1 className="display mt-3 text-4xl sm:text-6xl">Donation requests</h1>
        <p className="mt-4 max-w-2xl text-muted-foreground">
          Review pending requests near you and open one to confirm whether you can donate.
        </p>
        <DonationRequestList />
      </main>
    </>
  );
}

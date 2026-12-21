import { DonationRequestList } from "./request-list";
import { BackToHome } from "@/components/back-to-home";

export const metadata = { title: "Donation requests" };

export default function DonationRequestsPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-16">
      <BackToHome />
      <p className="eyebrow">Community board</p>
      <h1 className="display mt-3 text-4xl sm:text-6xl">Donation requests</h1>
      <p className="mt-4 max-w-2xl text-muted-foreground">
        Review pending requests near you and open one to confirm whether you can donate.
      </p>
      <DonationRequestList />
    </main>
  );
}

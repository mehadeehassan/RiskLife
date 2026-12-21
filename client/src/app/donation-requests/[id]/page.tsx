import { DonationRequestDetail } from "./request-detail";
import { BackToHome } from "@/components/back-to-home";

export default async function RequestDetailPage({ params }: PageProps<"/donation-requests/[id]">) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:py-16">
      <BackToHome />
      <DonationRequestDetail id={(await params).id} />
    </main>
  );
}

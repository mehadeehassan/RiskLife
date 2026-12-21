import { BackToHome } from "@/components/back-to-home";
import { DonationRequestDetailSkeleton } from "@/components/loading-skeletons";

export default function Loading() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:py-12">
      <DonationRequestDetailSkeleton header={<BackToHome contained />} />
    </main>
  );
}

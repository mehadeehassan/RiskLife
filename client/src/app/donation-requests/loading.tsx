import { DonationRequestListSkeleton } from "@/components/loading-skeletons";

export default function Loading() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-16">
      <DonationRequestListSkeleton />
    </main>
  );
}

import { DonationRequestList } from "./request-list";
import { BackToHome } from "@/components/back-to-home";
import { Navigation } from "@/components/home/navigation";
import { getIdentity } from "@/lib/server-session";
import { HeartPulse } from "lucide-react";
import { RequestAmbientGlow } from "@/components/request-ambient-glow";
import { SiteFooter } from "@/components/site-footer";

export const metadata = { title: "Donation requests" };

export default async function DonationRequestsPage() {
  const identity = await getIdentity();
  return (
    <>
      <Navigation user={identity.state === "active" ? identity.user : null} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:py-14">
        <section className="relative isolate overflow-hidden rounded-[2rem] border border-primary/10 bg-gradient-to-br from-card via-card to-blush/40 px-gutter py-7 shadow-card sm:px-panel sm:py-10">
          <RequestAmbientGlow />
          <div className="relative max-w-3xl">
            <BackToHome />
            <p className="eyebrow mt-6">Community blood network</p>
            <h1 className="display mt-3 text-4xl sm:text-6xl">Donation requests</h1>
            <p className="mt-4 max-w-2xl leading-relaxed text-muted-foreground">
              Review open requests near you, check the hospital and Bangladesh-local schedule,
              then confirm whether you can help.
            </p>
            <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-primary/10 bg-white/70 px-4 py-2 text-sm font-semibold text-primary">
              <HeartPulse size={17} aria-hidden="true" />
              Every timely donation matters
            </div>
          </div>
        </section>
        <DonationRequestList />
      </main>
      <SiteFooter user={identity.state === "active" ? identity.user : null} />
    </>
  );
}

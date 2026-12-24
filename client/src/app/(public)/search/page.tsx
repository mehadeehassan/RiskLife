import { HeartPulse, MapPin } from "lucide-react";
import { Container } from "@/components/container";
import { Navigation } from "@/components/home/navigation";
import { DonorSearch } from "./donor-search";
import { getIdentity } from "@/lib/server-session";
import { SiteFooter } from "@/components/site-footer";

export const metadata = { title: "Find donors" };

export default async function DonorSearchPage() {
  const identity = await getIdentity();
  return (
    <div className="flex min-h-dvh flex-col">
      <Navigation user={identity.state === "active" ? identity.user : null} />
      <main className="flex-1">
        <Container className="space-y-8 py-8 lg:py-14">
          <section className="grid gap-6 rounded-[2rem] border border-primary/10 bg-gradient-to-br from-card via-card to-blush/40 p-6 shadow-card sm:p-10 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
            <div className="max-w-3xl">
              <p className="eyebrow flex items-center gap-2">
                <MapPin size={16} aria-hidden="true" />
                Public donor directory
              </p>
              <h1 className="display mt-4 text-4xl sm:text-6xl">Find a donor near you</h1>
              <p className="mt-4 max-w-2xl leading-relaxed text-muted-foreground">
                Search active donors by blood group and location. Contact details stay private;
                coordinate through an authorized donation request.
              </p>
            </div>
            <span className="grid size-16 place-items-center rounded-2xl bg-primary/10 text-primary md:size-20">
              <HeartPulse size={34} aria-hidden="true" />
            </span>
          </section>
          <DonorSearch />
        </Container>
      </main>
      <SiteFooter user={identity.state === "active" ? identity.user : null} />
    </div>
  );
}

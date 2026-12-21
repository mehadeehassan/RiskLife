import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowUpRight, Heart, MapPin } from "lucide-react";
import { Brand } from "@/components/brand";
import { Container } from "@/components/container";
import { Navigation } from "@/components/home/navigation";
import { Featured } from "@/components/home/featured";
import { buttonVariants } from "@/components/ui/button";
import { getIdentity } from "@/lib/server-session";

const steps = [
  ["Join the community", "Create your donor profile with your blood group, district and upazila."],
  [
    "Find a local request",
    "Look for a matching blood group, then check the hospital and the time you’re needed.",
  ],
  [
    "Talk to the blood bank",
    "Call the hospital before you travel. Ask about screening, eligibility and what to bring.",
  ],
];

function Seal() {
  return (
    <div
      aria-hidden
      className="absolute bottom-[8%] -left-[7%] grid aspect-square w-[25%] -rotate-12 place-items-center rounded-full border-4 border-background bg-primary text-white"
    >
      <svg
        viewBox="0 0 120 120"
        className="absolute inset-0 size-full fill-current text-[11px] font-bold tracking-[2.1px]"
      >
        <defs>
          <path id="seal" d="M60 60m-44 0a44 44 0 1 1 88 0a44 44 0 1 1 -88 0" />
        </defs>
        <text>
          <textPath href="#seal" textLength="274">
            GIVE BLOOD • GIVE HOPE • RISKLIFE •{" "}
          </textPath>
        </text>
      </svg>
      <Heart className="size-2/5 fill-current" strokeWidth={1} />
    </div>
  );
}

export default async function Home({ searchParams }: PageProps<"/">) {
  if (process.env.NODE_ENV === "development" && (await searchParams).preview === "design") {
    const { DesignPreview } = await import("./design-preview");
    return <DesignPreview />;
  }
  const identity = await getIdentity();
  const user = identity.state === "active" ? identity.user : null;
  const member = user !== null;
  const destination = member ? "/dashboard" : "/register";
  return (
    <>
      <Navigation user={user} />
      <main>
        <Container className="grid items-center gap-10 py-10 md:grid-cols-[1.05fr_1fr] md:py-14 lg:gap-16 lg:py-16">
          <div>
            <p className="eyebrow flex items-center gap-2">
              <MapPin size={16} />
              Bangladesh donor network
            </p>
            <h1 className="display mt-6 text-[clamp(3.1rem,7vw,6.6rem)] leading-[.98]">
              Give blood.
              <br />
              <em className="text-primary">Give hope.</em>
            </h1>
            <p className="mt-6 max-w-md text-base leading-relaxed text-muted-foreground lg:text-lg">
              Behind every blood request is a family waiting for good news. Find someone near you
              who needs a donor.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
              <Link className={buttonVariants({ size: "lg" })} href={destination}>
                {member ? "My dashboard" : "Become a donor"}
                <ArrowUpRight />
              </Link>
              <a
                href="#requests"
                className="flex min-h-11 items-center gap-2 text-sm font-semibold underline decoration-primary/40 underline-offset-8 hover:text-primary"
              >
                Find donation requests
                <ArrowDown size={16} />
              </a>
            </div>
          </div>
          <div className="relative mx-auto w-[90%] max-w-[31rem] md:w-full">
            <Image
              src="/community.webp"
              width={1200}
              height={1200}
              sizes="(min-width: 1100px) 496px, (min-width: 768px) 44vw, 90vw"
              alt="Illustration of a smiling donor after giving blood"
              preload
              className="aspect-square w-full rounded-[48%_48%_2rem_2rem] object-cover"
            />
            <Seal />
          </div>
        </Container>
        <Featured />
        <section id="about" className="border-t bg-card py-16 lg:py-24">
          <Container className="grid items-start gap-8 md:grid-cols-[.85fr_1fr]">
            <div>
              <p className="eyebrow">How RiskLife works</p>
              <h2 className="display mt-5 max-w-md text-5xl lg:text-6xl">
                From a request
                <br />
                to a <em className="text-primary">helping hand.</em>
              </h2>
            </div>
            <div>
              {steps.map(([title, copy], i) => (
                <article
                  key={title}
                  className="flex gap-5 border-b py-6 first:pt-0 last:border-0 last:pb-0"
                >
                  <span className="font-display text-3xl italic text-primary">0{i + 1}</span>
                  <div>
                    <h3 className="text-xl font-semibold">{title}</h3>
                    <p className="mt-2 leading-relaxed text-muted-foreground">{copy}</p>
                  </div>
                </article>
              ))}
            </div>
          </Container>
        </section>
        <Container className="py-14 lg:py-20">
          <section className="relative isolate overflow-hidden rounded-3xl bg-wine px-6 py-12 text-white sm:p-14">
            <svg
              aria-hidden
              viewBox="0 0 400 360"
              className="absolute inset-y-0 right-0 -z-10 h-full text-blush/20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              {Array.from({ length: 15 }, (_, i) => (
                <path
                  key={i}
                  transform={`translate(${i * 9} ${i * 3})`}
                  d="M30 390C-80 230 354 194 211 74C130 22 92 136 185 195S425 123 420 -10"
                />
              ))}
            </svg>
            <p className="eyebrow text-blush">Why donate blood?</p>
            <h2 className="display mt-4 text-4xl sm:text-6xl">
              Be there for <em>someone.</em>
            </h2>
            <p className="mt-4 max-w-md leading-relaxed">
              A willing donor can ease a family’s search when time matters. Make it easier for
              people in your community to find you.
            </p>
            <Link
              className={buttonVariants({ variant: "outline", size: "lg" }) + " mt-7"}
              href={destination}
            >
              {member ? "Go to dashboard" : "Register as a donor"}
              <ArrowUpRight />
            </Link>
          </section>
        </Container>
      </main>
      <footer className="border-t">
        <Container className="flex flex-wrap items-center justify-between gap-6 py-9">
          <Brand />
          <nav aria-label="Footer" className="flex flex-wrap gap-5 text-sm font-semibold">
            <a href="#requests">Donation requests</a>
            <a href="#about">About</a>
            <Link href={member ? "/dashboard" : "/login"}>{member ? "Dashboard" : "Login"}</Link>
          </nav>
        </Container>
      </footer>
    </>
  );
}

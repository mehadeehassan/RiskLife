import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  ClipboardCheck,
  Droplet,
  HeartHandshake,
  MapPin,
  Search,
  UserRoundPlus,
} from "lucide-react";
import { Brand } from "@/components/brand";
import { Container } from "@/components/container";
import { Navigation } from "@/components/home/navigation";
import { Featured } from "@/components/home/featured";
import { buttonVariants } from "@/components/ui/button";
import { bloodGroups } from "@/lib/blood-groups";
import { getIdentity } from "@/lib/server-session";

const steps = [
  {
    icon: UserRoundPlus,
    title: "Create a donor profile",
    text: "Add your blood group, district and upazila so your details are ready when someone needs help.",
  },
  {
    icon: Search,
    title: "Check local requests",
    text: "Compare the requested blood group, hospital and date with your location and availability.",
  },
  {
    icon: ClipboardCheck,
    title: "Confirm with the hospital",
    text: "Contact the hospital before travelling. Ask the blood bank about screening and what to bring.",
  },
];

export default async function Home({ searchParams }: PageProps<"/">) {
  if (process.env.NODE_ENV === "development" && (await searchParams).preview === "design") {
    const { DesignPreview } = await import("./design-preview");
    return <DesignPreview />;
  }
  const member = (await getIdentity()).state === "active";
  return (
    <>
      <Navigation member={member} />
      <main>
        <Container className="grid items-center gap-7 py-12 md:grid-cols-[1.15fr_1fr] md:py-16 lg:py-20">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-primary">
              <MapPin size={17} />
              Blood donation in Bangladesh
            </p>
            <h1 className="mt-5 text-6xl leading-[1.02] font-bold tracking-[-0.035em] lg:text-8xl">
              Give blood.
              <br />
              <span className="text-primary">Give life.</span>
            </h1>
            <p className="mt-6 max-w-md text-lg leading-relaxed text-muted-foreground">
              Someone nearby may need your blood group. Find a request in your community or join
              RiskLife as a donor.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row md:flex-col lg:flex-row">
              <a className={buttonVariants({ size: "lg" })} href="#requests">
                Find Donation Requests <ArrowRight />
              </a>
              <Link
                className={buttonVariants({ variant: "outline", size: "lg" })}
                href={member ? "/dashboard/profile" : "/register"}
              >
                {member ? "My profile" : "Become a Donor"}
              </Link>
            </div>
          </div>
          <Image
            src="/donor.svg"
            width={460}
            height={365}
            alt="A hand holding a blood drop with a heart inside"
            preload
            className="mx-auto w-full max-w-xs md:max-w-lg"
          />
        </Container>

        <section className="border-y bg-card" aria-labelledby="groups">
          <Container className="grid items-center gap-6 py-9 lg:grid-cols-[auto_1fr] lg:gap-12">
            <div>
              <h2 id="groups" className="text-2xl font-bold tracking-tight">
                Blood groups
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">Every group matters.</p>
            </div>
            <ul className="grid grid-cols-4 gap-3 sm:grid-cols-8">
              {bloodGroups.map((group) => (
                <li
                  key={group}
                  className="flex flex-col items-center gap-2 rounded-xl border border-primary/15 bg-background py-4 text-xl font-bold"
                >
                  <Droplet className="size-5 fill-primary text-primary" aria-hidden />
                  {group}
                </li>
              ))}
            </ul>
          </Container>
        </section>

        <Container>
          <section id="requests" className="py-16 lg:py-20">
            <h2 className="mb-7 text-3xl font-bold tracking-tight sm:text-4xl">
              Featured donation requests
            </h2>
            <Featured />
          </section>
          <section id="about" className="border-t py-16">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">How RiskLife works</h2>
            <div className="mt-9 grid gap-8 md:grid-cols-3">
              {steps.map(({ icon: Icon, title, text }) => (
                <article key={title}>
                  <Icon className="mb-5 size-8 text-primary" />
                  <h3 className="text-xl font-semibold">{title}</h3>
                  <p className="mt-2 leading-relaxed text-muted-foreground">{text}</p>
                </article>
              ))}
            </div>
          </section>
          <section className="mb-16 flex flex-wrap items-center justify-between gap-7 rounded-2xl bg-primary p-6 text-primary-foreground sm:p-12">
            <div className="max-w-xl">
              <HeartHandshake className="mb-4 size-9" />
              <h2 className="text-3xl font-bold tracking-tight">Why donate blood?</h2>
              <p className="mt-3 leading-relaxed">
                For a family arranging a transfusion, finding a willing donor nearby can make a
                difficult day easier. Keep your details current and let the blood bank decide if you
                can donate safely.
              </p>
            </div>
            <Link
              className={buttonVariants({ variant: "outline", size: "lg" })}
              href={member ? "/dashboard" : "/register"}
            >
              {member ? "Go to dashboard" : "Register as a donor"} <ArrowRight />
            </Link>
          </section>
        </Container>
      </main>
      <footer className="border-t bg-card">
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

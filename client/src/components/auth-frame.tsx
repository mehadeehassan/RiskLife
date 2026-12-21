import type { ReactNode } from "react";
import Link from "next/link";
import { DonationIllustration } from "@/components/donation-illustration";
import { RiskLifeIllustration } from "@/components/risklife-illustration";
import { Container } from "@/components/container";
import { Brand } from "@/components/brand";
import { HeartPulse } from "lucide-react";

export function AuthFrame({ login = false, children }: { login?: boolean; children: ReactNode }) {
  return (
    <>
      <header className="border-b">
        <Container className="flex min-h-18 items-center justify-between gap-3">
          <Brand />
          <p className="text-sm text-muted-foreground">
            <span className="hidden sm:inline">
              {login ? "New to RiskLife? " : "Already have an account? "}
            </span>
            <Link
              href={login ? "/register" : "/login"}
              prefetch={false}
              className="font-semibold text-primary hover:underline"
            >
              {login ? "Register" : "Log in"}
            </Link>
          </p>
        </Container>
      </header>
      <Container>
        <main className="mx-auto grid min-h-[calc(100svh-4.5rem)] max-w-2xl content-start items-center gap-6 py-6 sm:py-10 lg:max-w-none lg:content-center lg:grid-cols-[0.82fr_1.18fr] lg:gap-16">
          <section className="min-w-0">
            <div className="hidden lg:block">
              <p className="eyebrow">RiskLife · Bangladesh</p>
              <h1 className="display mt-5 text-6xl xl:text-7xl">
                {login ? "Good to see" : "A little time."}
                <br />
                <em className="text-primary">{login ? "you again." : "A lot of hope."}</em>
              </h1>
              <p className="mt-5 max-w-sm leading-relaxed text-muted-foreground">
                {login
                  ? "Pick up where you left off with your local donor community."
                  : "Help a family find a willing donor by sharing your blood group and location."}
              </p>
            </div>
            <figure className="mx-auto grid w-full max-w-md gap-3 rounded-3xl border bg-card p-3 shadow-card lg:mt-8">
              <div className="overflow-hidden rounded-[1.35rem] bg-gradient-to-br from-white via-blush/30 to-primary/10">
                {login ? (
                  <DonationIllustration
                    preload
                    sizes="(min-width: 1216px) 453px, (min-width: 1024px) 37vw, 288px"
                    className="max-w-none rounded-none shadow-none"
                  />
                ) : (
                  <RiskLifeIllustration variant="join" className="w-full" />
                )}
              </div>
              <figcaption className="flex items-start gap-3 px-3 pb-2 pt-1">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-blush/50 text-primary">
                  <HeartPulse size={20} aria-hidden="true" />
                </span>
                <span>
                  <span className="eyebrow">Every drop matters</span>
                  <span className="mt-1 block text-sm leading-relaxed text-muted-foreground">
                    {login
                      ? "Sign in to stay connected with your donor community."
                      : "One act of care can make a difference."}
                  </span>
                </span>
              </figcaption>
            </figure>
          </section>
          {children}
        </main>
      </Container>
    </>
  );
}

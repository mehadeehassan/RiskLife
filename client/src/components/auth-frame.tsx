import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { Container } from "@/components/container";
import { Brand } from "@/components/brand";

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
        <main className="mx-auto grid min-h-[calc(100svh-4.5rem)] max-w-2xl items-center gap-6 py-6 sm:py-10 lg:max-w-none lg:grid-cols-[0.82fr_1.18fr] lg:gap-16">
          <section className="hidden lg:block">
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
            <Image
              preload
              src="/community.webp"
              width={1200}
              height={1200}
              sizes="460px"
              alt=""
              className="mt-9 aspect-[1.35] w-full rounded-[9rem_2rem_9rem_2rem] object-cover object-top"
            />
          </section>
          {children}
        </main>
      </Container>
    </>
  );
}

import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { Container } from "@/components/container";
import { Brand } from "@/components/brand";

export function AuthFrame({ login = false, children }: { login?: boolean; children: ReactNode }) {
  return (
    <>
      <header className="border-b bg-card">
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
        <main className="mx-auto grid min-h-[calc(100svh-4.5rem)] max-w-2xl items-center gap-6 py-6 sm:py-10 lg:max-w-none lg:grid-cols-[0.82fr_1.18fr] lg:gap-12">
          <section className="hidden lg:block">
            <h1 className="text-6xl font-bold tracking-tight xl:text-7xl">
              Give blood.
              <br />
              <span className="text-primary">Give hope.</span>
            </h1>
            <p className="mt-5 max-w-sm text-lg leading-relaxed text-muted-foreground">
              {login
                ? "Thank you for being part of Bangladesh’s blood donor community."
                : "Join the RiskLife donor community and help people in Bangladesh find blood when they need it."}
            </p>
            <Image
              priority
              src="/donor.svg"
              width={460}
              height={365}
              alt=""
              className="mt-5 w-full"
            />
          </section>
          {children}
        </main>
      </Container>
    </>
  );
}

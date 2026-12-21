import Link from "next/link";
import Image from "next/image";
import { Container } from "@/components/container";
import { RegistrationForm } from "./registration-form";

export const metadata = { title: "Register as a donor" };

export default function RegisterPage() {
  return (
    <>
      <header className="border-b bg-card">
        <Container className="flex min-h-18 items-center justify-between gap-3">
          <Link href="/" className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Image src="/icon.svg" alt="" width={29} height={32} />
            <span>
              Risk<span className="text-primary">Life</span>
            </span>
          </Link>
          <p className="text-sm text-muted-foreground">
            <span className="hidden sm:inline">Already have an account? </span>
            <Link
              href="/login"
              prefetch={false}
              className="font-semibold text-primary hover:underline"
            >
              Log in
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
              Join the RiskLife donor community and help people in Bangladesh find blood when they
              need it.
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
          <RegistrationForm />
        </main>
      </Container>
    </>
  );
}

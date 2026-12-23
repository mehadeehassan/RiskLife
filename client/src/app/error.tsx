"use client";

import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-2xl items-center px-4 py-16">
      <section className="w-full rounded-3xl border bg-card p-6 text-center shadow-card sm:p-10">
        <p className="eyebrow">RiskLife is temporarily unavailable</p>
        <h1 className="display mt-4 text-4xl sm:text-5xl">Something went wrong.</h1>
        <p className="mx-auto mt-4 max-w-lg leading-relaxed text-muted-foreground">
          Your data has not been changed. Try loading this page again, or return to the home page.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Button onClick={reset}>Try again</Button>
          <Link className={buttonVariants({ variant: "outline" })} href="/">
            Back to home
          </Link>
        </div>
      </section>
    </main>
  );
}

"use client";

import { buttonVariants } from "@/components/ui/button";
import "./globals.css";

export default function GlobalError({ reset }: { reset: () => void }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">
        <main className="mx-auto flex min-h-screen max-w-2xl items-center px-4 py-16">
          <section className="w-full rounded-3xl border bg-card p-6 text-center shadow-card sm:p-10">
            <p className="eyebrow">RiskLife is temporarily unavailable</p>
            <h1 className="display mt-4 text-4xl sm:text-5xl">The application could not load.</h1>
            <p className="mx-auto mt-4 max-w-lg leading-relaxed text-muted-foreground">
              Try again. If the problem continues, reload the site or contact the operator.
            </p>
            <button className={buttonVariants({ className: "mt-7" })} onClick={reset}>
              Try again
            </button>
          </section>
        </main>
      </body>
    </html>
  );
}

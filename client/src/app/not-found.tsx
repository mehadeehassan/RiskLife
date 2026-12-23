import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-2xl items-center px-4 py-16">
      <section className="w-full rounded-3xl border bg-card p-6 text-center shadow-card sm:p-10">
        <p className="eyebrow">404 — Page not found</p>
        <h1 className="display mt-4 text-4xl sm:text-5xl">This page does not exist.</h1>
        <p className="mx-auto mt-4 max-w-lg leading-relaxed text-muted-foreground">
          Check the address or return to RiskLife&apos;s home page.
        </p>
        <Link className={buttonVariants({ className: "mt-7" })} href="/">
          Back to home
        </Link>
      </section>
    </main>
  );
}

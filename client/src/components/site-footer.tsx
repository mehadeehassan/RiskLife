import Link from "next/link";
import { Brand } from "@/components/brand";
import { Container } from "@/components/container";
import type { Actor } from "@/lib/identity";

export function SiteFooter({ user }: { user: Actor | null }) {
  return (
    <footer className="border-t bg-card">
      <Container className="grid gap-8 py-10 md:grid-cols-[1fr_auto] md:items-start">
        <div>
          <Brand />
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-muted-foreground">
            Connect with blood donors and request help for donation needs across Bangladesh.
          </p>
          <p className="mt-3 text-sm font-semibold">
            Contact: <a className="text-primary underline" href="tel:CONTACT_NUMBER_PLACEHOLDER">CONTACT_NUMBER_PLACEHOLDER</a>
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm font-semibold sm:grid-cols-3">
          <Link href="/">Home</Link>
          <Link href="/search">Find Donor</Link>
          <Link href="/donation-requests">Donation Requests</Link>
          <Link href="/funding">Funding</Link>
          <Link href="/#about">About</Link>
          <Link href="/#contact">Contact</Link>
          <Link href={user ? "/dashboard" : "/login"}>
            {user ? "Dashboard" : "Login"}
          </Link>
          {!user && <Link href="/register">Register</Link>}
        </nav>
        <nav aria-label="Social links" className="flex items-center gap-3 md:col-span-2">
          <a
            href="https://x.com/mehedi_ahnaf"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="RiskLife on X"
            className="grid size-10 place-items-center rounded-full border hover:bg-muted"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 fill-current">
              <path d="M18.244 2.25h3.308l-7.227 8.26L22.5 21.75h-6.657l-5.214-6.817-5.967 6.817H1.354l7.73-8.835L1.25 2.25h6.825l4.713 6.231 5.456-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117l11.966 15.644Z" />
            </svg>
          </a>
          {[
            ["Facebook", "https://www.facebook.com/mehediahnaf1"],
            ["LinkedIn", "https://www.linkedin.com/in/mehadeehassan"],
            ["Instagram", "https://www.instagram.com/mehediahnaf_1"],
          ].map(([label, href]) => (
            <a
              key={label}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`RiskLife on ${label}`}
              className="grid size-10 place-items-center rounded-full border text-xs font-bold hover:bg-muted"
            >
              {label === "LinkedIn" ? "in" : label[0]}
            </a>
          ))}
        </nav>
      </Container>
    </footer>
  );
}

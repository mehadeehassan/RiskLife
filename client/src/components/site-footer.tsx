import Link from "next/link";
import { Mail } from "lucide-react";
import { Brand } from "@/components/brand";
import { Container } from "@/components/container";
import type { Actor } from "@/lib/identity";

export function SiteFooter({ user }: { user: Actor | null }) {
  const publicEmail = "mehedi19999@gmail.com";
  return (
    <footer className="border-t border-border/70 bg-[linear-gradient(135deg,#401426,#281c22)] text-white">
      <Container className="py-10 lg:py-12">
        <div className="grid gap-10 md:grid-cols-[1fr_1.15fr] md:items-start">
          <div>
            <Brand />
            <p className="mt-4 max-w-md text-sm leading-7 text-white/70">
              Connect with blood donors and request help for donation needs across Bangladesh.
            </p>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm font-semibold sm:grid-cols-3">
            <Link className="hover:text-blush" href="/">Home</Link>
            <Link className="hover:text-blush" href="/search">Find Donor</Link>
            <Link className="hover:text-blush" href="/donation-requests">Donation Requests</Link>
            <Link className="hover:text-blush" href="/funding">Funding</Link>
            <Link className="hover:text-blush" href="/#about">About</Link>
            <Link className="hover:text-blush" href="/#contact">Contact</Link>
            <Link className="hover:text-blush" href={user ? "/dashboard" : "/login"}>
              {user ? "Dashboard" : "Login"}
            </Link>
            {!user && <Link className="hover:text-blush" href="/register">Register</Link>}
          </nav>
        </div>
        <div className="mt-9 flex flex-wrap items-center justify-between gap-5 border-t border-white/15 pt-6">
          <p className="text-xs text-white/55">© {new Date().getFullYear()} RiskLife</p>
          <nav aria-label="Social and contact links" className="flex items-center gap-2">
            <a
              href={`mailto:${publicEmail}`}
              aria-label={`Email RiskLife at ${publicEmail}`}
              className="grid size-10 place-items-center rounded-full border border-white/20 bg-white/5 transition-colors hover:border-blush/60 hover:bg-blush/10"
            >
              <Mail aria-hidden="true" className="size-4" />
            </a>
            <a
              href="https://x.com/mehedi_ahnaf"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="RiskLife on X"
              className="grid size-10 place-items-center rounded-full border border-white/20 bg-white/5 transition-colors hover:border-blush/60 hover:bg-blush/10"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 fill-current">
                <path d="M18.244 2.25h3.308l-7.227 8.26L22.5 21.75h-6.657l-5.214-6.817-5.967 6.817H1.354l7.73-8.835L1.25 2.25h6.825l4.713 6.231 5.456-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117l11.966 15.644Z" />
              </svg>
            </a>
            {[
              ["Facebook", "https://www.facebook.com/mehediahnaf1", "f"],
              ["LinkedIn", "https://www.linkedin.com/in/mehadeehassan", "in"],
              ["Instagram", "https://www.instagram.com/mehediahnaf_1", "instagram"],
            ].map(([label, href, icon]) => (
            <a
              key={label}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`RiskLife on ${label}`}
              className="grid size-10 place-items-center rounded-full border border-white/20 bg-white/5 transition-colors hover:border-blush/60 hover:bg-blush/10"
            >
              {icon === "instagram" ? (
                <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 fill-none stroke-current" strokeWidth="2">
                  <rect x="3" y="3" width="18" height="18" rx="5" />
                  <circle cx="12" cy="12" r="4" />
                  <circle cx="17.5" cy="6.5" r="1" className="fill-current stroke-none" />
                </svg>
              ) : icon === "in" ? (
                <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 fill-current">
                  <path d="M5.2 7.8H1.8V22h3.4V7.8ZM3.5 2A2 2 0 1 0 3.5 6a2 2 0 0 0 0-4ZM22 13.8c0-4.3-2.3-6.3-5.4-6.3-2.5 0-3.6 1.4-4.2 2.3V7.8H8.9V22h3.5v-7c0-1.9.4-3.7 2.7-3.7 2.3 0 2.3 2.1 2.3 3.8V22H22v-8.2Z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 fill-current">
                  <path d="M13.5 22v-8h2.7l.4-3.1h-3.1V8.7c0-.9.3-1.5 1.6-1.5H17V4.4c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.3H7.6V14h2.7v8h3.2Z" />
                </svg>
              )}
            </a>
            ))}
          </nav>
        </div>
      </Container>
    </footer>
  );
}

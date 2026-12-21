"use client";

import Link from "next/link";
import { Menu, X } from "lucide-react";
import { useState } from "react";
import { Brand } from "@/components/brand";
import { Container } from "@/components/container";
import { Logout } from "@/components/logout";
import { Button, buttonVariants } from "@/components/ui/button";

export function Navigation({ member }: { member: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <header
      className="border-b bg-background"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          document.getElementById("menu-toggle")?.focus();
        }
      }}
    >
      <Container className="flex min-h-20 flex-wrap items-center justify-between gap-4 py-4">
        <Brand />
        <Button
          id="menu-toggle"
          variant="outline"
          size="sm"
          className="lg:hidden"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-controls="main-nav"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? <X /> : <Menu />}
        </Button>
        <nav
          id="main-nav"
          aria-label="Main"
          className={`${open ? "flex" : "hidden"} w-full flex-col gap-4 text-sm font-semibold lg:flex lg:w-auto lg:flex-1 lg:flex-row lg:items-center`}
        >
          <div
            className="flex flex-col gap-1 lg:mx-auto lg:flex-row lg:gap-6 xl:gap-9"
            onClick={() => setOpen(false)}
          >
            <Link
              href="/"
              aria-current="page"
              className="py-3 text-primary underline decoration-2 underline-offset-8"
            >
              Home
            </Link>
            <a href="#requests" className="py-3 hover:text-primary">
              Requests
            </a>
            <Link href="/donation-requests" className="py-3 hover:text-primary">
              Donation requests
            </Link>
            <a href="#groups" className="py-3 hover:text-primary">
              Blood groups
            </a>
            <a href="#about" className="py-3 hover:text-primary">
              How it works
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {member ? (
              <>
                <Link className={buttonVariants()} href="/dashboard">
                  Dashboard
                </Link>
                <Logout />
              </>
            ) : (
              <>
                <Link className={buttonVariants({ variant: "ghost" })} href="/login">
                  Login
                </Link>
                <Link className={buttonVariants()} href="/register">
                  Register
                </Link>
              </>
            )}
          </div>
        </nav>
      </Container>
    </header>
  );
}

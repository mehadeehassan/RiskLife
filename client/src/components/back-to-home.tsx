"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { MouseEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

export function BackToHome({ contained = false }: { contained?: boolean }) {
  const router = useRouter();

  function navigateBack(event: MouseEvent<HTMLAnchorElement>) {
    const previous = document.referrer ? new URL(document.referrer) : undefined;
    const hasPreviousPage = window.history.length > 1;
    const sameOriginReferrer = hasPreviousPage && previous?.origin === window.location.origin;
    const nextAppHistory =
      !previous && window.history.length > 2 && window.history.state?.__NA === true;
    if (!sameOriginReferrer && !nextAppHistory) return;
    event.preventDefault();
    router.back();
  }

  const link = (
    <Link
      href="/"
      onClick={navigateBack}
      className={buttonVariants({
        variant: contained ? "ghost" : "outline",
        size: contained ? "sm" : "md",
      })}
    >
      <ArrowLeft aria-hidden="true" />
      Back to Home
    </Link>
  );

  return contained ? (
    <div
      data-back-to-home-container=""
      className="mb-5 inline-flex w-fit rounded-2xl border border-primary/10 bg-card/80 p-1.5 shadow-sm"
    >
      {link}
    </div>
  ) : (
    <div className="mb-6">{link}</div>
  );
}

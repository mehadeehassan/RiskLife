"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { MouseEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function BackToHome() {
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

  return (
    <Link
      href="/"
      onClick={navigateBack}
      className={cn(buttonVariants({ variant: "outline" }), "mb-6")}
    >
      <ArrowLeft aria-hidden="true" />
      Back to Home
    </Link>
  );
}

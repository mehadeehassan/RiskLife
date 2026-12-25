"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Avatar } from "@/components/avatar";
import { HeartHandshake, LayoutDashboard, Menu, Plus, ClipboardList, UsersRound, UserRound, X, FilePenLine } from "lucide-react";
import { Brand } from "@/components/brand";
import { Logout } from "@/components/logout";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { Actor } from "@/lib/identity";
import { getCurrentUser } from "@/lib/api";

const navigation = [
  {
    icon: LayoutDashboard,
    title: "Dashboard",
    href: "/dashboard",
    roles: ["donor", "volunteer", "admin"],
  },
  {
    title: "Profile",
    href: "/dashboard/profile",
    icon: UserRound,
    roles: ["donor", "volunteer", "admin"],
  },
  {
    title: "Funding",
    href: "/funding",
    icon: HeartHandshake,
    roles: ["donor", "volunteer", "admin"],
  },
  {
    title: "Create request",
    href: "/dashboard/create-donation-request",
    icon: Plus,
    roles: ["donor", "admin"],
  },
  {
    title: "My requests",
    href: "/dashboard/my-donation-requests",
    icon: ClipboardList,
    roles: ["donor"],
  },
  {
    title: "Request management",
    href: "/dashboard/all-blood-donation-request",
    icon: UsersRound,
    roles: ["admin", "volunteer"],
  },
  {
    title: "All users",
    href: "/dashboard/all-users",
    icon: UsersRound,
    roles: ["admin"],
  },
  {
    title: "Homepage content",
    href: "/dashboard/content",
    icon: FilePenLine,
    roles: ["admin"],
  },
];

export function DashboardShell({ user, children }: { user: Actor; children: ReactNode }) {
  const drawer = useRef<HTMLDialogElement>(null);
  const path = usePathname();
  const router = useRouter();

  useEffect(() => {
    const channel = "BroadcastChannel" in window ? new BroadcastChannel("risklife-session") : null;
    if (channel)
      channel.onmessage = (event) => {
        if (event.data === "logout") window.location.replace("/login?reason=logout");
      };
    let disposed = false;
    async function check() {
      if (document.hidden) return;
      const identity = await getCurrentUser();
      if (disposed) return;
      // Re-enter the server guard for changes, including switching accounts in another tab.
      if (
        identity.state !== "active" ||
        identity.user.id !== user.id ||
        identity.user.role !== user.role
      )
        window.location.reload();
      else if (identity.user.name !== user.name || identity.user.image !== user.image)
        router.refresh();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    const timer = setInterval(check, 60000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", restore);
    return () => {
      disposed = true;
      channel?.close();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", restore);
    };
  }, [user.id, user.role, user.name, user.image, router]);

  const sidebar = (
    <div className="flex min-h-dvh flex-col gap-8 bg-wine p-5 text-white [&_a:focus-visible]:outline-blush [&_button:focus-visible]:outline-blush">
      <div className="flex min-h-10 items-center justify-between">
        <div className="[&_span]:text-white">
          <Brand />
        </div>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Close navigation"
          className="text-white hover:bg-white/15 lg:hidden"
          onClick={() => drawer.current?.close()}
        >
          <X />
        </Button>
      </div>
      <nav aria-label="Dashboard" className="space-y-2">
        <p className="eyebrow mb-4 px-4 text-blush">My account</p>
        {navigation
          .filter((item) => item.roles.includes(user.role))
          .map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.href === path ? "page" : undefined}
              onClick={() => drawer.current?.close()}
              className="flex items-center gap-3 rounded-full px-4 py-3 text-sm font-semibold transition-colors hover:bg-white/10 aria-[current=page]:bg-blush aria-[current=page]:text-wine"
            >
              <item.icon size={18} />
              {item.title}
            </Link>
          ))}
      </nav>
      <div className="mt-auto space-y-5 border-t border-white/20 pt-5 [&_[role=alert]]:text-blush">
        <div className="flex items-center gap-3">
          <Avatar user={user} className="bg-blush text-wine" />
          <div className="min-w-0 break-words">
            <p className="font-semibold">{user.name}</p>
            <p className="text-sm text-blush">{user.email}</p>
          </div>
        </div>
        <Logout />
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <aside className="hidden bg-wine lg:block">
        <div className="sticky top-0">{sidebar}</div>
      </aside>
      <dialog
        aria-label="Dashboard navigation"
        ref={drawer}
        className="fixed inset-y-0 left-0 m-0 max-h-dvh w-72 max-w-[92vw] text-foreground backdrop:bg-foreground/40"
      >
        {sidebar}
      </dialog>
      <div className="min-w-0">
        <header className="flex min-h-20 items-center gap-3 border-b bg-background px-4 sm:px-8">
          <Button
            variant="outline"
            size="sm"
            className="lg:hidden"
            aria-label="Open navigation"
            aria-haspopup="dialog"
            onClick={() => drawer.current?.showModal()}
          >
            <Menu />
          </Button>
          <h1 className="display text-2xl sm:text-4xl">
            {navigation.find((item) => item.href === path)?.title ?? "Dashboard"}
          </h1>
          <Badge className="ml-auto bg-blush/70 text-wine capitalize">{user.role}</Badge>
        </header>
        <main className="mx-auto max-w-6xl p-4 sm:p-8 xl:p-12">{children}</main>
      </div>
    </div>
  );
}

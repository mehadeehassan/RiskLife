'use client';

import { Avatar } from '@/components/avatar';
import { Brand } from '@/components/brand';
import { Container } from '@/components/container';
import { Logout } from '@/components/logout';
import { Button, buttonVariants } from '@/components/ui/button';
import type { Actor } from '@/lib/identity';
import { ChevronDown, Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';

export function Navigation({ user }: { user: Actor | null }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const links = [
    { label: 'Home', href: '/', active: pathname === '/' },
    {
      label: 'Find Donor',
      href: '/search',
      active: pathname === '/search',
    },
    {
      label: 'Donation Requests',
      href: '/donation-requests',
      active: pathname === '/donation-requests',
    },
    {
      label: 'Funding',
      href: '/funding',
      active: pathname === '/funding',
      membersOnly: true,
    },
    {
      label: 'Create Request',
      href: '/dashboard/create-donation-request',
      active: pathname === '/dashboard/create-donation-request',
      allowedRoles: ['donor', 'admin'],
    },
  ].filter((link) =>
    ('membersOnly' in link ? !!user : true) &&
    ('allowedRoles' in link
      ? !!user &&
        (link.allowedRoles as readonly string[] | undefined)?.includes(user.role)
      : true)
  );
  return (
    <header
      className="border-b bg-background"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false);
          document.getElementById('menu-toggle')?.focus();
        }
        if (event.key === 'Escape')
          document.querySelectorAll<HTMLDetailsElement>('header details[open]').forEach((menu) => {
            menu.open = false;
          });
      }}
    >
      <Container className="flex min-h-20 flex-wrap items-center justify-between gap-4 py-4">
        <Brand />
        <Button
          id="menu-toggle"
          variant="outline"
          size="sm"
          className="lg:hidden"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-controls="main-nav"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? <X /> : <Menu />}
        </Button>
        <nav
          id="main-nav"
          aria-label="Main"
          className={`${open ? 'flex' : 'hidden'} w-full flex-col gap-4 text-sm font-semibold lg:flex lg:w-auto lg:flex-1 lg:flex-row lg:items-center`}
        >
          <div
            data-testid="primary-navigation"
            className="flex flex-col gap-1 lg:mx-auto lg:flex-row lg:gap-6 xl:gap-9"
          >
            {links.map(({ label, href, active }) => (
              <Link
                key={label}
                href={href}
                aria-current={active ? 'page' : undefined}
                onClick={() => setOpen(false)}
                className="py-3 transition-colors hover:text-primary aria-[current=page]:text-primary aria-[current=page]:underline aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8"
              >
                {label}
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {user ? (
              <details className="group relative">
                <summary
                  aria-label={`Open account menu for ${user.name}`}
                  className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-full border border-border p-1.5 pr-3 outline-offset-2 transition-colors hover:bg-muted focus-visible:outline-2 [&::-webkit-details-marker]:hidden"
                >
                  <Avatar user={user} className="size-9" />
                  <span className="hidden max-w-36 truncate text-sm sm:inline">{user.name}</span>
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <div className="absolute right-0 z-30 mt-2 w-64 rounded-2xl border bg-card p-3 text-foreground shadow-floating">
                  <div className="border-b px-2 pb-3">
                    <p className="truncate font-semibold">{user.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                    <p className="mt-1 text-xs capitalize text-muted-foreground">{user.role}</p>
                  </div>
                  <Link
                    className="mt-2 flex min-h-11 items-center rounded-xl px-3 text-sm hover:bg-muted focus-visible:outline-2"
                    href="/dashboard"
                    onClick={() => setOpen(false)}
                  >
                    Dashboard
                  </Link>
                  <Link
                    className="flex min-h-11 items-center rounded-xl px-3 text-sm hover:bg-muted focus-visible:outline-2"
                    href="/dashboard/profile"
                    onClick={() => setOpen(false)}
                  >
                    Profile
                  </Link>
                  <Link
                    className="flex min-h-11 items-center rounded-xl px-3 text-sm hover:bg-muted focus-visible:outline-2"
                    href="/funding"
                    onClick={() => setOpen(false)}
                  >
                    Funding
                  </Link>
                  <div className="mt-2 border-t pt-3">
                    <Logout />
                  </div>
                </div>
              </details>
            ) : (
              <>
                <Link
                  className={buttonVariants({ variant: 'ghost' })}
                  href="/login"
                  onClick={() => setOpen(false)}
                >
                  Login
                </Link>
                <Link className={buttonVariants()} href="/register" onClick={() => setOpen(false)}>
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

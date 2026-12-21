"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import { donationRequestStatusLabel, type DonationRequest } from "@/lib/donation-requests";

export function RecentDonationRequests() {
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setItems(undefined);
      try {
        const session = await authClient.token();
        if (!session.data?.token) throw new Error();
        const response = await fetch(apiBase + "/donation-requests/my?page=1&pageSize=3", {
          headers: { Authorization: "Bearer " + session.data.token },
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error();
        const body = await response.json();
        if (!Array.isArray(body.items)) throw new Error();
        if (!controller.signal.aborted) setItems(body.items);
      } catch {
        if (!controller.signal.aborted) setItems(null);
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);
  return (
    <section className="mt-10">
      <div className="mb-5 flex items-end justify-between gap-4">
        <h2 className="display text-3xl">Recent requests</h2>
        <Link className="text-sm font-semibold text-primary underline underline-offset-4" href="/dashboard/my-donation-requests">View all</Link>
      </div>
      {items === undefined && <Card role="status">Loading recent requests…</Card>}
      {items === null && <Card role="alert" className="flex items-center justify-between">Couldn’t load recent requests.<Button variant="outline" onClick={() => setAttempt(attempt + 1)}>Retry</Button></Card>}
      {items?.length === 0 && <Card role="status"><p className="font-semibold">No donation requests yet</p><p className="mt-2 text-sm text-muted-foreground">Create one when someone needs blood.</p></Card>}
      {items && items.length > 0 && (
        <div className="grid gap-4 md:grid-cols-3">
          {items.slice(0, 3).map((item) => (
            <Card key={item.id}>
              <div className="flex items-start justify-between gap-3">
                <p className="font-display text-4xl text-primary">{item.bloodGroup}</p>
                <Badge>{donationRequestStatusLabel(item.status)}</Badge>
              </div>
              <p className="mt-3 font-semibold">{item.recipientName}</p>
              <Link className="mt-4 inline-flex min-h-11 items-center text-sm font-semibold text-primary underline" href={`/donation-requests/${item.id}`}>View details</Link>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}

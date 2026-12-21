"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { DonationRequestSummary } from "@/components/donation-request-summary";
import { RequestRowsSkeleton } from "@/components/loading-skeletons";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import type { Actor } from "@/lib/identity";
import type { DonationRequest } from "@/lib/donation-requests";
import { useMasterData } from "@/lib/master-data";

export function RecentDonationRequests({ role }: { role: Actor["role"] }) {
  const { data: choices, notice } = useMasterData();
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setItems(undefined);
      try {
        const session = await authClient.token();
        if (!session.data?.token) throw new Error();
        const path =
          role === "donor"
            ? "/donation-requests/my?page=1&pageSize=3"
            : "/donation-requests/management?page=1&pageSize=3";
        const response = await fetch(apiBase + path, {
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
  }, [attempt, role]);
  return (
    <section className="mt-10">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">{role === "donor" ? "Your activity" : "Community activity"}</p>
          <h2 className="display mt-2 text-3xl">Recent requests</h2>
        </div>
        <Link
          className={buttonVariants({ variant: "outline", size: "sm" })}
          href={
            role === "donor"
              ? "/dashboard/my-donation-requests"
              : "/dashboard/all-blood-donation-request"
          }
        >
          View all
        </Link>
      </div>
      {notice}
      {items === undefined && <RequestRowsSkeleton count={3} />}
      {items === null && (
        <Card role="alert" className="flex flex-wrap items-center justify-between gap-4">
          Couldn’t load recent requests.
          <Button variant="outline" onClick={() => setAttempt((current) => current + 1)}>
            Retry
          </Button>
        </Card>
      )}
      {items?.length === 0 && (
        <Card role="status">
          <p className="font-semibold">No donation requests yet</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {role === "donor"
              ? "Create a request when someone needs blood."
              : "Requests from the community will appear here."}
          </p>
        </Card>
      )}
      {items && items.length > 0 && (
        <div className="grid gap-4">
          {items.slice(0, 3).map((item) => (
            <DonationRequestSummary
              key={item.id}
              item={item}
              choices={choices}
              actions={
                <Link
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  href={`/donation-requests/${item.id}`}
                  aria-label={`View ${item.recipientName}'s request`}
                >
                  View details
                </Link>
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}

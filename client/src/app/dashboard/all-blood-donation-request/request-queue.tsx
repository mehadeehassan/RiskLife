"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { NativeSelect } from "@/components/ui/fields";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import type { DonationRequest } from "@/lib/donation-requests";

export function StaffRequestQueue() {
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [status, setStatus] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [working, setWorking] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setItems(undefined);
      try {
        const session = await authClient.token();
        if (!session.data?.token) throw new Error();
        const params = new URLSearchParams({ page: "1", pageSize: "50" });
        if (status) params.set("status", status);
        const response = await fetch(apiBase + "/donation-requests/management?" + params, {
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
  }, [status, attempt]);

  async function resolve(item: DonationRequest, nextStatus: "done" | "canceled") {
    setWorking(item.id);
    try {
      const session = await authClient.token();
      if (!session.data?.token) throw new Error();
      const response = await fetch(apiBase + "/donation-requests/" + item.id + "/status", {
        method: "PATCH",
        headers: { Authorization: "Bearer " + session.data.token, "Content-Type": "application/json", "If-Match": String(item.version) },
        cache: "no-store",
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!response.ok) throw new Error();
      setAttempt(attempt + 1);
    } catch {
      setItems(null);
    } finally {
      setWorking("");
    }
  }

  return (
    <div className="mt-6">
      <label className="grid max-w-xs gap-1.5 text-sm font-semibold">
        Status
        <NativeSelect value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>
          <option value="pending">Pending</option>
          <option value="inprogress">In progress</option>
          <option value="done">Done</option>
          <option value="canceled">Canceled</option>
        </NativeSelect>
      </label>
      <div className="mt-5 grid gap-4">
        {items === undefined && <Card role="status">Loading request queue…</Card>}
        {items === null && <Card role="alert" className="flex items-center justify-between">Couldn’t load requests.<Button variant="outline" onClick={() => setAttempt(attempt + 1)}>Retry</Button></Card>}
        {items?.length === 0 && <Card role="status">No requests match this filter.</Card>}
        {items?.map((item) => (
          <Card key={item.id} className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="font-display text-3xl text-primary">{item.bloodGroup}</p>
              <p className="mt-1 font-semibold">{item.recipientName}</p>
              <p className="mt-1 text-sm text-muted-foreground">{item.hospital}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge>{item.status}</Badge>
              {item.status === "inprogress" && (
                <>
                  <Button size="sm" variant="outline" disabled={working === item.id} onClick={() => resolve(item, "done")}>Mark done</Button>
                  <Button size="sm" variant="destructive" disabled={working === item.id} onClick={() => resolve(item, "canceled")}>Cancel</Button>
                </>
              )}
              <Link className="text-sm font-semibold text-primary underline" href={`/donation-requests/${item.id}`}>View</Link>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

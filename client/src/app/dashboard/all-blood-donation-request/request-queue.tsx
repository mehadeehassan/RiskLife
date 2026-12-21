"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { NativeSelect } from "@/components/ui/fields";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import { donationRequestStatusLabel, type DonationRequest } from "@/lib/donation-requests";

export function StaffRequestQueue({ role }: { role: "admin" | "volunteer" }) {
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [status, setStatus] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [working, setWorking] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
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
    if (
      nextStatus === "canceled" &&
      !window.confirm(
        "Cancel this donation request? It will remain in the database and its owner's history. It will not be permanently deleted.",
      )
    )
      return;
    setWorking(item.id);
    setActionError("");
    setNotice("");
    try {
      const session = await authClient.token();
      if (!session.data?.token) throw new Error();
      const response = await fetch(apiBase + "/donation-requests/" + item.id + "/status", {
        method: "PATCH",
        headers: { Authorization: "Bearer " + session.data.token, "Content-Type": "application/json", "If-Match": String(item.version) },
        cache: "no-store",
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!response.ok)
        throw new Error(
          response.status === 409
            ? "The request changed. Refresh the queue and try again."
            : "Couldn’t update the request.",
        );
      setNotice(nextStatus === "canceled" ? "Request canceled." : "Request marked done.");
      setAttempt(attempt + 1);
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "Couldn’t update the request.");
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
      {actionError && <p role="alert" className="mt-4 text-sm font-medium text-destructive">{actionError}</p>}
      {notice && <p role="status" className="mt-4 text-sm font-medium">{notice}</p>}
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
              <Badge>{donationRequestStatusLabel(item.status)}</Badge>
              {role === "admin" && item.status === "pending" && (
                <Button size="sm" variant="destructive" disabled={working === item.id} onClick={() => resolve(item, "canceled")}>
                  {working === item.id ? "Processing…" : "Cancel request"}
                </Button>
              )}
              {item.status === "inprogress" && (
                <>
                  <Button size="sm" variant="outline" disabled={working === item.id} onClick={() => resolve(item, "done")}>Mark done</Button>
                  <Button size="sm" variant="destructive" disabled={working === item.id} onClick={() => resolve(item, "canceled")}>
                    {working === item.id ? "Processing…" : "Cancel request"}
                  </Button>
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

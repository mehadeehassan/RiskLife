"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { RequestRowsSkeleton } from "@/components/loading-skeletons";
import { apiBase } from "@/lib/identity";
import type { DonationRequest } from "@/lib/donation-requests";
import { useMasterData } from "@/lib/master-data";
import { RequestTable } from "@/components/request-table";
import { DeleteRequestDialog } from "@/components/delete-request-dialog";
import { getAuthToken } from "@/lib/auth-client";
import { toast } from "@/lib/toast-store";

export function RecentDonationRequests({ role }: { role: "admin" | "volunteer" }) {
  const { data: choices, notice } = useMasterData();
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [attempt, setAttempt] = useState(0);
  const [deleting, setDeleting] = useState<DonationRequest | null>(null);
  const [working, setWorking] = useState("");
  async function deleteRequest() {
    if (!deleting || working) return;
    setWorking(deleting.id);
    try {
      const session = await getAuthToken();
      if (!session.data?.token) throw new Error("Please log in again.");
      const response = await fetch(apiBase + "/donation-requests/" + deleting.id, {
        method: "DELETE",
        headers: { Authorization: "Bearer " + session.data.token, "If-Match": String(deleting.version) },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(response.status === 409 ? "The request changed." : "Couldn’t delete the request.");
      setDeleting(null);
      setAttempt((current) => current + 1);
      toast.success("Request deleted.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn’t delete the request.");
    } finally {
      setWorking("");
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setItems(undefined);
      try {
        const session = await getAuthToken();
        if (!session.data?.token) throw new Error();
        const path = "/donation-requests/management?page=1&pageSize=3";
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
  }, [attempt]);
  return (
    <section className="mt-10">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Community activity</p>
          <h2 className="display mt-2 text-3xl">Recent requests</h2>
        </div>
        <Link
          className={buttonVariants({ variant: "outline", size: "sm" })}
          href="/dashboard/all-blood-donation-request"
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
            Requests from the community will appear here.
          </p>
        </Card>
      )}
      {items && items.length > 0 && (
        <RequestTable
          items={items.slice(0, 3)}
          choices={choices ?? null}
          role={role}
          working={working}
          onDelete={role === "admin" ? (item) => setDeleting(item) : undefined}
        />
      )}
      <DeleteRequestDialog
        open={!!deleting}
        recipientName={deleting?.recipientName ?? ""}
        busy={!!working}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void deleteRequest()}
      />
    </section>
  );
}

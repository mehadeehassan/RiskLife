"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, Eye, Pencil, XCircle } from "lucide-react";
import { DonationRequestSummary } from "@/components/donation-request-summary";
import { RequestRowsSkeleton } from "@/components/loading-skeletons";
import { RequestAmbientGlow } from "@/components/request-ambient-glow";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiBase } from "@/lib/identity";
import { authClient } from "@/lib/auth-client";
import { useMasterData } from "@/lib/master-data";
import type { DonationRequest } from "@/lib/donation-requests";
import { cn } from "@/lib/utils";

const filters = [
  { label: "All", value: "" },
  { label: "Pending", value: "pending" },
  { label: "In progress", value: "inprogress" },
  { label: "Completed", value: "done" },
  { label: "Canceled", value: "canceled" },
] as const;

export function MyDonationRequests({ recent = false, onChange }: {
  recent?: boolean;
  onChange?: () => void;
}) {
  const query = useSearchParams();
  const assigned = !recent && query.get("scope") === "assigned";
  const status = recent ? "" : filters.find((f) => f.value === query.get("status"))?.value ?? "";
  const requestedPage = Number(query.get("page"));
  const page = !recent && Number.isInteger(requestedPage) && requestedPage > 0 && requestedPage <= 10000
    ? requestedPage : 1;
  const pageSize = recent ? 3 : 5;

  const { data: choices, notice: masterDataNotice } = useMasterData();
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [total, setTotal] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [working, setWorking] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  function select(scope: boolean, filter: string, number = 1) {
    const params = new URLSearchParams();
    if (scope) params.set("scope", "assigned");
    if (filter) params.set("status", filter);
    if (number > 1) params.set("page", String(number));
    window.history.replaceState(null, "", location.pathname + (params.size ? "?" + params : ""));
    setNotice("");
    setActionError("");
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setItems(undefined);
      try {
        const session = await authClient.token();
        if (!session.data?.token) throw new Error();
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(pageSize),
        });
        if (assigned) params.set("scope", "assigned");
        if (status) params.set("status", status);
        const response = await fetch(apiBase + "/donation-requests/my?" + params, {
          headers: { Authorization: "Bearer " + session.data.token },
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error();
        const body = await response.json();
        if (!Array.isArray(body.items) || !Number.isSafeInteger(body.total)) throw new Error();
        if (!controller.signal.aborted) {
          setItems(body.items);
          setTotal(body.total);
        }
      } catch {
        if (!controller.signal.aborted) setItems(null);
      }
    }
    void load();
    return () => controller.abort();
  }, [assigned, status, page, pageSize, attempt]);

  async function resolve(item: DonationRequest, next: "done" | "canceled") {
    if (
      working ||
      !window.confirm(
        next === "done" ? "Mark this donation completed?" :
          "Cancel this donation request? It will remain in your history and cannot be reopened.",
      )
    )
      return;
    setWorking(item.id);
    setActionError("");
    setNotice("");
    try {
      const session = await authClient.token();
      if (!session.data?.token) throw new Error("Please log in again.");
      const response = await fetch(apiBase + "/donation-requests/" + item.id + "/status", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer " + session.data.token,
          "Content-Type": "application/json",
          "If-Match": String(item.version),
        },
        cache: "no-store",
        body: JSON.stringify({ status: next }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok)
        throw new Error(
          response.status === 409
            ? "The request changed. Refresh the list and try again."
            : "Couldn’t update the request.",
        );
      if (status && items?.length === 1 && page > 1) select(assigned, status, page - 1);
      else setAttempt((current) => current + 1);
      setNotice(next === "done" ? "Donation completed." : "Request canceled. It remains in your history.");
      onChange?.();
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "Couldn’t update the request.");
    } finally {
      setWorking("");
    }
  }

  if (recent && items?.length === 0) return null;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="mt-7">
      {recent ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="display text-3xl">Recent requests you created</h3>
          <Link className={buttonVariants({ variant: "outline", size: "sm" })}
            href="/dashboard/my-donation-requests">View all</Link>
        </div>
      ) : (
        <section className="relative isolate overflow-hidden rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card to-blush/20 p-4 shadow-card sm:p-6">
          <RequestAmbientGlow />
          <p className="eyebrow">Your donation activity</p>
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Request history">
            {[false, true].map((value) => (
              <Button key={String(value)} variant={assigned === value ? "primary" : "outline"}
                aria-pressed={assigned === value}
                onClick={() => select(value, "")}>
                {value ? "Assigned to me" : "Requested by me"}
              </Button>
            ))}
          </div>
          <div className="mt-6 border-t border-border/70 pt-5">
            <h3 className="display text-2xl">
              {assigned ? "Donations assigned to me" : "Requests created by me"}
            </h3>
            <div
              role="group"
              aria-label="Filter requests by status"
              className="mt-3 flex flex-wrap gap-2 pb-2"
            >
              {filters.map((filter) => (
                <Button
                  key={filter.value}
                  size="sm"
                  variant={status === filter.value ? "primary" : "outline"}
                  aria-pressed={status === filter.value}
                  onClick={() => select(assigned, filter.value)}
                >
                  {filter.label}
                </Button>
              ))}
            </div>
          </div>
        </section>
      )}
      {masterDataNotice}
      {actionError && <p role="alert" className="mt-4 text-sm font-medium text-destructive">{actionError}</p>}
      {notice && <p role="status" className="mt-4 text-sm font-medium text-success">{notice}</p>}
      <div id="request-list" className="mt-5 grid gap-4">
        {items === undefined && <RequestRowsSkeleton />}
        {items === null && (
          <Card role="alert" className="flex flex-wrap items-center justify-between gap-4">
            Couldn’t load requests.
            <Button variant="outline" onClick={() => setAttempt((current) => current + 1)}>
              Retry
            </Button>
          </Card>
        )}
        {items?.length === 0 && (
          <Card role="status">
            {page > 1 && <Button variant="outline" onClick={() => select(assigned, status)}>First page</Button>}
            <h3 className="font-semibold">
              {status ? `No ${filters.find((filter) => filter.value === status)?.label.toLowerCase()} requests` : "No donation requests"}
            </h3>
            <p className="mt-2 text-sm text-muted-foreground">
              {status ? "Choose another status to see more of your history." : assigned ? "Confirmed donations will appear here." : "Create a request when someone needs blood."}
            </p>
            {!status && !assigned && (
              <Link
                className={cn(buttonVariants(), "mt-4")}
                href="/dashboard/create-donation-request"
              >
                Create a request
              </Link>
            )}
          </Card>
        )}
        {items?.map((item) => (
          <DonationRequestSummary
            key={item.id}
            item={item}
            choices={choices}
            history={assigned ? "Assigned" : "Created"}
            actions={!assigned && item.status === "canceled" ? undefined : (
              <>
                <Link
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  href={`/donation-requests/${item.id}`}
                  aria-label={`View ${item.recipientName}'s request`}
                >
                  <Eye aria-hidden="true" />
                  {item.status === "inprogress" ? (assigned ? "Requester contact" : "Donor contact") : "View"}
                </Link>
                {item.status === "inprogress" && (
                  <>
                    <Button size="sm" disabled={!!working} onClick={() => resolve(item, "done")}>
                      Mark completed
                    </Button>
                    <Button size="sm" variant="destructive" disabled={!!working}
                      onClick={() => resolve(item, "canceled")}>Cancel</Button>
                  </>
                )}
                {!assigned && item.status === "pending" && (
                  <>
                    <Link
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                      href={`/dashboard/requests/${item.id}/edit`}
                    >
                      <Pencil aria-hidden="true" />
                      Edit
                    </Link>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={!!working}
                      aria-label={`Cancel ${item.recipientName}'s request`}
                      onClick={() => void resolve(item, "canceled")}
                    >
                      <XCircle aria-hidden="true" />
                      {working === item.id ? "Canceling…" : "Cancel"}
                    </Button>
                  </>
                )}
              </>
            )}
          />
        ))}
      </div>
      {!recent && items && total > 0 && (
        <nav
          aria-label="My requests pagination"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4"
        >
          <p role="status" className="text-sm text-muted-foreground">
            Page {page} of {pageCount} · {total} requests
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => select(assigned, status, page - 1)}
            >
              <ArrowLeft aria-hidden="true" />
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= pageCount}
              onClick={() => select(assigned, status, page + 1)}
            >
              Next
              <ArrowRight aria-hidden="true" />
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
}

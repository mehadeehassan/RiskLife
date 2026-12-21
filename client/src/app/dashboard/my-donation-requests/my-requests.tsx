"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Eye, Pencil, XCircle } from "lucide-react";
import { DonationRequestSummary } from "@/components/donation-request-summary";
import { RequestRowsSkeleton } from "@/components/loading-skeletons";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiBase } from "@/lib/identity";
import { authClient } from "@/lib/auth-client";
import { useMasterData } from "@/lib/master-data";
import type { DonationRequest } from "@/lib/donation-requests";
import { cn } from "@/lib/utils";

const pageSize = 10;
const filters = [
  { label: "All", value: "" },
  { label: "Pending", value: "pending" },
  { label: "In progress", value: "inprogress" },
  { label: "Done", value: "done" },
  { label: "Canceled", value: "canceled" },
] as const;

export function MyDonationRequests() {
  const { data: choices, notice: masterDataNotice } = useMasterData();
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [assigned, setAssigned] = useState(false);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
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
  }, [assigned, status, page, attempt]);

  async function cancel(item: DonationRequest) {
    if (
      working ||
      !window.confirm(
        "Cancel this pending donation request? It will remain in your history and cannot be reopened.",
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
        body: JSON.stringify({ status: "canceled" }),
      });
      if (!response.ok)
        throw new Error(
          response.status === 409
            ? "The request changed. Refresh the list and try again."
            : "Couldn’t cancel the request.",
        );
      setNotice("Request canceled. It remains in your history.");
      if (items?.length === 1 && page > 1) setPage(page - 1);
      else setAttempt((current) => current + 1);
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "Couldn’t cancel the request.");
    } finally {
      setWorking("");
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="mt-7">
      <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Request history">
        {[false, true].map((value) => (
          <Button key={String(value)} variant={assigned === value ? "primary" : "outline"}
            aria-pressed={assigned === value}
            onClick={() => {
              setAssigned(value);
              setPage(1);
              setStatus("");
              setActionError("");
              setNotice("");
            }}>
            {value ? "Assigned to me" : "Requested by me"}
          </Button>
        ))}
      </div>
      <div>
        <h3 className="text-sm font-semibold">Filter by status</h3>
        <div
          role="group"
          aria-label="Filter requests by status"
          className="mt-3 flex gap-2 overflow-x-auto pb-2"
        >
          {filters.filter((filter) => !assigned || filter.value !== "pending").map((filter) => (
            <Button
              key={filter.value}
              size="sm"
              variant={status === filter.value ? "primary" : "outline"}
              aria-pressed={status === filter.value}
              onClick={() => {
                setStatus(filter.value);
                setPage(1);
                setActionError("");
                setNotice("");
              }}
            >
              {filter.label}
            </Button>
          ))}
        </div>
      </div>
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
            actions={item.status === "canceled" ? undefined : (
              <>
                <Link
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  href={`/donation-requests/${item.id}`}
                  aria-label={`View ${item.recipientName}'s request`}
                >
                  <Eye aria-hidden="true" />
                  {item.status === "inprogress" ? (assigned ? "Requester contact" : "Donor contact") : "View"}
                </Link>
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
                      disabled={working === item.id}
                      aria-label={`Cancel ${item.recipientName}'s request`}
                      onClick={() => void cancel(item)}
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
      {items && pageCount > 1 && (
        <nav
          aria-label="My requests pagination"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4"
        >
          <p role="status" className="text-sm text-muted-foreground">
            Page {page} of {pageCount} · {total} requests
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              <ArrowLeft aria-hidden="true" />
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= pageCount}
              onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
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

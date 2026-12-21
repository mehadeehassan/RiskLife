"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Eye, Pencil, Search, XCircle } from "lucide-react";
import { DonationRequestSummary } from "@/components/donation-request-summary";
import { RequestRowsSkeleton } from "@/components/loading-skeletons";
import { RequestAmbientGlow } from "@/components/request-ambient-glow";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/fields";
import { Card } from "@/components/ui/card";
import { useMasterData } from "@/lib/master-data";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import type { DonationRequest } from "@/lib/donation-requests";
import { toast } from "@/lib/toast-store";

const pageSize = 10;
const filters = [
  { label: "All", value: "" },
  { label: "Pending", value: "pending" },
  { label: "In progress", value: "inprogress" },
  { label: "Done", value: "done" },
  { label: "Canceled", value: "canceled" },
] as const;

export function StaffRequestQueue({ role }: { role: "admin" | "volunteer" }) {
  const { data: choices, notice: masterDataNotice } = useMasterData();
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [bloodGroup, setBloodGroup] = useState("");
  const [districtId, setDistrictId] = useState("");
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [working, setWorking] = useState("");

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
        if (status) params.set("status", status);
        if (query) params.set("q", query);
        if (bloodGroup) params.set("bloodGroup", bloodGroup);
        if (districtId) params.set("districtId", districtId);
        const response = await fetch(apiBase + "/donation-requests/management?" + params, {
          headers: { Authorization: "Bearer " + session.data.token },
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error();
        const body = await response.json();
        if (!Array.isArray(body.items) || !Number.isSafeInteger(body.total)) throw new Error();
        if (!controller.signal.aborted) {
          const lastPage = Math.max(1, Math.ceil(body.total / pageSize));
          if (page > lastPage) return setPage(lastPage);
          setItems(body.items);
          setTotal(body.total);
        }
      } catch {
        if (!controller.signal.aborted) setItems(null);
      }
    }
    void load();
    return () => controller.abort();
  }, [status, query, bloodGroup, districtId, page, attempt]);

  async function resolve(item: DonationRequest, nextStatus: "done" | "canceled") {
    if (
      working ||
      !window.confirm(
        nextStatus === "done"
          ? `Mark the donation for ${item.recipientName} as done? This cannot be undone.`
          : "Cancel this donation request? It will remain in the database and its owner's history. It will not be permanently deleted.",
      )
    )
      return;
    setWorking(item.id);
    try {
      const session = await authClient.token();
      if (!session.data?.token) throw new Error("Please log in again.");
      const response = await fetch(apiBase + "/donation-requests/" + item.id + "/status", {
        method: "PATCH",
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: "Bearer " + session.data.token,
          "Content-Type": "application/json",
          "If-Match": String(item.version),
        },
        cache: "no-store",
        body: JSON.stringify({ status: nextStatus }),
      });
      if (response.status === 409) setAttempt((current) => current + 1);
      if (!response.ok)
        throw new Error(
          response.status === 409
            ? "The request changed. Reloading the queue…"
            : "Couldn’t update the request.",
        );
      toast.success(
        nextStatus === "canceled" ? "Request canceled." : "Request marked done.",
        { id: `staff-request-${item.id}-status` },
      );
      setAttempt((current) => current + 1);
    } catch (failure) {
      toast.error(
        failure instanceof Error ? failure.message : "Couldn’t update the request.",
        { id: `staff-request-${item.id}-status` },
      );
    } finally {
      setWorking("");
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div>
      <section className="relative isolate overflow-hidden rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card to-blush/20 p-4 shadow-card sm:p-6">
        <RequestAmbientGlow />
        <div className="relative">
          <p className="eyebrow">{role === "admin" ? "Operations" : "Community support"}</p>
          <h3 className="display mt-2 text-2xl">Request queue</h3>
          <p className="mt-1 text-sm text-muted-foreground">Search by recipient or hospital, then narrow the results.</p>
          <form
            role="search"
            className="mt-5 grid min-w-0 items-end gap-3 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_auto]"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              setQuery(String(data.get("q") ?? "").trim());
              setBloodGroup(String(data.get("bloodGroup") ?? ""));
              setDistrictId(String(data.get("districtId") ?? ""));
              setPage(1);
            }}
            onReset={() => {
              setQuery("");
              setBloodGroup("");
              setDistrictId("");
              setStatus("");
              setPage(1);
            }}
          >
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              Recipient or hospital
              <Input name="q" type="search" maxLength={80} placeholder="Search requests" />
            </label>
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              Blood group
              <NativeSelect name="bloodGroup" disabled={!choices}>
                <option value="">All groups</option>
                {choices?.bloodGroups.map(({ code, label }) => (
                  <option key={code} value={label}>{label}</option>
                ))}
              </NativeSelect>
            </label>
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              District
              <NativeSelect name="districtId" disabled={!choices}>
                <option value="">All districts</option>
                {choices?.districts.map(({ code, name }) => (
                  <option key={code} value={code}>{name}</option>
                ))}
              </NativeSelect>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm"><Search aria-hidden="true" />Search</Button>
              <Button type="reset" size="sm" variant="ghost">Clear</Button>
            </div>
          </form>
          <div
            role="group"
            aria-label="Filter requests by status"
            className="mt-4 flex flex-wrap gap-2 border-t border-border/70 pt-4"
          >
            {filters.map((filter) => (
              <Button
                key={filter.value}
                size="sm"
                variant={status === filter.value ? "primary" : "outline"}
                aria-pressed={status === filter.value}
                onClick={() => {
                  setStatus(filter.value);
                  setPage(1);
                }}
              >
                {filter.label}
              </Button>
            ))}
          </div>
        </div>
      </section>
      {masterDataNotice}
      {items && (
        <p className="mt-5 text-sm text-muted-foreground" aria-live="polite">
          {total} matching {total === 1 ? "request" : "requests"}
          {query && <span className="break-all"> for “{query}”</span>}
        </p>
      )}
      <div className="mt-4 grid gap-4">
        {items === undefined && <RequestRowsSkeleton />}
        {items === null && (
          <Card role="alert" className="flex flex-wrap items-center justify-between gap-4">
            Couldn’t load requests.
            <Button variant="outline" onClick={() => setAttempt((current) => current + 1)}>
              Retry
            </Button>
          </Card>
        )}
        {items?.length === 0 && <Card role="status">No requests match this filter.</Card>}
        {items?.map((item) => (
          <DonationRequestSummary
            key={item.id}
            item={item}
            choices={choices}
            actions={
              <>
                {role === "admin" && item.status === "pending" && (
                  <Link
                    href={`/dashboard/requests/${item.id}/edit`}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    <Pencil aria-hidden="true" />
                    Edit
                  </Link>
                )}
                {role === "admin" && item.status === "pending" && (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={Boolean(working)}
                    aria-label="Cancel request"
                    onClick={() => void resolve(item, "canceled")}
                  >
                    <XCircle aria-hidden="true" />
                    {working === item.id ? "Processing…" : "Cancel"}
                  </Button>
                )}
                {item.status === "inprogress" && (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={Boolean(working)}
                      onClick={() => void resolve(item, "done")}
                    >
                      <Check aria-hidden="true" />
                      Mark done
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={Boolean(working)}
                      aria-label="Cancel request"
                      onClick={() => void resolve(item, "canceled")}
                    >
                      <XCircle aria-hidden="true" />
                      {working === item.id ? "Processing…" : "Cancel"}
                    </Button>
                  </>
                )}
                <Link
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  href={`/donation-requests/${item.id}`}
                  aria-label={`View ${item.recipientName}'s request`}
                >
                  <Eye aria-hidden="true" />
                  View
                </Link>
              </>
            }
          />
        ))}
      </div>
      {items && pageCount > 1 && (
        <nav
          aria-label="Request queue pagination"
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

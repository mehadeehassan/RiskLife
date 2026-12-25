"use client";

import { Container } from "@/components/container";
import { useMasterData, type Choices } from "@/lib/master-data";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Building2, CalendarDays, HeartPulse, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiBase } from "@/lib/identity";
import { RequestStatusBadge } from "@/components/request-status-badge";
import {
  formatDonationSchedule,
  requestLocationLabel,
} from "@/lib/donation-requests";

type RequestSummary = {
  id: string;
  recipientName: string;
  bloodGroup: string;
  districtId: string;
  locationType?: "upazila" | "cityCorporation";
  upazilaId: string | null;
  cityCorporationId?: string | null;
  neededAt: string;
  status: "pending";
  hospital?: string;
  description?: string;
};

export function Featured() {
  const { data, notice } = useMasterData();
  const [filter, setFilter] = useState("");
  const [content, setContent] = useState({
    title: "Featured donation requests",
    body: "Find a public request from someone in the community.",
  });
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(apiBase + "/content/home", {
          credentials: "omit",
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        const value: unknown = await response.json();
        const record =
          typeof value === "object" && value !== null
            ? (value as Record<string, unknown>)
            : null;
        if (
          response.ok &&
          record &&
          typeof record.title === "string" &&
          typeof record.body === "string" &&
          !controller.signal.aborted
        )
          setContent({ title: record.title, body: record.body });
      } catch {
        // Keep the safe built-in homepage feature text.
      }
    }
    void load();
    return () => controller.abort();
  }, []);
  return (
    <>
      <section id="groups" className="bg-wine py-8 text-white">
        <Container className="grid items-center gap-6 lg:min-h-20 lg:grid-cols-[auto_1fr] lg:gap-12">
          <div>
            <h2 className="display text-3xl sm:text-4xl">Every type matters.</h2>
            <p className="mt-2 text-sm text-blush">Select a blood group to filter requests.</p>
          </div>
          {data ? (
            <ul className="grid grid-cols-4 gap-3 sm:grid-cols-8">
              {data.bloodGroups.map(({ code, label }) => (
                <li key={code} className="flex justify-center">
                  <button
                    type="button"
                    aria-pressed={filter === label}
                    aria-controls="requests"
                    onClick={() => setFilter(filter === label ? "" : label)}
                    className="grid aspect-square w-full max-w-20 cursor-pointer place-items-center rounded-full border border-blush/50 font-display text-2xl transition-colors hover:border-white hover:bg-white/10 focus-visible:outline-white aria-pressed:bg-blush aria-pressed:text-wine lg:text-3xl"
                  >
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            notice
          )}
        </Container>
      </section>
      <Container>
        <section id="requests" className="py-14 lg:py-20">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow">Community board</p>
              <h2 className="display mt-3 text-4xl sm:text-5xl">{content.title}</h2>
              <p className="mt-3 max-w-2xl text-sm text-muted-foreground">{content.body}</p>
            </div>
            {filter && (
              <Button variant="outline" onClick={() => setFilter("")}>
                Clear {filter} filter
              </Button>
            )}
          </div>
          <Feed data={data} filter={filter} />
        </section>
      </Container>
    </>
  );
}

function Feed({ data, filter }: { data?: Choices | null; filter: string }) {
  const [items, setItems] = useState<RequestSummary[] | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(apiBase + "/donation-requests/featured", {
          credentials: "omit",
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!Array.isArray(data.items)) throw new Error();
        if (!controller.signal.aborted) setItems(data.items);
      } catch {
        if (!controller.signal.aborted) setItems(null);
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  if (items === undefined) return <Card role="status">Loading donation requests…</Card>;
  if (!items)
    return (
      <Card role="alert" className="flex flex-wrap items-center justify-between gap-4">
        We couldn’t load donation requests.
        <Button
          variant="outline"
          onClick={() => {
            setItems(undefined);
            setAttempt(attempt + 1);
          }}
        >
          Try again
        </Button>
      </Card>
    );
  const visible = items.filter((item) => !filter || item.bloodGroup === filter);
  if (!visible.length)
    return (
      <Card
        role="status"
        className="flex flex-col items-center gap-4 border-dashed bg-card py-10 text-center sm:flex-row sm:gap-6 sm:p-10 sm:text-left"
      >
        <span className="grid size-16 shrink-0 place-items-center rounded-full bg-blush/60 text-primary">
          <HeartPulse size={30} />
        </span>
        <div>
          <h3 className="text-lg font-semibold">
            {filter ? `No featured ${filter} requests` : "No pending requests right now"}
          </h3>
          <p className="text-muted-foreground">
            {filter
              ? "Clear the filter to see other blood groups."
              : "New public requests will appear here when they’re posted."}
          </p>
        </div>
      </Card>
    );

  if (data === null)
    return <p role="status">Retry loading locations above to see these requests.</p>;
  if (!data) return <p role="status">Waiting for location data…</p>;
  return (
    <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
      {visible.map((item) => (
        <Link
          key={item.id}
          href={`/donation-requests/${item.id}`}
          aria-label={`View details for ${item.recipientName}'s ${item.bloodGroup} request`}
          className="group rounded-3xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
        >
          <Card className="flex h-full flex-col gap-5 border-t-4 border-t-primary transition duration-200 group-hover:-translate-y-1 group-hover:shadow-floating motion-reduce:transform-none">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="eyebrow">Blood group</p>
                <p className="display mt-1 text-5xl text-primary">{item.bloodGroup}</p>
              </div>
              <RequestStatusBadge status={item.status} />
            </div>
            <div className="border-t pt-4">
              <p className="eyebrow">Recipient</p>
              <h3 className="mt-1 text-lg font-semibold break-words">{item.recipientName}</h3>
            </div>
            <div className="space-y-3 text-sm text-muted-foreground">
              <p className="flex items-start gap-2">
                <MapPin size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                <span>{requestLocationLabel(item, data)}</span>
              </p>
              {item.hospital && (
                <p className="flex items-start gap-2">
                  <Building2 size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="break-words">{item.hospital}</span>
                </p>
              )}
              <p className="flex items-start gap-2">
                <CalendarDays size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                <time dateTime={item.neededAt}>{formatDonationSchedule(item.neededAt)}</time>
              </p>
            </div>
            {item.description && (
              <p className="text-sm leading-relaxed text-muted-foreground">{item.description}</p>
            )}
            <span className="mt-auto inline-flex min-h-11 items-center gap-2 border-t pt-3 font-semibold text-primary">
              View details <ArrowUpRight size={17} aria-hidden="true" />
            </span>
          </Card>
        </Link>
      ))}
    </div>
  );
}

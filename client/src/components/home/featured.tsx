"use client";

import { Container } from "@/components/container";
import { useMasterData, type Choices } from "@/lib/master-data";

import { useEffect, useState } from "react";
import { CalendarDays, HeartPulse, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiBase } from "@/lib/identity";

type RequestSummary = {
  bloodGroup: string;
  districtId: string;
  locationType?: "upazila" | "cityCorporation";
  upazilaId: string | null;
  cityCorporationId?: string | null;
  neededAt: string;
  hospital?: string;
  description?: string;
};

const schedule = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Dhaka",
});

export function Featured() {
  const { data, notice } = useMasterData();
  const [filter, setFilter] = useState("");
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
              <h2 className="display mt-3 text-4xl sm:text-5xl">Featured donation requests</h2>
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
      {visible.map(
        ({
          bloodGroup,
          districtId,
          locationType,
          upazilaId,
          cityCorporationId,
          neededAt,
          hospital,
          description,
        }, index) => {
          const district = data.districts.find((d) => d.code === districtId);
          const area =
            locationType === "cityCorporation"
              ? data.cityCorporations.find(
                  (entry) =>
                    entry.districtId === districtId && entry.code === cityCorporationId,
                )
              : data.upazilas.find(
                  (entry) => entry.districtId === districtId && entry.code === upazilaId,
                );
          return (
            <Card key={index} className="space-y-4 border-t-4 border-t-primary break-words">
              <h3 className="font-display text-5xl text-primary">{bloodGroup}</h3>
              <p className="flex items-center gap-2 font-semibold">
                <MapPin size={18} />
                {area?.name}, {district?.name}
              </p>
              {hospital && <p>{hospital}</p>}
              <time className="flex items-center gap-2 text-sm" dateTime={neededAt}>
                <CalendarDays size={18} />
                {schedule.format(new Date(neededAt))} BST
              </time>
              {description && <p className="text-sm text-muted-foreground">{description}</p>}
            </Card>
          );
        },
      )}
    </div>
  );
}

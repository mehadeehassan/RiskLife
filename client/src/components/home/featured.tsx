"use client";

import { useEffect, useState } from "react";
import { CalendarDays, HeartPulse, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiBase } from "@/lib/identity";
import { getDistricts, getUpazilasByDistrict } from "@/lib/locations";

type RequestSummary = {
  bloodGroup: string;
  districtId: string;
  upazilaId: string;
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
  if (!items.length)
    return (
      <Card
        role="status"
        className="flex flex-col items-center gap-2 rounded-2xl py-10 text-center sm:py-12"
      >
        <HeartPulse className="mb-2 size-9 text-primary" />
        <h3 className="text-lg font-semibold">No pending requests right now</h3>
        <p className="text-muted-foreground">
          New public requests will appear here when they’re posted.
        </p>
      </Card>
    );

  return (
    <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
      {items.map(
        ({ bloodGroup, districtId, upazilaId, neededAt, hospital, description }, index) => {
          const district = getDistricts().find((d) => d.id === districtId);
          const area = getUpazilasByDistrict(districtId).find((u) => u.id === upazilaId);
          return (
            <Card key={index} className="space-y-4 break-words">
              <h3 className="text-3xl font-bold text-primary">{bloodGroup}</h3>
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
